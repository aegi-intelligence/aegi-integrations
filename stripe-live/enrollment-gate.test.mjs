import test from "node:test";
import assert from "node:assert/strict";
import {authorizeEnrollment} from "./enrollment-gate.mjs";
const now=Date.parse("2026-12-16T00:00:00Z");
const proposal={terms_version:"aegi-b2b-v2-proposal",period:"2026-12",cap:100,currency:"usd",unit_minor:1,maximum_usage_subtotal_minor:100};
const evidence={subject:"fixture",contractAccepted:true,spendingAuthority:true,paymentMethodAuthorized:true,revoked:false,expiresAt:now+1000,currency:"usd",budgetMinor:100,termsVersion:proposal.terms_version,period:proposal.period,cap:100};
const run=(e)=>authorizeEnrollment({proposal,subject:"fixture",now,verify:async()=>e});
test("all verified conditions required",async()=>{
 assert.equal(await run(evidence),true);
 for(const key of ["contractAccepted","spendingAuthority","paymentMethodAuthorized"])assert.equal(await run({...evidence,[key]:false}),false);
 for(const patch of [{revoked:true},{expiresAt:now},{budgetMinor:99},{subject:"other"},{cap:101},{currency:"eur"},{period:"2026-11"},{termsVersion:"other"}])assert.equal(await run({...evidence,...patch}),false);
 assert.equal(await authorizeEnrollment({proposal,subject:"fixture",now}),false);
 assert.equal(await authorizeEnrollment({proposal,subject:"fixture",now,verify:async()=>{throw Error("offline")}}),false);
});
