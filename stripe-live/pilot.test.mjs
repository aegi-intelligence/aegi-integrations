import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {PilotLedger,digest} from "./pilot-ledger.mjs";
import {makeDraft,stripeClient,assertCustomer,livePrice,liveProduct,qualifyLiveReadOnly,reconcileInvoiceReadOnly} from "./pilot-invoice.mjs";
const token="synthetic-pilot-token-12345678901234567890",customer="cus_fixture123",account="acct_fixture123";
function fixture(){
 const db=new DatabaseSync(":memory:");const sql={exec(q,...args){const rows=db.prepare(q).all(...args);return {toArray:()=>rows}}};
 const atomic=fn=>{db.exec("BEGIN");try{const x=fn();db.exec("COMMIT");return x;}catch(e){db.exec("ROLLBACK");throw e;}};
 let now=Date.parse("2026-11-15T12:00:00Z");
 const ledger=new PilotLedger(sql,atomic,()=>now);
 const move=v=>now=Date.parse(v);
 const consume=(i,raw='{"records":[{"id":"fixture"}]}',t=token)=>ledger.consume({token:t,key:i.toString(16).padStart(64,"0"),raw,validate:()=>({status:"PASS",issues:[]})});
 return {db,sql,ledger,move,consume,clock:()=>now};
}
test("explicit contract, unique usage, same key replay, cap and closed period",async()=>{
 const f=fixture();try{
 assert.equal((await f.consume(1)).status,401);
 const contract={customer,period:"2026-11",token_digest:await digest(token),agreement_digest:"a".repeat(64),cap:100};
 assert.equal(f.ledger.enroll(contract).unit_minor,1);
 assert.throws(()=>f.ledger.enroll({...contract,cap:101}));
 assert.equal((await f.consume(1,undefined,"wrong")).status,401);
 for(let i=1;i<=100;i++)assert.equal((await f.consume(i)).body.billed_minor,1);
 assert.equal(f.ledger.count(),100);assert.equal((await f.consume(101)).status,402);
 assert.equal((await f.consume(1)).body.billed_minor,0);
 assert.equal((await f.consume(1,'{"changed":true}')).status,409);
 await assert.rejects(f.ledger.seal(),/open/);
 f.move("2026-12-01T00:00:00Z");
 assert.equal((await f.consume(102)).status,409);
 const b=await f.ledger.seal();assert.equal(b.count,100);
 assert.deepEqual(await f.ledger.seal(),b);
 assert.equal((await f.consume(1)).body.recovered,true);
 }finally{f.db.close();}
});
test("independent customer journals, stop and strict account check",async()=>{
 const a=fixture(),b=fixture();try{
 const contract={customer,period:"2026-11",token_digest:await digest(token),agreement_digest:"a".repeat(64),cap:100};
 a.ledger.enroll(contract);b.ledger.enroll({...contract,customer:"cus_other123",token_digest:await digest("other-token")});
 assert.equal((await a.consume(1)).status,200);assert.equal((await b.consume(1)).status,401);
 a.ledger.stop();assert.equal((await a.consume(2)).status,409);assert.equal(b.ledger.count(),0);
 await assert.rejects(assertCustomer(async()=>({object:"account",id:"acct_wrong",charges_enabled:true}),account,customer));
 assert.throws(()=>stripeClient({key:"rk_test_example123",expectedAccount:account}));
 }finally{a.db.close();b.db.close();}
});
test("real-mode contract checks with mocked Stripe: one draft, one item, no finalization or collection",async()=>{
 const f=fixture();try{
 f.ledger.enroll({customer,period:"2026-11",token_digest:await digest(token),agreement_digest:"a".repeat(64),cap:100});
 for(let i=1;i<=100;i++)await f.consume(i);
 f.move("2026-12-01T00:00:00Z");
 let invoice,posts=0;const keys=new Set();
 const call=async(path,p,k)=>{
 if(path==="/account")return {object:"account",id:account,charges_enabled:true};
 if(path==="/customers/"+customer)return {object:"customer",id:customer,livemode:true};
 if(path==="/prices/"+livePrice)return {id:livePrice,object:"price",livemode:true,active:true,product:liveProduct,type:"one_time",currency:"usd",unit_amount:1};
 if(p){posts++;assert.ok(!keys.has(k));keys.add(k);assert.equal(p.customer,customer);
 if(path==="/invoices"){assert.equal(p.collection_method,"send_invoice");assert.equal(p.auto_advance,"false");assert.equal(p.pending_invoice_items_behavior,"exclude");
 invoice={object:"invoice",id:"in_fixture123",livemode:true,customer,currency:"usd",metadata:{aegi_batch:p["metadata[aegi_batch]"]},collection_method:"send_invoice",auto_advance:false,status:"draft",subtotal:0,amount_paid:0,lines:{has_more:false,data:[]}};return structuredClone(invoice);}
 assert.equal(path,"/invoiceitems");assert.equal(p.quantity,"100");assert.equal(p["pricing[price]"],livePrice);assert.equal(p.invoice,invoice.id);
 invoice.subtotal=100;invoice.lines.data=[{amount:100,quantity:100,currency:"usd",livemode:true,pricing:{price_details:{price:livePrice}},parent:{invoice_item_details:{invoice_item:"ii_fixture123"}}}];
 return {object:"invoiceitem",id:"ii_fixture123",livemode:true,customer,invoice:invoice.id,currency:"usd",amount:100,quantity:100,pricing:{price_details:{price:livePrice}},metadata:{aegi_batch:p["metadata[aegi_batch]"]}};}
 assert.equal(path,"/invoices/in_fixture123");return structuredClone(invoice);
 };
 const make=()=>makeDraft({ledger:f.ledger,call,expectedAccount:account,clock:f.clock});
 const first=await make();assert.equal(first.subtotal_minor,100);assert.equal(first.status,"draft");assert.equal(first.tax_review_required,true);assert.equal(first.amount_paid,0);
 assert.deepEqual(await make(),first);assert.equal(posts,2);
 invoice.lines.data.push({amount:1});await assert.rejects(make(),/reconciliation failed/);assert.equal(posts,2);
 }finally{f.db.close();}
});

