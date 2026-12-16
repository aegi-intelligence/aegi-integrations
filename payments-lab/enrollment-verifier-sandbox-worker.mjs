import {ConsentRegistry} from "./enrollment-consent-registry.mjs";
import {verifyStripeSetup} from "./stripe-enrollment-evidence.mjs";
const reply=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
async function adminAuthorized(request,env){
 const token=request.headers.get("authorization")??"";
 if(!/^Bearer [A-Za-z0-9_-]{32,256}$/.test(token)||! /^[a-f0-9]{64}$/.test(env.AEGI_CONSENT_ADMIN_DIGEST??""))return false;
 const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token.slice(7))));
 const expected=env.AEGI_CONSENT_ADMIN_DIGEST;let diff=0;
 for(let i=0;i<32;i++)diff|=bytes[i]^parseInt(expected.slice(i*2,i*2+2),16);
 return diff===0;
}
export class AegiConsentRegistry {
 constructor(ctx,env){this.registry=new ConsentRegistry(ctx.storage.sql);this.env=env;}
 async fetch(request){
  const path=new URL(request.url).pathname;
  if(["/import","/revoke"].includes(path)&&request.method==="POST"){
   if(!await adminAuthorized(request,this.env))return reply(403,{error:"operator authorization required"});
   try{
    const raw=await request.text();if(raw.length>4096)return reply(400,{error:"invalid request"});
    const e=JSON.parse(raw);
    if(path==="/revoke")return this.registry.revoke(e.subject,e.period)?reply(200,{revoked:true}):reply(400,{error:"invalid request"});
    if(!await verifyStripeSetup({apiKey:this.env.AEGI_STRIPE_TEST_KEY,customer:e.customer,setupIntent:e.setupIntent,paymentMethod:e.paymentMethod}))return reply(403,{error:"Stripe evidence unavailable"});
    return this.registry.insert(e)?reply(201,{registered:true}):reply(409,{error:"invalid or existing evidence"});
   }catch{return reply(503,{error:"registry unavailable"});}
  }
  if(path!=="/evidence"||request.method!=="POST")return reply(404,{error:"not found"});
  try{const evidence=this.registry.read(await request.json());return evidence?reply(200,evidence):reply(403,{error:"consent unavailable"});}catch{return reply(503,{error:"registry unavailable"});}
 }
}
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(["/import","/revoke"].includes(url.pathname)&&request.method==="POST"){
   if(!await adminAuthorized(request,env))return reply(403,{error:"operator authorization required"});
   if(!env.AEGI_CONSENT_REGISTRY?.getByName)return reply(503,{error:"registry unavailable"});
   return env.AEGI_CONSENT_REGISTRY.getByName("sandbox-consent-v1").consentEvidence(request);
  }
  if(url.pathname!=="/verify"||request.method!=="POST")return reply(404,{error:"not found"});
  if(!env.AEGI_CONSENT_REGISTRY||!env.AEGI_STRIPE_TEST_KEY)return reply(503,{error:"trusted evidence adapters not provisioned"});
  try{
   const raw=await request.text();if(raw.length>2048)return reply(400,{error:"invalid request"});
   const q=JSON.parse(raw),now=Date.now();
   if(!q||! /^[a-f0-9]{64}$/.test(q.subject??"")||! /^cus_[A-Za-z0-9]+$/.test(q.customer??"")||q.period!==new Date(now).toISOString().slice(0,7)||!Number.isInteger(q.cap)||q.cap<100||q.cap>1000)return reply(400,{error:"invalid request"});
   const registry=env.AEGI_CONSENT_REGISTRY.getByName?env.AEGI_CONSENT_REGISTRY.getByName("sandbox-consent-v1"):env.AEGI_CONSENT_REGISTRY;
   const evidenceRequest=new Request("https://internal/evidence",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({subject:q.subject,customer:q.customer,period:q.period,cap:q.cap})});
   const response=await (registry.consentEvidence?registry.consentEvidence(evidenceRequest):registry.fetch(evidenceRequest));
   if(!response.ok)return reply(403,{error:"consent unavailable"});
   const e=await response.json();
   if(!e||e.subject!==q.subject||e.customer!==q.customer||e.period!==q.period||e.cap!==q.cap||e.contractAccepted!==true||e.spendingAuthority!==true||e.revoked!==false||e.currency!=="usd"||!Number.isSafeInteger(e.budgetMinor)||e.budgetMinor<q.cap||!Number.isSafeInteger(e.expiresAt)||e.expiresAt<=now)return reply(403,{error:"consent not verified"});
   if(!await verifyStripeSetup({apiKey:env.AEGI_STRIPE_TEST_KEY,customer:q.customer,setupIntent:e.setupIntent,paymentMethod:e.paymentMethod}))return reply(403,{error:"Stripe authorization not verified"});
   if(e.expiresAt<=Date.now())return reply(403,{error:"consent expired"});
   return reply(200,{subject:q.subject,customer:q.customer,period:q.period,cap:q.cap,account:"acct_1UloKQCnCaV0JdY4",livemode:false,contractAccepted:true,spendingAuthority:true,paymentMethodAuthorized:true,revoked:false,currency:"usd",budgetMinor:e.budgetMinor,expiresAt:e.expiresAt});
  }catch{return reply(503,{error:"verification unavailable"});}
 }
};
