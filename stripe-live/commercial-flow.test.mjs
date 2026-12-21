import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {DatabaseSync} from "node:sqlite";
import {digest} from "./pilot-ledger.mjs";
// Emulate only the Cloudflare base class and deterministic validator for a real
// Worker -> journal -> Stripe evidence -> registry -> ledger route test.
const hook=registerHooks({resolve(specifier,context,next){
 if(specifier==="cloudflare:workers")return {url:"data:text/javascript,export class DurableObject {constructor(ctx,env){this.ctx=ctx;this.env=env}}",shortCircuit:true};
 if(specifier==="../x402-worker.mjs"&&context.parentURL?.endsWith("/stripe-live/worker.mjs"))return {url:"data:text/javascript,export function validateJson(){return {status:'PASS',issues:[]}}",shortCircuit:true};
 return next(specifier,context);
}});
const {default:worker,AegiLivePilotJournal}=await import("./worker.mjs");
hook.deregister();
test("configured checkout acquires consent, enrolls, schedules and records usage without a charge",async t=>{
 const period=new Date().toISOString().slice(0,7),cap=100,token="fixture-caller-token-123456789012345678901234";
 const subject=await digest(token),admin=await digest("fixture-admin-token-123456789012345678901234");
 const env={AEGI_LIVE_ENABLED:"1",AEGI_AUTONOMOUS_ENROLLMENT:"1",AEGI_CHECKOUT_TERMS_READY:"1",AEGI_LIVE_ADMIN_DIGEST:admin,AEGI_LIVE_STRIPE_KEY:"rk_live_fixture123",AEGI_LIVE_ACCOUNT_ID:"acct_1Ulr2KCedOwulQvi",AEGI_LIVE_CLIENT_BINDINGS:"{}"};
 const dbs=[],names=new Map(),alarms=[];
 t.after(()=>dbs.forEach(db=>db.close()));
 env.AEGI_LIVE_JOURNAL={getByName(name){
  if(!names.has(name)){
   const db=new DatabaseSync(":memory:");dbs.push(db);const kv=new Map();
   const storage={sql:{exec(q,...args){const rows=db.prepare(q).all(...args);return {toArray:()=>rows};}},
    transactionSync(fn){db.exec("BEGIN");try{const result=fn();db.exec("COMMIT");return result;}catch(e){db.exec("ROLLBACK");throw e;}},
    async get(k){return kv.get(k)},async put(k,v){kv.set(k,v)},async setAlarm(at){alarms.push(at)}};
   names.set(name,new AegiLivePilotJournal({storage},env));
  }
  return names.get(name);
 }};
 const call=async(path,input,auth=token,headers={})=>worker.fetch(new Request("https://fixture.invalid"+path,input===undefined?{}:{method:"POST",headers:{Authorization:"Bearer "+auth,"Content-Type":"application/json",...headers},body:JSON.stringify(input)}),env);
 const health=await (await call("/health")).json();assert.equal(health.checkout_enabled,true);
 assert.equal(health.automatic_registration,true);
 const proposal=await (await call("/v1/enrollment/prepare",{terms_version:"aegi-b2b-v2-proposal",cap})).json();
 let accepted=false;const writes=[],account={id:env.AEGI_LIVE_ACCOUNT_ID,charges_enabled:true},customer={id:"cus_fixture",livemode:true},intent={id:"seti_fixture",customer:customer.id,livemode:true,status:"succeeded",usage:"off_session",payment_method:"pm_fixture"};
 const oldFetch=globalThis.fetch;
 t.after(()=>{globalThis.fetch=oldFetch});
 globalThis.fetch=async(url,opts)=>{
  assert.equal(new URL(url).origin,"https://api.stripe.com");assert.equal(opts.redirect,"manual");
  const path=url.split("/v1/")[1];if(opts.method==="POST")writes.push(path);
  if(path==="account")return Response.json(account);
  if(path==="customers"||path==="customers/cus_fixture")return Response.json(customer);
  if(path==="checkout/sessions")return Response.json({id:"cs_live_fixture",mode:"setup",customer:customer.id,livemode:true,url:"https://checkout.stripe.com/c/pay/fixture"});
  if(path==="checkout/sessions/cs_live_fixture")return Response.json({id:"cs_live_fixture",mode:"setup",customer:customer.id,livemode:true,status:"complete",metadata:{aegi_subject:subject,aegi_proposal:proposal.proposal_digest,aegi_period:period,aegi_cap:String(cap)},setup_intent:intent.id,consent:accepted?{terms_of_service:"accepted"}:null});
  if(path==="setup_intents/seti_fixture")return Response.json(intent);
  if(path==="payment_methods/pm_fixture")return Response.json({id:"pm_fixture",customer:customer.id,livemode:true});
  assert.fail("Unplanned Stripe operation: "+path);
 };
 const input={terms_version:"aegi-b2b-v2-proposal",cap};
 const setup=await call("/v1/enrollment/setup",input);assert.equal(setup.status,200);assert.equal((await setup.json()).payment_authorized,false);
 const completion={...input,session:"cs_live_fixture"};
 assert.equal((await call("/v1/enrollment/setup-status",completion)).status,403);
 assert.equal(alarms.length,0);
 accepted=true;
 const completed=await call("/v1/enrollment/setup-status",completion);assert.equal(completed.status,200);
 const result=await completed.json();assert.equal(result.execution_authorized,true);assert.equal(result.customer,customer.id);assert.equal(result.payment_authorized,false);
 assert.equal(alarms.length,1);assert.ok(alarms[0]>Date.now());
 assert.equal((await call("/v1/enrollment/setup-status",completion)).status,200);
 const target="/v1/customers/"+customer.id+"/"+period+"/validate-json";
 const first=await call(target,{records:[{id:"fixture"}]},token,{"Idempotency-Key":"a".repeat(64)});assert.equal(first.status,200);assert.equal((await first.json()).billed_minor,1);
 const replay=await call(target,{records:[{id:"fixture"}]},token,{"Idempotency-Key":"a".repeat(64)});assert.equal((await replay.json()).billed_minor,0);
 assert.deepEqual(writes,["customers","checkout/sessions"]);
 env.AEGI_AUTONOMOUS_ENROLLMENT="0";assert.equal((await call("/v1/enrollment/setup",input)).status,503);
});
