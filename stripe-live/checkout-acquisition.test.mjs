import test from "node:test";
import assert from "node:assert/strict";
import {acquireSetup,readCompletedSetup} from "./checkout-acquisition.mjs";
const subject="a".repeat(64),proposalDigest="b".repeat(64),period="2026-12",cap=100;
const args={apiKey:"rk_live_fixture123",sessionId:"cs_live_fixture",subject,proposalDigest,period,cap};
const objects={account:{id:"acct_1Ulr2KCedOwulQvi",charges_enabled:true}, "checkout/sessions/cs_live_fixture":{id:args.sessionId,livemode:true,mode:"setup",status:"complete",metadata:{aegi_subject:subject,aegi_proposal:proposalDigest,aegi_period:period,aegi_cap:"100"},customer:"cus_fixture",setup_intent:"seti_fixture"},"setup_intents/seti_fixture":{id:"seti_fixture",livemode:true,customer:"cus_fixture",status:"succeeded",usage:"off_session",payment_method:"pm_fixture"},"payment_methods/pm_fixture":{id:"pm_fixture",livemode:true,customer:"cus_fixture"}};
const fetcher=async(url,options)=>{assert.ok(!options.method||options.method==="GET");assert.equal(options.redirect,"manual");return Response.json(objects[url.split("/v1/")[1]]);};
test("completed setup verifies payment but not spending delegation",async()=>{const r=await readCompletedSetup({...args,fetcher});assert.equal(r.paymentMethodAuthorized,true);assert.equal(r.spendingAuthorityVerified,false);});
test("rejects mismatched proposal and test credentials",async()=>{await assert.rejects(readCompletedSetup({...args,cap:101,fetcher}));await assert.rejects(readCompletedSetup({...args,apiKey:"rk_test_fixture",fetcher}));});

test("creates setup only, with bounded consent and no redirect following",async()=>{
 const calls=[],currentPeriod=new Date().toISOString().slice(0,7);
 const r=await acquireSetup({...args,period:currentPeriod,successUrl:"https://aegi-stripe-live.malglaivecyril.workers.dev/enrollment/complete",cancelUrl:"https://aegi-stripe-live.malglaivecyril.workers.dev/enrollment/cancel",fetcher:async(url,options)=>{
  assert.equal(options.redirect,"manual");const path=url.split("/v1/")[1];calls.push(path);
  if(path==="account")return Response.json(objects.account);
  assert.equal(options.method,"POST");assert.ok(options.headers["Idempotency-Key"]);
  if(path==="customers")return Response.json({id:"cus_fixture",livemode:true});
  assert.equal(path,"checkout/sessions");assert.equal(options.body.get("mode"),"setup");
  assert.equal(options.body.get("allowed_payment_method_types[0]"),"card");
  assert.equal(options.body.get("consent_collection[terms_of_service]"),"required");
  assert.match(options.body.get("custom_text[submit][message]"),/No charge now; no automatic renewal/);
  return Response.json({id:"cs_live_fixture",customer:"cus_fixture",livemode:true,mode:"setup",url:"https://checkout.stripe.com/c/pay/fixture"});
 }});
 assert.deepEqual(calls,["account","customers","checkout/sessions"]);assert.equal(r.payment_authorized,false);
});
test("refuses Stripe redirect or non-success response",async()=>{
 await assert.rejects(readCompletedSetup({...args,fetcher:async()=>new Response(null,{status:302,headers:{Location:"https://example.com"}})}));
});
test("explicit Stripe terms acceptance is required separately from payment setup",async()=>{
 const withConsent=async(url,opts)=>{const res=await fetcher(url,opts),obj=await res.json();return Response.json(obj.id===args.sessionId?{...obj,consent:{terms_of_service:"accepted"}}:obj);};
 assert.equal((await readCompletedSetup({...args,fetcher})).termsAccepted,false);
 assert.equal((await readCompletedSetup({...args,fetcher:withConsent})).termsAccepted,true);
});
