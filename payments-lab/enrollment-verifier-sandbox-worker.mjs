import {ConsentRegistry} from "./enrollment-consent-registry.mjs";
import {verifyStripeSetup} from "./stripe-enrollment-evidence.mjs";
const reply=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
export class AegiConsentRegistry {
 constructor(ctx){this.registry=new ConsentRegistry(ctx.storage.sql);}
 async fetch(request){
  if(new URL(request.url).pathname!=="/evidence"||request.method!=="POST")return reply(404,{error:"not found"});
  try{const evidence=this.registry.read(await request.json());return evidence?reply(200,evidence):reply(403,{error:"consent unavailable"});}catch{return reply(503,{error:"registry unavailable"});}
 }
}
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(url.pathname!=="/verify"||request.method!=="POST")return reply(404,{error:"not found"});
  if(!env.AEGI_CONSENT_REGISTRY||!env.AEGI_STRIPE_TEST_KEY)return reply(503,{error:"trusted evidence adapters not provisioned"});
  try{
   const raw=await request.text();if(raw.length>2048)return reply(400,{error:"invalid request"});
   const q=JSON.parse(raw),now=Date.now();
   if(!q||! /^[a-f0-9]{64}$/.test(q.subject??"")||! /^cus_[A-Za-z0-9]+$/.test(q.customer??"")||q.period!==new Date(now).toISOString().slice(0,7)||!Number.isInteger(q.cap)||q.cap<100||q.cap>1000)return reply(400,{error:"invalid request"});
   const registry=env.AEGI_CONSENT_REGISTRY.getByName?env.AEGI_CONSENT_REGISTRY.getByName("sandbox-consent-v1"):env.AEGI_CONSENT_REGISTRY;
   const response=await registry.fetch("https://internal/evidence",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({subject:q.subject,customer:q.customer,period:q.period,cap:q.cap})});
   if(!response.ok)return reply(403,{error:"consent unavailable"});
   const e=await response.json();
   if(!e||e.subject!==q.subject||e.customer!==q.customer||e.period!==q.period||e.cap!==q.cap||e.contractAccepted!==true||e.spendingAuthority!==true||e.revoked!==false||e.currency!=="usd"||!Number.isSafeInteger(e.budgetMinor)||e.budgetMinor<q.cap||!Number.isSafeInteger(e.expiresAt)||e.expiresAt<=now)return reply(403,{error:"consent not verified"});
   if(!await verifyStripeSetup({apiKey:env.AEGI_STRIPE_TEST_KEY,customer:q.customer,setupIntent:e.setupIntent,paymentMethod:e.paymentMethod}))return reply(403,{error:"Stripe authorization not verified"});
   if(e.expiresAt<=Date.now())return reply(403,{error:"consent expired"});
   return reply(200,{subject:q.subject,customer:q.customer,period:q.period,cap:q.cap,account:"acct_1UloKQCnCaV0JdY4",livemode:false,contractAccepted:true,spendingAuthority:true,paymentMethodAuthorized:true,revoked:false,currency:"usd",budgetMinor:e.budgetMinor,expiresAt:e.expiresAt});
  }catch{return reply(503,{error:"verification unavailable"});}
 }
};
