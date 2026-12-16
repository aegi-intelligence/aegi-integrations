import test from "node:test";
import assert from "node:assert/strict";
import {readCompletedSetup} from "./checkout-acquisition.mjs";
const subject="a".repeat(64),proposalDigest="b".repeat(64),period="2026-12",cap=100;
const args={apiKey:"rk_live_fixture123",sessionId:"cs_live_fixture",subject,proposalDigest,period,cap};
const objects={account:{id:"acct_1Ulr2KCedOwulQvi",charges_enabled:true}, "checkout/sessions/cs_live_fixture":{id:args.sessionId,livemode:true,mode:"setup",status:"complete",metadata:{aegi_subject:subject,aegi_proposal:proposalDigest,aegi_period:period,aegi_cap:"100"},customer:"cus_fixture",setup_intent:"seti_fixture"},"setup_intents/seti_fixture":{id:"seti_fixture",livemode:true,customer:"cus_fixture",status:"succeeded",usage:"off_session",payment_method:"pm_fixture"},"payment_methods/pm_fixture":{id:"pm_fixture",livemode:true,customer:"cus_fixture"}};
const fetcher=async(url,options)=>{assert.ok(!options.method||options.method==="GET");return Response.json(objects[url.split("/v1/")[1]]);};
test("completed setup verifies payment but not spending delegation",async()=>{const r=await readCompletedSetup({...args,fetcher});assert.equal(r.paymentMethodAuthorized,true);assert.equal(r.spendingAuthorityVerified,false);});
test("rejects mismatched proposal and test credentials",async()=>{await assert.rejects(readCompletedSetup({...args,cap:101,fetcher}));await assert.rejects(readCompletedSetup({...args,apiKey:"rk_test_fixture",fetcher}));});
