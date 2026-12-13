import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {SandboxUsageLedger} from "./stripe-usage-ledger.mjs";
import {createDraftBilling} from "./stripe-draft-billing.mjs";
function fixture({lostResponse=false,badTotal=false,lostFinalize=false}={}){
 const db=new DatabaseSync(":memory:");const sql={exec(q,...args){const s=db.prepare(q);return {toArray:()=>s.all(...args)}}};
 // Some SQL calls are intentionally not consumed by the ledger; execute eagerly.
 sql.exec=(q,...args)=>{const s=db.prepare(q);const rows=s.all(...args);return {toArray:()=>rows}};
 const ledger=new SandboxUsageLedger(sql),period={livemode:false,customerRef:"pilot",month:"2026-11"};
 const e={id:"a".repeat(64),inputDigest:"b".repeat(64),customerRef:"pilot",month:period.month,route:"/validate-json",billingChannel:"stripe",livemode:false};
 ledger.reserve(e);ledger.finish(e,{state:"completed",outcomeDigest:"c".repeat(64)});
 let now=Date.parse("2026-12-01T01:00:00Z"),invoice,item,posts=0;const keys=new Map();
 const transport=async(url,o)=>{
  const path=new URL(url).pathname;
  if(o.method==="POST"){
   posts++;const k=o.headers["Idempotency-Key"];if(keys.has(k))return Response.json(keys.get(k));
   const b=o.body;
   if(path==="/v1/invoices/in_test123/finalize"){
    assert.equal(b.get("auto_advance"),"false");invoice.status="open";invoice.amount_remaining=1;invoice.status_transitions.finalized_at=123;
    keys.set(k,structuredClone(invoice));if(lostFinalize){lostFinalize=false;throw Error("lost");}return Response.json(invoice);
   }
   assert.equal(b.get("customer"),"cus_test123");
   if(path==="/v1/invoices"){
    assert.equal(b.get("auto_advance"),"false");assert.equal(b.get("pending_invoice_items_behavior"),"exclude");
    invoice={object:"invoice",id:"in_test123",livemode:false,customer:"cus_test123",currency:"usd",metadata:{aegi_batch:b.get("metadata[aegi_batch]")},auto_advance:false,status:"draft",total:0,subtotal:0,amount_paid:0,status_transitions:{finalized_at:null},lines:{has_more:false,data:[]}};
    keys.set(k,structuredClone(invoice));return Response.json(invoice);
   }
   assert.equal(path,"/v1/invoiceitems");
   assert.equal(b.get("invoice"),invoice.id);assert.equal(b.get("unit_amount_decimal"),"1");
   item={object:"invoiceitem",id:"ii_test123",livemode:false,customer:"cus_test123",invoice:invoice.id,currency:"usd",amount:1,quantity:1,metadata:{aegi_batch:b.get("metadata[aegi_batch]")}};
   invoice.total=invoice.subtotal=badTotal?2:1;
   invoice.lines.data=[{description:b.get("description"),amount:1,quantity:1,currency:"usd",livemode:false,parent:{invoice_item_details:{invoice_item:item.id}}}];
   keys.set(k,item);if(lostResponse){lostResponse=false;throw Error("lost");}return Response.json(item);
  }
  if(path==="/v1/invoice_payments"){assert.equal(new URL(url).searchParams.get("invoice"),invoice.id);return Response.json({object:"list",has_more:false,data:[{object:"invoice_payment",invoice:invoice.id,status:"paid",livemode:false,amount_paid:invoice.amount_paid,currency:"usd",payment:{type:"payment_intent",payment_intent:"pi_test123"}}]});}
  assert.equal(path,"/v1/invoices/in_test123");return Response.json(invoice);
 };
 const make=(overrides={})=>createDraftBilling({sql,ledger,apiKey:"sk_test_123456789",customerId:"cus_test123",livemode:false,transport,clock:()=>now,...overrides});
 return {db,sql,ledger,period,make,posts:()=>posts,advance:ms=>now+=ms,markPaid:()=>{invoice.status="paid";invoice.amount_paid=1;invoice.amount_remaining=0;}};
}
test("sealed usage creates exactly one draft and item across invocation recovery",async()=>{const f=fixture();try{
 const first=await f.make()(f.period);assert.deepEqual(first,{livemode:false,status:"draft",invoice_id:"in_test123",total_minor:1,amount_paid:0,finalized:false});
 assert.deepEqual(await f.make()(f.period),first);assert.equal(f.posts(),2);
}finally{f.db.close();}});
test("lost item response retries same key without duplicate item",async()=>{const f=fixture({lostResponse:true});try{
 await assert.rejects(f.make()(f.period),/uncertain/);
 assert.equal((await f.make()(f.period)).total_minor,1);assert.equal(f.posts(),3);
}finally{f.db.close();}});
test("expired uncertain item never resends",async()=>{const f=fixture({lostResponse:true});try{
 await assert.rejects(f.make()(f.period),/uncertain/);f.advance(21*3600000);
 await assert.rejects(f.make()(f.period),/window expired/);assert.equal(f.posts(),2);
}finally{f.db.close();}});
test("wrong invoice total fails reconciliation without another write",async()=>{const f=fixture({badTotal:true});try{
 await assert.rejects(f.make()(f.period),/reconciliation mismatch/);
 await assert.rejects(f.make()(f.period),/reconciliation mismatch/);assert.equal(f.posts(),2);
}finally{f.db.close();}});
test("live keys and mode refused, customer change cannot create another draft",async()=>{const f=fixture();try{
 assert.throws(()=>f.make({livemode:true}));assert.throws(()=>f.make({apiKey:"sk_live_123456789"}));
 await f.make()(f.period);await assert.rejects(f.make({customerId:"cus_other123"})(f.period),/binding conflict/);assert.equal(f.posts(),2);
}finally{f.db.close();}});
test("current month rejected; no Stripe calls",async()=>{const f=fixture();try{
 await assert.rejects(f.make()({...f.period,month:"2026-12"}));assert.equal(f.posts(),0);
}finally{f.db.close();}});

test("finalization requires complete draft; readback and replay make no extra POST",async()=>{const f=fixture();try{
 await assert.rejects(f.make()(f.period,"finalize"),/no existing/);assert.equal(f.posts(),0);
 await f.make()(f.period);const open=await f.make()(f.period,"finalize");assert.equal(open.status,"open");assert.equal(open.amount_paid,0);
 assert.deepEqual(await f.make()(f.period,"finalize"),open);assert.equal(f.posts(),3);
 f.markPaid();const paid=await f.make()(f.period,"reconcile");assert.equal(paid.status,"paid");assert.equal(paid.amount_paid,1);assert.equal(f.posts(),3);
}finally{f.db.close();}});
test("lost finalization response recovered by authoritative readback",async()=>{const f=fixture({lostFinalize:true});try{
 await f.make()(f.period);await assert.rejects(f.make()(f.period,"finalize"),/uncertain/);
 assert.equal((await f.make()(f.period,"finalize")).status,"open");assert.equal(f.posts(),3);
}finally{f.db.close();}});
