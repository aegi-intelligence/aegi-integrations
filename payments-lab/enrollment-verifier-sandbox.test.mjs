import test from "node:test";
import assert from "node:assert/strict";
import worker from "./enrollment-verifier-sandbox-worker.mjs";
test("private verifier denies missing, revoked or mismatched evidence and accepts matched sandbox setup",async t=>{
 const q={subject:"a".repeat(64),customer:"cus_Test",period:new Date().toISOString().slice(0,7),cap:1000};
 const evidence={...q,contractAccepted:true,spendingAuthority:true,revoked:false,currency:"usd",budgetMinor:1000,expiresAt:Date.now()+60000,setupIntent:"seti_Test",paymentMethod:"pm_Test"};
 let record=evidence,setupStatus="succeeded",calls=0;
 t.mock.method(globalThis,"fetch",async(url,opts)=>{
  calls++;assert.equal(opts.method,undefined);assert.equal(opts.redirect,"error");
  const path=new URL(url).pathname;
  const data={"/v1/account":{id:"acct_1UloKQCnCaV0JdY4"},"/v1/customers/cus_Test":{id:q.customer,livemode:false},"/v1/setup_intents/seti_Test":{id:"seti_Test",livemode:false,customer:q.customer,payment_method:"pm_Test",status:setupStatus,usage:"off_session"},"/v1/payment_methods/pm_Test":{id:"pm_Test",livemode:false,customer:q.customer}}[path];
  assert.ok(data);return Response.json(data);
 });
 const env={AEGI_STRIPE_TEST_KEY:"rk_test_synthetic",AEGI_CONSENT_REGISTRY:{fetch:async()=>Response.json(record)}};
 const req=()=>new Request("https://internal/verify",{method:"POST",body:JSON.stringify(q)});
 assert.equal((await worker.fetch(req(),{})).status,503);
 for(const patch of [{revoked:true},{contractAccepted:false},{spendingAuthority:false},{budgetMinor:999},{customer:"cus_Other"},{expiresAt:0}]){
  record={...evidence,...patch};assert.equal((await worker.fetch(req(),env)).status,403);
 }
 assert.equal(calls,0);record=evidence;setupStatus="requires_action";
 assert.equal((await worker.fetch(req(),env)).status,403);
 setupStatus="succeeded";const ok=await worker.fetch(req(),env);assert.equal(ok.status,200);assert.equal((await ok.json()).paymentMethodAuthorized,true);
});

test("administrative routes reject unauthenticated writes",async()=>{
 for(const path of ["/import","/revoke"]){
  const req=new Request("https://internal"+path,{method:"POST",body:"{}"});
  assert.equal((await worker.fetch(req,{})).status,403);
 }
});