test("live preflight reads only the expected account and price, fails closed",async()=>{
 const paths=[];
 const transport=async(url,opts)=>{
  assert.equal(opts.method,"GET");assert.equal(opts.body,undefined);assert.equal(opts.redirect,"manual");
  const path=new URL(url).pathname;paths.push(path);
  return Response.json(path==="/v1/account"?{object:"account",id:account,charges_enabled:true}:{object:"price",id:livePrice,livemode:true,active:true,product:liveProduct,type:"one_time",currency:"usd",unit_amount:1});
 };
 const args={key:"rk_live_synthetic123",expectedAccount:account,transport};
 assert.deepEqual(await qualifyLiveReadOnly(args),{account_verified:true,price_verified:true});
 assert.deepEqual(paths,["/v1/account","/v1/prices/"+livePrice]);
 assert.deepEqual(await qualifyLiveReadOnly({...args,transport:async()=>Response.json({object:"account",id:"acct_wrong",charges_enabled:true})}),{account_verified:false,price_verified:false});
 assert.deepEqual(await qualifyLiveReadOnly({...args,transport:async(url)=>new URL(url).pathname==="/v1/account"?Response.json({object:"account",id:account,charges_enabled:true}):Response.json({object:"price",id:livePrice,unit_amount:2})}),{account_verified:true,price_verified:false});
 assert.deepEqual(await qualifyLiveReadOnly({...args,transport:async()=>new Response("secret error",{status:403})}),{account_verified:false,price_verified:false});
});

test("operator diagnostics distinguish upstream denial, transport failure and account mismatch",async()=>{
 const args={key:"rk_live_synthetic123",expectedAccount:account,diagnostics:true};
 for(const [status,reason] of [[401,"stripe_authentication_failed"],[403,"stripe_permission_denied"],[429,"stripe_rate_limited"],[500,"stripe_http_error"]]){
  const out=await qualifyLiveReadOnly({...args,transport:async()=>new Response("synthetic-secret-error",{status})});
  assert.deepEqual(out,{account_verified:false,price_verified:false,diagnostic:{stage:"account",http_status:status,reason}});
 }
 const err=await qualifyLiveReadOnly({...args,transport:async()=>{throw new TypeError("Illegal invocation synthetic-secret");}});
 assert.deepEqual(err.diagnostic,{stage:"account",http_status:null,reason:"transport_binding_error"});
 const bad=await qualifyLiveReadOnly({...args,transport:async()=>Response.json({object:"account",id:"acct_wrong",charges_enabled:true})});
 assert.equal(bad.diagnostic.reason,"account_mismatch_or_inactive");
 const price=await qualifyLiveReadOnly({...args,transport:async(url)=>new URL(url).pathname==="/v1/account"?Response.json({object:"account",id:account,charges_enabled:true}):new Response("synthetic-secret",{status:403})});
 assert.deepEqual(price,{account_verified:true,price_verified:false,diagnostic:{stage:"price",http_status:403,reason:"stripe_permission_denied"}});
});
test("default Stripe transport calls global fetch with its receiver",async()=>{
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async function(url,opts){assert.equal(this,globalThis);assert.equal(opts.method,"GET");return Response.json(new URL(url).pathname==="/v1/account"?{object:"account",id:account,charges_enabled:true}:{object:"price",id:livePrice,livemode:true,active:true,product:liveProduct,type:"one_time",currency:"usd",unit_amount:1});};
  const out=await qualifyLiveReadOnly({key:"rk_live_synthetic123",expectedAccount:account,diagnostics:true});
  assert.deepEqual(out,{account_verified:true,price_verified:true,diagnostic:{stage:"price",http_status:200,reason:"verified"}});
 }finally{globalThis.fetch=original;}
});

