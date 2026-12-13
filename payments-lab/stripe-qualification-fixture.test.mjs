import test from "node:test";
import assert from "node:assert/strict";
import {createHash,createHmac} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {SandboxUsageLedger} from "./stripe-usage-ledger.mjs";
import {createQualification} from "./stripe-qualification-fixture.mjs";
const token="synthetic-admin-token-012345678901234567890123456789";
const secret="whsec_synthetic_qualification_test";
const adminDigest=createHash("sha256").update(token).digest("hex");
function signed(type="invoice.paid",id="evt_fixture123",invoiceId="in_fixture123",tamper=false){
 const raw=JSON.stringify({id,object:"event",livemode:false,type,data:{object:{id:invoiceId,object:"invoice",livemode:false}}});
 const t=Math.floor(Date.now()/1000);
 const signature=createHmac("sha256",secret).update(t+"."+raw).digest("hex");
 return new Request("https://sandbox.invalid/webhook",{method:"POST",headers:{"stripe-signature":`t=${t},v1=${signature}`},body:tamper?raw+" ":raw});
}
test("isolated 100-check fixture, exact aggregation, single invoice and payment, signed replay deduplicated",async()=>{
 const db=new DatabaseSync(":memory:");const sql={exec(q,...args){const rows=db.prepare(q).all(...args);return {toArray:()=>rows}}};
 try{
  const ledger=new SandboxUsageLedger(sql,1000);let validations=0,invoice,item,posts=0;
  const transport=async(url,o)=>{
   const path=new URL(url).pathname;
   if(o.method==="POST"){
    posts++;const b=o.body;
    if(path==="/v1/invoices"){
     assert.equal(b.get("customer"),"cus_fixture123");assert.equal(b.get("auto_advance"),"false");
     assert.equal(b.get("pending_invoice_items_behavior"),"exclude");
     invoice={object:"invoice",id:"in_fixture123",livemode:false,customer:"cus_fixture123",currency:"usd",metadata:{aegi_batch:b.get("metadata[aegi_batch]")},auto_advance:false,status:"draft",total:0,subtotal:0,amount_paid:0,status_transitions:{finalized_at:null},lines:{has_more:false,data:[]}};
     return Response.json(invoice);
    }
    if(path==="/v1/invoiceitems"){
     assert.equal(b.get("quantity"),"100");assert.equal(b.get("unit_amount_decimal"),"1");assert.equal(b.get("invoice"),invoice.id);
     item={object:"invoiceitem",id:"ii_fixture123",livemode:false,customer:"cus_fixture123",invoice:invoice.id,currency:"usd",amount:100,quantity:100,metadata:{aegi_batch:b.get("metadata[aegi_batch]")}};
     invoice.total=invoice.subtotal=100;
     invoice.lines.data=[{description:b.get("description"),amount:100,quantity:100,currency:"usd",livemode:false,parent:{invoice_item_details:{invoice_item:item.id}}}];
     return Response.json(item);
    }
    assert.equal(path,"/v1/invoices/in_fixture123/finalize");assert.equal(b.get("auto_advance"),"false");
    invoice.status="open";invoice.amount_remaining=100;invoice.status_transitions.finalized_at=123;return Response.json(invoice);
   }
   if(path==="/v1/invoice_payments"){
    assert.equal(new URL(url).searchParams.get("invoice"),invoice.id);
    return Response.json({object:"list",has_more:false,data:[{object:"invoice_payment",invoice:invoice.id,status:"paid",livemode:false,amount_paid:100,currency:"usd",payment:{type:"payment_intent",payment_intent:"pi_fixture123"}}]});
   }
   assert.equal(path,"/v1/invoices/in_fixture123");return Response.json(invoice);
  };
  const make=()=>createQualification({sql,ledger,apiKey:"sk_test_fixture123",customerId:"cus_fixture123",adminDigest,transport,validateJson:input=>{validations++;assert.ok(input.records[0].id.startsWith("synthetic-qualification-"));return {status:"PASS"};}});
  await assert.rejects(make().seed("wrong-token",0));assert.equal(make().status().count,0);
  await assert.rejects(make().run("draft"));assert.equal(posts,0);
  for(let i=0;i<10;i++)assert.equal((await make().seed(token,i)).count,10*(i+1));
  assert.equal(validations,100);assert.equal((await make().seed(token,0)).count,100);assert.equal(validations,100);
  const draft=await make().run("draft");assert.equal(draft.status,"draft");assert.equal(draft.total_minor,100);
  assert.deepEqual(await make().run("draft"),draft);assert.equal(posts,2);
  assert.equal((await make().seed(token,9)).count,100);assert.equal(validations,100);
  const open=await make().run("finalize");assert.equal(open.status,"open");assert.equal((await make().run("finalize")).invoice_id,draft.invoice_id);assert.equal(posts,3);
  assert.deepEqual(await make().webhook(signed("invoice.finalized","evt_final123"),secret),{status:"reconciled",invoice_status:"open"});
  await assert.rejects(make().webhook(signed(),secret),/not yet reconciled/);
  invoice.status="paid";invoice.amount_paid=100;invoice.amount_remaining=0;
  assert.deepEqual(await make().webhook(signed(),secret),{status:"reconciled",invoice_status:"paid"});
  assert.deepEqual(await make().webhook(signed(),secret),{status:"duplicate"});
  assert.deepEqual(await make().webhook(signed("invoice.paid","evt_other123","in_other123"),secret),{status:"ignored"});
  await assert.rejects(make().webhook(signed("invoice.paid","evt_fixture123","in_fixture123",true),secret));
  const paid=await make().run("reconcile");assert.equal(paid.status,"paid");assert.equal(paid.amount_paid,100);assert.equal(paid.events.length,2);
  assert.equal(posts,3);assert.equal(validations,100);
 }finally{db.close();}
});
