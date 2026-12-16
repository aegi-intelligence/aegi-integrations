import test from "node:test";
import assert from "node:assert/strict";
import {verifyEnrollment} from "./enrollment-verifier.mjs";
const now=Date.parse("2026-12-16T00:00:00Z"),subject="a".repeat(64),customer="cus_fixture";
const proposal={terms_version:"aegi-b2b-v2-proposal",period:"2026-12",cap:100,currency:"usd",unit_minor:1,maximum_usage_subtotal_minor:100};
const common={subject,customer,verified:true,revoked:false,expiresAt:now+1000};
const records={contract:{...common,termsVersion:proposal.terms_version,period:proposal.period,cap:100},mandate:{...common,currency:"usd",period:proposal.period,budgetMinor:100},payment:{...common,account:"acct_1Ulr2KCedOwulQvi",livemode:true,authorized:true}};
const run=(r)=>verifyEnrollment({subject,proposal,now,adapters:Object.fromEntries(Object.entries(r).map(([k,v])=>[k,async()=>v]))});
test("independent evidence must agree",async()=>{
 assert.equal((await run(records)).paymentMethodAuthorized,true);
 for(const key of Object.keys(records))assert.equal(await run({...records,[key]:null}),null);
 for(const patch of [{livemode:false},{authorized:false},{customer:"cus_other"},{revoked:true},{expiresAt:now},{account:"acct_other"}])assert.equal(await run({...records,payment:{...records.payment,...patch}}),null);
 assert.equal(await run({...records,mandate:{...records.mandate,budgetMinor:99}}),null);
 assert.equal(await verifyEnrollment({subject,proposal,now,adapters:{}}),null);
});
