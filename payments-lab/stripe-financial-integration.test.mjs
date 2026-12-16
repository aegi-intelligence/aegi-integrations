import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {financialGate} from "./stripe-financial-gate.mjs";
import {createSandboxHttpHandler} from "./stripe-sandbox-http.mjs";
import {createSandboxJsonBridge} from "./stripe-json-bridge.mjs";
test("authorized HTTP execution, replay, conflict and mixed protocol rejection",async()=>{
 const token="synthetic-local-pilot-token-1234567890",subject=createHash("sha256").update(token).digest("hex"),customer="cus_Test",period=new Date().toISOString().slice(0,7),cap=1000;
 const rows=new Map();let executions=0,checks=0,authorized=true;
 const ledger={get:id=>rows.get(id),reserve(e){const old=rows.get(e.id);if(old){if(old.inputDigest!==e.inputDigest)throw Error("conflict");return {...old,created:false};}rows.set(e.id,{...e,state:"reserved"});return {created:true};},finish(e,outcome){rows.set(e.id,{...e,...outcome});}};
 const bridge=createSandboxJsonBridge({livemode:false,customerRef:"ci",tokenDigest:subject,ledger,validateJson:()=>{executions++;return {status:"PASS"};}});
 const execute=async input=>{
  if(createHash("sha256").update(input.token).digest("hex")!==subject)return {status:401,body:{}};
  const ok=await financialGate({subject,customer,period,cap,verify:async()=>{checks++;return {subject,customer,period,cap,account:"acct_1UloKQCnCaV0JdY4",livemode:false,contractAccepted:authorized,spendingAuthority:true,paymentMethodAuthorized:true,revoked:false,expiresAt:Date.now()+60000,currency:"usd",budgetMinor:cap};}});
  return ok?bridge(input):{status:403,body:{}};
 };
 const handler=createSandboxHttpHandler({livemode:false,executeJson:execute,executeTransfer:execute});
 const post=(extra={},body='{"records":[{"id":"test"}]}')=>handler(new Request("https://test.invalid/sandbox/stripe/validate-json",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","Idempotency-Key":"a".repeat(64),...extra},body}));
 assert.equal((await post({"PAYMENT-SIGNATURE":"synthetic"})).status,400);assert.equal(checks,0);
 authorized=false;assert.equal((await post()).status,403);assert.equal(rows.size,0);
 authorized=true;const first=await post();assert.equal(first.status,200);const original=await first.json();
 const replay=await post();assert.equal(replay.status,200);const recovered=await replay.json();assert.equal(recovered.status,"already_completed");assert.equal(recovered.verification_id,original.verification_id);
 assert.equal((await post({},'{"records":[]}')).status,409);
 assert.equal(executions,1);assert.equal(rows.size,1);
});
