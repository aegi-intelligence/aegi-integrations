// Real Stripe drafts only; payment/finalization deliberately not implemented.
// An operator must approve tax treatment and invoice before sending it.
import {customerId,hex} from "./pilot-ledger.mjs";
export const livePrice="price_1UmFVaCedOwulQvi9wCxuGTp";
export const liveProduct="prod_VnrEgUUMfwG55b";
const windowMs=20*60*60*1000;
const inv=/^in_[A-Za-z0-9]{1,128}$/,item=/^ii_[A-Za-z0-9]{1,128}$/;
export function stripeClient({key,expectedAccount,transport=(url,options)=>globalThis.fetch(url,options)}){
 if(!/^rk_live_[A-Za-z0-9_]{8,256}$/.test(key??"")||!/^acct_[A-Za-z0-9]{1,128}$/.test(expectedAccount??""))throw Error("restricted live configuration required");
 return async (path,params,idempotencyKey)=>{
  if(!/^\/(account|customers\/cus_[A-Za-z0-9]+|prices\/price_[A-Za-z0-9]+|invoices(?:\/in_[A-Za-z0-9]+)?|invoiceitems)$/.test(path))throw Error("unsupported operation");
  const write=params!==undefined;
  if(write&&(!["/invoices","/invoiceitems"].includes(path)||!/^aegi-live-[a-f0-9]{64}-(invoice|item)$/.test(idempotencyKey??"")))throw Error("unsupported write");
  const headers={Authorization:"Bearer "+key};
  if(write){headers["Content-Type"]="application/x-www-form-urlencoded";headers["Idempotency-Key"]=idempotencyKey;}
  const res=await transport("https://api.stripe.com/v1"+path,{method:write?"POST":"GET",headers,body:write?new URLSearchParams(params):undefined,redirect:"manual",signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw Error("Stripe request not confirmed; reconcile before retry");
  return res.json();
 };
}
export async function assertCustomer(call,expectedAccount,customer){
 if(!customerId.test(customer??""))throw Error("invalid customer");
 const a=await call("/account");
 if(a.object!=="account"||a.id!==expectedAccount||a.charges_enabled!==true)throw Error("wrong or inactive Stripe account");
 const c=await call("/customers/"+customer);
 if(c.object!=="customer"||c.id!==customer||c.livemode!==true||c.deleted)throw Error("not a live customer");
}
export async function makeDraft({ledger,call,expectedAccount,clock=()=>Date.now()}){
 const c=ledger.contract;
 if(!c)throw Error("no contract");
 await assertCustomer(call,expectedAccount,c.customer);
 const price=await call("/prices/"+livePrice);
 if(price.id!==livePrice||price.object!=="price"||price.livemode!==true||price.active!==true||price.product!==liveProduct||price.type!=="one_time"||price.currency!=="usd"||price.unit_amount!==1)throw Error("live price mismatch");
 let b=await ledger.seal();
 if(!b)return {status:"empty",total_minor:0};
 if(!hex.test(b.batch_digest)||!Number.isInteger(b.count)||b.count<1||b.count>c.cap)throw Error("invalid batch");
 const key="aegi-live-"+b.batch_digest;
 const within=t=>{if(!Number.isSafeInteger(t)||clock()<t||clock()-t>=windowMs)throw Error("idempotency window expired; manual reconciliation required");};
 const check=x=>{if(x?.object!=="invoice"||!inv.test(x.id)||x.livemode!==true||x.customer!==c.customer||x.currency!=="usd"||x.metadata?.aegi_batch!==b.batch_digest||x.collection_method!=="send_invoice"||x.auto_advance!==false)throw Error("invoice binding mismatch");};
 if(!b.invoice_id){
  within(b.started);
  const x=await call("/invoices",{customer:c.customer,currency:"usd",collection_method:"send_invoice",days_until_due:"30",auto_advance:"false",pending_invoice_items_behavior:"exclude",description:"AEGI usage "+c.period+" — draft, tax review required","metadata[aegi_batch]":b.batch_digest,"metadata[aegi_purpose]":"live_b2b_draft_v1"},key+"-invoice");
  check(x);
  if(x.status!=="draft"||x.subtotal!==0||x.amount_paid!==0)throw Error("unexpected initial invoice state");
  ledger.sql.exec("UPDATE batch SET invoice_id=? WHERE singleton=1 AND invoice_id IS NULL",x.id);
  b=ledger.batch;if(b.invoice_id!==x.id)throw Error("invoice identity conflict");
 }
 if(!inv.test(b.invoice_id))throw Error("invalid stored invoice");
 if(!b.item_id){
  ledger.sql.exec("UPDATE batch SET item_started=? WHERE singleton=1 AND item_started IS NULL",clock());
  b=ledger.batch;within(b.item_started);
  const x=await call("/invoiceitems",{customer:c.customer,invoice:b.invoice_id,"pricing[price]":livePrice,quantity:String(b.count),description:"AEGI "+c.period+" — "+b.count+" completed validations",discountable:"false","metadata[aegi_batch]":b.batch_digest},key+"-item");
  if(x?.object!=="invoiceitem"||!item.test(x.id)||x.livemode!==true||x.customer!==c.customer||x.invoice!==b.invoice_id||x.currency!=="usd"||x.amount!==b.count||Number(x.quantity)!==b.count||x.metadata?.aegi_batch!==b.batch_digest||x.pricing?.price_details?.price!==livePrice)throw Error("item binding mismatch");
  ledger.sql.exec("UPDATE batch SET item_id=? WHERE singleton=1 AND item_id IS NULL",x.id);
  b=ledger.batch;if(b.item_id!==x.id)throw Error("item identity conflict");
 }
 const x=await call("/invoices/"+b.invoice_id);check(x);
 const l=x.lines?.data?.[0];
 if(x.id!==b.invoice_id||x.status!=="draft"||x.amount_paid!==0||x.subtotal!==b.count||x.lines?.has_more!==false||x.lines?.data?.length!==1||l?.parent?.invoice_item_details?.invoice_item!==b.item_id||l.amount!==b.count||Number(l.quantity)!==b.count||l.currency!=="usd"||l.livemode!==true||l.pricing?.price_details?.price!==livePrice)throw Error("draft reconciliation failed; operator review required");
 return {status:"draft",invoice_id:x.id,usage_count:b.count,subtotal_minor:b.count,currency:"usd",tax_review_required:true,amount_paid:0,auto_advance:false};
}

 // Administrator-only preflight: exactly two GETs, no Stripe writes or customer data.
export async function qualifyLiveReadOnly({key,expectedAccount,transport=(url,options)=>globalThis.fetch(url,options),diagnostics=false}){
 const checks={account_verified:false,price_verified:false};
 let stage="account",http_status=null,reason="not_started";
 const observed=async(url,options)=>{
  http_status=null;
  try{
   const res=await transport(url,options);
   http_status=res.status;
   reason=res.status>=300&&res.status<400?"stripe_redirect_refused":res.ok?"response_received":res.status===401?"stripe_authentication_failed":res.status===403?"stripe_permission_denied":res.status===429?"stripe_rate_limited":"stripe_http_error";
   return res;
  }catch(err){
   reason=err?.name==="TimeoutError"||err?.name==="AbortError"?"transport_timeout":err?.name==="TypeError"&&/illegal invocation/i.test(err.message??"")?"transport_binding_error":"transport_failed";
   throw err;
  }
 };
 const result=()=>diagnostics?{...checks,diagnostic:{stage,http_status,reason}}:checks;
 try{
  reason="configuration_invalid";
  const call=stripeClient({key,expectedAccount,transport:observed});
  const a=await call("/account");
  checks.account_verified=a?.object==="account"&&a.id===expectedAccount&&a.charges_enabled===true;
  if(!checks.account_verified){reason="account_mismatch_or_inactive";return result();}
  stage="price";http_status=null;reason="not_started";
  const p=await call("/prices/"+livePrice);
  checks.price_verified=p?.object==="price"&&p.id===livePrice&&p.livemode===true&&p.active===true&&p.product===liveProduct&&p.type==="one_time"&&p.currency==="usd"&&p.unit_amount===1;
  reason=checks.price_verified?"verified":"price_mismatch";
 }catch{if(reason==="response_received")reason="invalid_stripe_response";}
 return result();
}

 // Invoice status is not a bank settlement. Never create or alter any Stripe object here.
export async function reconcileInvoiceReadOnly({ledger,call,expectedAccount}){
 const c=ledger.contract,b=ledger.batch;
 if(!c||!b||!inv.test(b.invoice_id??"")||!item.test(b.item_id??"")||!hex.test(b.batch_digest??"")||!Number.isInteger(b.count)||b.count<50||b.count>c.cap||ledger.count()!==b.count)throw Error("no qualified sealed invoice");
 await assertCustomer(call,expectedAccount,c.customer);
 const x=await call("/invoices/"+b.invoice_id);
 const l=x?.lines?.data?.[0];
 if(x?.object!=="invoice"||x.id!==b.invoice_id||x.livemode!==true||x.customer!==c.customer||x.currency!=="usd"||x.metadata?.aegi_batch!==b.batch_digest||x.metadata?.aegi_purpose!=="live_b2b_draft_v1"||x.collection_method!=="send_invoice"||x.subtotal!==b.count||x.lines?.has_more!==false||x.lines?.data?.length!==1||l?.parent?.invoice_item_details?.invoice_item!==b.item_id||l.amount!==b.count||Number(l.quantity)!==b.count||l.currency!=="usd"||l.livemode!==true||l.pricing?.price_details?.price!==livePrice)throw Error("invoice reconciliation mismatch");
 if(!["draft","open","paid","void","uncollectible"].includes(x.status)||![x.total,x.amount_due,x.amount_paid,x.amount_remaining].every(v=>Number.isSafeInteger(v)&&v>=0))throw Error("invoice state invalid");
 const reportedPaid=x.status==="paid"&&x.amount_remaining===0;
 if(x.status==="paid"&&!reportedPaid)throw Error("invoice status inconsistent");
 return {invoice_id:b.invoice_id,period:c.period,usage_count:b.count,subtotal_minor:b.count,currency:"usd",invoice_status:x.status,total_minor:x.total,amount_due_minor:x.amount_due,amount_paid_minor:x.amount_paid,amount_remaining_minor:x.amount_remaining,stripe_reports_paid:reportedPaid,cash_receipt_verified:false,bank_payout_verified:false,read_only:true,notification_sent:false};
}
