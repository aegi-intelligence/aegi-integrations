import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {verifySandboxWebhook,createWebhookReconciler} from "./stripe-sandbox-webhook.mjs";
const now=Date.parse("2026-12-01T01:00:00Z"),secret="whsec_synthetic_local_test";
const event={object:"event",id:"evt_test123",livemode:false,type:"invoice.paid",data:{object:{object:"invoice",id:"in_test123",livemode:false}}};
function request(e=event,{timestamp=Math.floor(now/1000),wrong=false,changed=false}={}){
 const raw=JSON.stringify(e);const signature=createHmac("sha256",wrong?"whsec_wrong_secret":secret).update(timestamp+"."+raw).digest("hex");
 return new Request("https://sandbox.invalid/sandbox/stripe/webhook",{method:"POST",headers:{"stripe-signature":`t=${timestamp},v1=${signature}`},body:changed?raw+" ":raw});
}
test("authentic sandbox event verifies; stale, tampered, forged and live events reject",async()=>{
 const e=await verifySandboxWebhook(request(),secret,now);assert.equal(e.invoiceId,"in_test123");assert.match(e.digest,/^[0-9a-f]{64}$/);
 for(const req of [request(event,{wrong:true}),request(event,{changed:true}),request(event,{timestamp:Math.floor(now/1000)-301}),request({...event,livemode:true})])
  await assert.rejects(verifySandboxWebhook(req,secret,now));
 assert.equal(await verifySandboxWebhook(request({...event,type:"customer.created"}),secret,now),null);
});
test("webhook reconciles known batch with authoritative lookup and deduplicates replay",async()=>{
 const db=new DatabaseSync(":memory:");const sql={exec(q,...args){const rows=db.prepare(q).all(...args);return {toArray:()=>rows}}};
 try{
  sql.exec("CREATE TABLE stripe_sandbox_draft(customer_ref TEXT,month TEXT,invoice_id TEXT)");
  sql.exec("INSERT INTO stripe_sandbox_draft VALUES(?,?,?)","pilot","2026-11","in_test123");
  let reads=0,status="open";const bill=async(p,a)=>{reads++;assert.equal(a,"reconcile");assert.equal(p.month,"2026-11");return {livemode:false,invoice_id:"in_test123",status};};
  const e=await verifySandboxWebhook(request(),secret,now);const process=createWebhookReconciler({sql,bill,customerRef:"pilot",clock:()=>now});
  await assert.rejects(process(e),/not yet reconciled/);assert.equal(reads,1);
  status="paid";assert.deepEqual(await process(e),{status:"reconciled",invoice_status:"paid"});
  assert.deepEqual(await process(e),{status:"duplicate"});assert.equal(reads,2);
  assert.deepEqual(await process({...e,id:"evt_other",invoiceId:"in_unknown"}),{status:"ignored"});assert.equal(reads,2);
  await assert.rejects(process({...e,digest:"f".repeat(64)}));
 }finally{db.close();}
});
