// Remote sandbox qualification only. No invoice creation, signing, settlement or charge.
// Run with existing pilot secrets supplied locally via a secure environment.
// Reuse the same qualification key after uncertainty; do not generate a new one.
import assert from "node:assert/strict";
const base="https://aegi-stripe-sandbox.malglaivecyril.workers.dev";
const client=process.env.AEGI_STRIPE_PILOT_CLIENT_TOKEN;
const admin=process.env.AEGI_STRIPE_PILOT_ADMIN_TOKEN;
const key=process.env.AEGI_STRIPE_QUALIFICATION_KEY;
if(![client,admin].every(t=>typeof t==="string"&&/^[A-Za-z0-9_-]{32,256}$/.test(t))||client===admin||
 typeof key!=="string"||!/^[0-9a-f]{64}$/.test(key))throw Error("Supply distinct existing sandbox tokens and a stable qualification key securely.");
const month=new Date().toISOString().slice(0,7);
const route="/sandbox/stripe/validate-json",preview="/sandbox/stripe/preview?month="+month;
const raw=JSON.stringify({records:[{id:"aegi-remote-synthetic-qualification"}],requiredFields:["id"]});
async function post(path,token,body=raw,extra={}){
 const start=performance.now();
 const response=await fetch(base+path,{method:"POST",redirect:"manual",signal:AbortSignal.timeout(20000),headers:{
  Authorization:"Bearer "+token,"Content-Type":"application/json","Idempotency-Key":key,...extra},body});
 const data=await response.json().catch(()=>null);
 return {status:response.status,data,ms:Math.round(performance.now()-start)};
}
function amount(r){
 assert.equal(r.status,200,"preview failed");
 const x=r.data;
 assert.ok(x&&x.livemode===false&&Number.isSafeInteger(x.total_minor)&&x.total_minor>=0,"invalid sandbox preview");
 if(x.total_minor>0){assert.equal(x.amount_paid,0);assert.equal(x.finalized,false);assert.equal(x.currency,"usd");assert.match(x.id,/^upcoming_in_/);}
 else assert.equal(x.count,0);
 return x.total_minor;
}
try{
 assert.equal((await post(preview,client)).status,401,"client must not access admin preview");
 const before=await post(preview,admin),baseline=amount(before);
 assert.equal((await post(route,client,raw,{"PAYMENT-SIGNATURE":"synthetic-not-a-payment"})).status,400,"mixed protocol not rejected");
 const first=await post(route,client);
 assert.equal(first.status,200,"validation failed");
 const recoveredFirst=first.data?.status==="already_completed";
 assert.equal(recoveredFirst?first.data.verdict?.status:first.data?.status,"PASS");
 assert.match(first.data.verification_id,/^[0-9a-f]{64}$/);
 const repeat=await post(route,client);
 assert.equal(repeat.status,200);
 assert.equal(repeat.data?.status,"already_completed");
 assert.equal(repeat.data.verdict?.status,"PASS");
 assert.equal(repeat.data.verification_id,first.data.verification_id);
 const modified=JSON.stringify({records:[{id:"changed"}],requiredFields:["id"]});
 assert.equal((await post(route,client,modified)).status,409,"changed input must conflict");
 const after=await post(preview,admin),total=amount(after);
 assert.equal(new Date().toISOString().slice(0,7),month,"UTC month changed");
 assert.equal(total-baseline,recoveredFirst?0:1,"unexpected usage delta; reconcile concurrent activity before retry");
 console.log(JSON.stringify({sandbox:true,period:month,initial_minor:baseline,final_minor:total,delta_minor:total-baseline,recovered:recoveredFirst,amount_paid:0,finalized:false,preview_id:after.data.id,verification_id:first.data.verification_id,http_ms:{preview_before:before.ms,first:first.ms,replay:repeat.ms,preview_after:after.ms}}));
}catch{
 console.error("Qualification incomplete; retain the same key and reconcile sandbox usage before retry. No invoice or charge was requested.");
 process.exitCode=1;
}
