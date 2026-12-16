// Sandbox-only: immutable period -> one draft invoice, one line, readback.
// Optional explicit sandbox finalization; never sends or pays. No secrets in diagnostics.
import {buildSandboxPreview} from "./stripe-billing-lab.mjs";
const hex=/^[0-9a-f]{64}$/;
const invoiceId=/^in_[A-Za-z0-9]{1,128}$/;
const itemId=/^ii_[A-Za-z0-9]{1,128}$/;
const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
const WINDOW=20*60*60*1000; // shorter than Stripe's documented 24h minimum key retention.
const base="https://api.stripe.com/v1";
function fail(code){throw Error(code);}
export function createDraftBilling({sql,ledger,apiKey,customerId,livemode,transport=fetch,clock=()=>Date.now()}){
 if(livemode!==false||! /^(sk|rk)_test_[A-Za-z0-9_]{8,256}$/.test(apiKey??"")||! /^cus_[A-Za-z0-9]{1,128}$/.test(customerId??""))fail("invalid sandbox configuration");
 sql.exec(`CREATE TABLE IF NOT EXISTS stripe_sandbox_draft (
 customer_ref TEXT NOT NULL, month TEXT NOT NULL, customer_id TEXT NOT NULL,
 batch TEXT NOT NULL, total INTEGER NOT NULL, started INTEGER NOT NULL,
 invoice_id TEXT, item_started INTEGER, item_id TEXT,
 PRIMARY KEY(customer_ref,month))`);
 const columns=sql.exec("PRAGMA table_info(stripe_sandbox_draft)").toArray();
 if(!columns.some(c=>c.name==="finalize_started"))sql.exec("ALTER TABLE stripe_sandbox_draft ADD COLUMN finalize_started INTEGER");
 const get=p=>sql.exec("SELECT * FROM stripe_sandbox_draft WHERE customer_ref=? AND month=?",p.customerRef,p.month).toArray()[0];
 async function call(path,params,key){
  const headers={Authorization:"Bearer "+apiKey};
  const options={method:params?"POST":"GET",headers,redirect:"manual",signal:AbortSignal.timeout(10000)};
  if(params){headers["Content-Type"]="application/x-www-form-urlencoded";headers["Idempotency-Key"]=key;options.body=new URLSearchParams(params);}
  let res;try{res=await transport(base+path,options);}catch{fail("stripe outcome uncertain");}
  if(!res.ok)fail("stripe request rejected; reconcile before retry");
  try{return await res.json();}catch{fail("stripe response invalid");}
 }
 function within(start){const now=clock();if(!Number.isSafeInteger(start)||now<start||now-start>=WINDOW)fail("idempotency window expired; manual reconciliation required");}
 function bind(row,p,batch,count){
  if(!row||row.customer_id!==customerId||row.batch!==batch||row.total!==count)fail("billing batch binding conflict");
 }
 function invoiceBase(x,batch){
  if(x?.object!=="invoice"||!invoiceId.test(x.id)||x.livemode!==false||x.customer!==customerId||x.currency!=="usd"||x.metadata?.aegi_batch!==batch||x.auto_advance!==false)fail("invoice binding mismatch");
 }
 function lineBase(x,batch,id,count){
  if(x?.object!=="invoiceitem"||!itemId.test(x.id)||x.livemode!==false||x.invoice!==id||x.customer!==customerId||x.currency!=="usd"||x.amount!==count||Number(x.quantity)!==count||x.metadata?.aegi_batch!==batch)fail("invoice item mismatch");
 }
 return async function bill(p,action="draft"){
  if(p?.livemode!==false||!["draft","finalize","reconcile"].includes(action))fail("live or unknown operation forbidden");
  if(action!=="draft"&&!get(p)?.item_id)fail("no existing complete billing batch");
  const sealed=ledger.sealPeriod(p,new Date(clock()));
  const agg=buildSandboxPreview({...p,events:sealed.events});
  if(!agg.count)return {livemode:false,status:"empty",total_minor:0};
  const batch=await sha(JSON.stringify(["aegi-sandbox-draft-v1",p.customerRef,p.month,customerId,sealed.events.map(e=>[e.id,e.route])]));
  const key="aegi-sandbox-"+batch;
  const count=agg.total_minor;
  sql.exec("INSERT INTO stripe_sandbox_draft(customer_ref,month,customer_id,batch,total,started) VALUES(?,?,?,?,?,?) ON CONFLICT(customer_ref,month) DO NOTHING",p.customerRef,p.month,customerId,batch,count,clock());
  let row=get(p);bind(row,p,batch,count);
  if(!row.invoice_id){
   if(action!=="draft")fail("no draft");
   within(row.started);
   const x=await call("/invoices",{customer:customerId,currency:"usd",collection_method:"charge_automatically",auto_advance:"false","automatic_tax[enabled]":"false",pending_invoice_items_behavior:"exclude",description:"AEGI SANDBOX "+p.month,"metadata[aegi_batch]":batch,"metadata[aegi_purpose]":"sealed_usage_draft_v1"},key+"-invoice");
   invoiceBase(x,batch);
   if(x.status!=="draft"||x.total!==0||x.amount_paid!==0)fail("unexpected initial invoice state");
   sql.exec("UPDATE stripe_sandbox_draft SET invoice_id=? WHERE customer_ref=? AND month=? AND invoice_id IS NULL",x.id,p.customerRef,p.month);
   row=get(p);bind(row,p,batch,count);if(row.invoice_id!==x.id)fail("invoice identity conflict");
  }
  if(!invoiceId.test(row.invoice_id))fail("invalid stored invoice ID");
  const desc="AEGI SANDBOX "+p.month+" — "+count+" completed checks";
  if(!row.item_id){
   if(action!=="draft")fail("no invoice item");
   sql.exec("UPDATE stripe_sandbox_draft SET item_started=? WHERE customer_ref=? AND month=? AND item_started IS NULL",clock(),p.customerRef,p.month);
   row=get(p);within(row.item_started);
   const x=await call("/invoiceitems",{customer:customerId,invoice:row.invoice_id,currency:"usd",unit_amount_decimal:"1",quantity:String(count),description:desc,discountable:"false","metadata[aegi_batch]":batch},key+"-item");
   lineBase(x,batch,row.invoice_id,count);
   sql.exec("UPDATE stripe_sandbox_draft SET item_id=? WHERE customer_ref=? AND month=? AND item_id IS NULL",x.id,p.customerRef,p.month);
   row=get(p);bind(row,p,batch,count);if(row.item_id!==x.id)fail("invoice item identity conflict");
  }
  let x=await call("/invoices/"+row.invoice_id);
  function reconcileInvoice(x){
  invoiceBase(x,batch);
  if(x.id!==row.invoice_id||x.total!==count||x.subtotal!==count||x.lines?.has_more!==false||x.lines?.data?.length!==1)fail("invoice reconciliation mismatch");
  const line=x.lines.data[0];
  if(line.description!==desc||line.amount!==count||Number(line.quantity)!==count||line.currency!=="usd"||line.livemode!==false||line.parent?.invoice_item_details?.invoice_item!==row.item_id)fail("invoice line mismatch");
  if(x.automatic_tax?.enabled===true||(x.total_taxes??[]).some(t=>t.amount!==0))fail("unexpected sandbox tax");
  if(x.status==="draft"&&x.amount_paid===0&&x.status_transitions?.finalized_at===null)return {livemode:false,status:"draft",invoice_id:x.id,total_minor:count,amount_paid:0,finalized:false};
  if(!Number.isSafeInteger(x.status_transitions?.finalized_at))fail("invalid finalization");
  if(x.status==="open"&&x.amount_paid===0&&x.amount_remaining===count)return {livemode:false,status:"open",invoice_id:x.id,total_minor:count,amount_paid:0,finalized:true};
  if(x.status==="paid"&&x.amount_paid===0&&x.amount_remaining===0&&x.amount_due===0&&x.starting_balance===0&&x.ending_balance===count)return {livemode:false,status:"balance_carried_forward",invoice_id:x.id,total_minor:count,amount_paid:0,carried_forward_minor:count,finalized:true};
  if(x.status==="paid"&&x.amount_paid===count&&x.amount_remaining===0)return {livemode:false,status:"paid",invoice_id:x.id,total_minor:count,amount_paid:count,finalized:true};
  fail("unrecognized invoice state; reconcile manually");
  }
  let result=reconcileInvoice(x);
  if(action==="draft"&&result.status!=="draft")fail("invoice no longer draft; use reconciliation");
  if(action==="finalize"&&result.status==="draft"){
   sql.exec("UPDATE stripe_sandbox_draft SET finalize_started=? WHERE customer_ref=? AND month=? AND finalize_started IS NULL",clock(),p.customerRef,p.month);
   row=get(p);within(row.finalize_started);
   x=await call("/invoices/"+row.invoice_id+"/finalize",{auto_advance:"false"},key+"-finalize");
   result=reconcileInvoice(x);
   if(!["open","paid","balance_carried_forward"].includes(result.status))fail("unexpected finalized state; reconcile before retry");
  }
  if(result.status==="paid"){
   const payments=await call("/invoice_payments?invoice="+encodeURIComponent(row.invoice_id)+"&limit=100");
   const paid=payments?.data?.filter(p=>p.status==="paid");
   if(payments?.object!=="list"||payments.has_more!==false||!Array.isArray(paid)||paid.length!==1)fail("payment reconciliation mismatch");
   const pmt=paid[0];
   if(pmt.object!=="invoice_payment"||pmt.invoice!==row.invoice_id||pmt.livemode!==false||pmt.amount_paid!==count||pmt.currency!=="usd"||pmt.payment?.type!=="payment_intent"||!/^pi_[A-Za-z0-9]+$/.test(pmt.payment.payment_intent??""))fail("payment binding mismatch");
  }
  return result;
 };
}
