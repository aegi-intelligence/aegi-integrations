import test from "node:test";
import assert from "node:assert/strict";
import {financialGate} from "./stripe-financial-gate.mjs";
const now=Date.UTC(2026,11,16),subject="a".repeat(64),customer="cus_Test",period="2026-12",cap=1000;
const evidence={subject,customer,period,cap,account:"acct_1UloKQCnCaV0JdY4",livemode:false,contractAccepted:true,spendingAuthority:true,paymentMethodAuthorized:true,revoked:false,expiresAt:now+1000,currency:"usd",budgetMinor:cap};
const run=(e)=>financialGate({subject,customer,period,cap,now,verify:async()=>e});
test("valid sandbox evidence",async()=>assert.equal(await run(evidence),true));
test("reject missing or invalid evidence",async()=>{
 for(const patch of [{livemode:true},{account:"acct_other"},{contractAccepted:false},{spendingAuthority:false},{paymentMethodAuthorized:false},{revoked:true},{expiresAt:now},{budgetMinor:999},{customer:"cus_Other"},{subject:"b".repeat(64)},{period:"2026-11"},{cap:999}]){
 assert.equal(await run({...evidence,...patch}),false);
 }
 assert.equal(await run(null),false);
 assert.equal(await financialGate({subject,customer,period,cap,now,verify:async()=>{throw Error("unavailable")}}),false);
});