test("Stripe redirects are refused without following Location or forwarding credentials",async()=>{
 let requests=0;
 const out=await qualifyLiveReadOnly({key:"rk_live_synthetic123",expectedAccount:account,diagnostics:true,transport:async(url,opts)=>{
  requests++;assert.equal(url,"https://api.stripe.com/v1/account");assert.equal(opts.redirect,"manual");
  return new Response(null,{status:307,headers:{Location:"https://example.invalid/never-follow"}});
 }});
 assert.equal(requests,1);
 assert.deepEqual(out,{account_verified:false,price_verified:false,diagnostic:{stage:"account",http_status:307,reason:"stripe_redirect_refused"}});
});

test("reconciliation is GET-only, binds the invoice to the sealed ledger, and distinguishes invoice paid from cash",async()=>{
 const f=fixture();try{
  f.ledger.enroll({customer,period:"2026-11",token_digest:await digest(token),agreement_digest:"a".repeat(64),cap:100});
  for(let i=1;i<=100;i++)await f.consume(i);
  f.move("2026-12-01T00:00:00Z");
  const batch=await f.ledger.seal();
  let requests=0;
  const invoice={object:"invoice",id:"in_fixture123",livemode:true,customer,currency:"usd",metadata:{aegi_batch:batch.batch_digest,aegi_purpose:"live_b2b_draft_v1"},collection_method:"send_invoice",status:"open",subtotal:100,total:120,amount_due:120,amount_paid:0,amount_remaining:120,lines:{has_more:false,data:[{amount:100,quantity:100,currency:"usd",livemode:true,pricing:{price_details:{price:livePrice}},parent:{invoice_item_details:{invoice_item:"ii_fixture123"}}}]}};
  const call=async(path,params)=>{requests++;assert.equal(params,undefined);if(path==="/account")return {object:"account",id:account,charges_enabled:true};if(path==="/customers/"+customer)return {object:"customer",id:customer,livemode:true};assert.equal(path,"/invoices/in_fixture123");return structuredClone(invoice);};
  const reconcile=()=>reconcileInvoiceReadOnly({ledger:f.ledger,call,expectedAccount:account});
  await assert.rejects(reconcile(),/no qualified/);assert.equal(requests,0);
  f.sql.exec("UPDATE batch SET invoice_id=?,item_id=? WHERE singleton=1",invoice.id,"ii_fixture123");
  const open=await reconcile();assert.equal(open.stripe_reports_paid,false);assert.equal(open.amount_remaining_minor,120);
  invoice.status="paid";invoice.amount_paid=120;invoice.amount_remaining=0;
  const paid=await reconcile();assert.equal(paid.stripe_reports_paid,true);assert.equal(paid.cash_receipt_verified,false);assert.equal(paid.bank_payout_verified,false);assert.equal(paid.notification_sent,false);
  invoice.amount_remaining=1;await assert.rejects(reconcile(),/inconsistent/);invoice.amount_remaining=0;
  invoice.metadata.aegi_batch="wrong";await assert.rejects(reconcile(),/mismatch/);invoice.metadata.aegi_batch=batch.batch_digest;
  invoice.lines.data[0].pricing.price_details.price="price_wrong";await assert.rejects(reconcile(),/mismatch/);
  assert.equal(f.ledger.count(),100);assert.equal(f.ledger.batch.invoice_id,invoice.id);
 }finally{f.db.close();}
});
