import {AegiConsentRegistry} from "./enrollment-verifier-sandbox-worker.mjs";
import {ConsentRegistry} from "./enrollment-consent-registry.mjs";
import {verifyStripeSetup} from "./stripe-enrollment-evidence.mjs";
import {financialGate} from "./stripe-financial-gate.mjs";
import {DurableObject} from "cloudflare:workers";
import {validateJson,verdict} from "../x402-worker.mjs";
import {SandboxUsageLedger} from "./stripe-usage-ledger.mjs";
import {createSandboxJsonBridge} from "./stripe-json-bridge.mjs";
import {createSandboxHttpHandler} from "./stripe-sandbox-http.mjs";
import {createDraftBilling} from "./stripe-draft-billing.mjs";
import {verifySandboxWebhook,createWebhookReconciler} from "./stripe-sandbox-webhook.mjs";
import {createQualification} from "./stripe-qualification-fixture.mjs";
import {buildSandboxPreview} from "./stripe-billing-lab.mjs";
import {previewSandboxStripe,StripeSandboxDiagnostic} from "./stripe-preview-transport.mjs";
const consentTestCustomer="cus_Voskw31veuRgPD";
const consentTestJournal="isolated-stripe-consent-qualification-v1";
const hex=/^[0-9a-f]{64}$/;
const reply=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
function equal(a,b){if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
function enabled(env){return env.AEGI_STRIPE_SANDBOX_ONLY==="1"&&env.AEGI_ENABLE_MAINNET_SETTLEMENT!=="1"&&env.AEGI_ENABLE_MPP_MAINNET!=="1"&&hex.test(env.AEGI_STRIPE_CLIENT_TOKEN_DIGEST??"")&&/^[A-Za-z0-9_-]{1,128}$/.test(env.AEGI_STRIPE_CUSTOMER_REF??"");}
function billingEnabled(env){return enabled(env)&&env.AEGI_STRIPE_DRAFT_BILLING==="1"&&env.AEGI_ENABLE_MAINNET_SETTLEMENT==="0"&&env.AEGI_ENABLE_MPP_MAINNET==="0";}
function qualificationEnabled(env){return billingEnabled(env)&&env.AEGI_STRIPE_SANDBOX_WEBHOOK==="1"&&env.AEGI_STRIPE_QUALIFICATION==="1"&&/^cus_[A-Za-z0-9]{1,128}$/.test(env.AEGI_STRIPE_QUALIFICATION_CUSTOMER_ID??"")&&env.AEGI_STRIPE_QUALIFICATION_CUSTOMER_ID!==env.AEGI_STRIPE_TEST_CUSTOMER_ID;}
async function authorizedAdmin(request,env){
 const auth=request.headers.get("authorization")??"";
 return /^Bearer [A-Za-z0-9_-]{32,256}$/.test(auth)&&hex.test(env.AEGI_STRIPE_ADMIN_TOKEN_DIGEST??"")&&!equal(env.AEGI_STRIPE_ADMIN_TOKEN_DIGEST,env.AEGI_STRIPE_CLIENT_TOKEN_DIGEST)&&equal(await digest(auth.slice(7)),env.AEGI_STRIPE_ADMIN_TOKEN_DIGEST);
}
function previousUtcMonth(ms){const d=new Date(ms);if(!Number.isFinite(d.getTime()))throw Error("invalid schedule time");return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-1,1)).toISOString().slice(0,7);}
export class AegiStripeSandboxJournal extends DurableObject {
 constructor(ctx,env){super(ctx,env);this.ledger=new SandboxUsageLedger(ctx.storage.sql,1000);}
 async consentEvidence(request){
  if(this.ctx.id.name!=="sandbox-consent-v1")return reply(403,{error:"wrong registry instance"});
  return new AegiConsentRegistry(this.ctx,this.env).fetch(request);
 }
 async readConsentRecord(query){
  if(this.ctx.id.name!=="sandbox-consent-v1")return null;
  return new ConsentRegistry(this.ctx.storage.sql).read(query)??null;
 }
 async runMonthlyDraft(scheduledTime){
  const env=this.env;if(!billingEnabled(env)||env.AEGI_STRIPE_MONTHLY_DRAFT!=="1")return {status:"disabled"};
  const month=previousUtcMonth(scheduledTime);
  try{const bill=createDraftBilling({sql:this.ctx.storage.sql,ledger:this.ledger,apiKey:env.AEGI_STRIPE_TEST_KEY,customerId:env.AEGI_STRIPE_TEST_CUSTOMER_ID,livemode:false});const result=await bill({livemode:false,customerRef:env.AEGI_STRIPE_CUSTOMER_REF,month});console.log(JSON.stringify({event:"stripe_sandbox_monthly_draft",month,status:result.status,total_minor:result.total_minor}));return {status:result.status};}
  catch{console.log(JSON.stringify({event:"stripe_sandbox_monthly_draft",month,status:"reconciliation_required"}));return {status:"reconciliation_required"};}
 }
 async fetch(request){
  const isolated=this.ctx.id.name===consentTestJournal;
  const env=isolated?{...this.env,AEGI_STRIPE_TEST_CUSTOMER_ID:consentTestCustomer,AEGI_STRIPE_CUSTOMER_REF:"consent-qualification-v1",AEGI_STRIPE_DRAFT_BILLING:"0"}:this.env;if(!enabled(env))return reply(503,{error:"sandbox disabled"});
  try{
   const url=new URL(request.url);
   if(isolated&&["/sandbox/stripe/consent/ledger","/sandbox/stripe/consent/draft","/sandbox/stripe/consent/finalize","/sandbox/stripe/consent/reconcile"].includes(url.pathname)){
    if(request.method!=="POST")return reply(405,{error:"POST required"});
    const auth=request.headers.get("authorization")??"";
    if(!/^Bearer [A-Za-z0-9_-]{32,256}$/.test(auth)||!hex.test(env.AEGI_CONSENT_ADMIN_DIGEST??"")||equal(env.AEGI_CONSENT_ADMIN_DIGEST,env.AEGI_STRIPE_CLIENT_TOKEN_DIGEST)||!equal(await digest(auth.slice(7)),env.AEGI_CONSENT_ADMIN_DIGEST))return reply(403,{error:"operator authorization required"});
    const month=new Date().toISOString().slice(0,7);
    const p={livemode:false,customerRef:env.AEGI_STRIPE_CUSTOMER_REF,month};
    const aggregation=buildSandboxPreview({...p,events:this.ledger.completedEvents(p)});
    const action=url.pathname.split("/").pop();
    if(action==="ledger")return reply(200,{livemode:false,month,count:aggregation.count,total_minor:aggregation.total_minor,currency:"usd"});
    if(env.AEGI_ENABLE_MAINNET_SETTLEMENT!=="0"||env.AEGI_ENABLE_MPP_MAINNET!=="0"||env.AEGI_STRIPE_TEST_CUSTOMER_ID!==consentTestCustomer||aggregation.count!==50||aggregation.total_minor!==50)return reply(409,{error:"isolated qualification batch mismatch"});
    // Only this fixed synthetic journal may close its current period early.
    const ledger=this.ledger;
    const qualificationLedger={sealPeriod(params){
     if(params.livemode!==false||params.customerRef!=="consent-qualification-v1"||params.month!==month)throw Error("qualification binding mismatch");
     const next=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),1));
     return ledger.sealPeriod(params,next);
    }};
    try{
     const bill=createDraftBilling({sql:this.ctx.storage.sql,ledger:qualificationLedger,apiKey:env.AEGI_STRIPE_TEST_KEY,customerId:consentTestCustomer,livemode:false,transport:(...args)=>fetch(...args)});
     return reply(200,await bill(p,action));
    }catch{return reply(409,{error:"qualification invoice reconciliation required"});}
   }
   if(url.pathname==="/sandbox/stripe/qualification"||url.pathname==="/sandbox/stripe/qualification/webhook"){
    if(!qualificationEnabled(env))return reply(503,{error:"qualification disabled"});
    if(request.method!=="POST")return reply(405,{error:"POST required"});
    const webhook=url.pathname.endsWith("/webhook");
    if(!webhook&&!await authorizedAdmin(request,env))return reply(401,{error:"administrator authorization required"});
    try{
     const q=createQualification({sql:this.ctx.storage.sql,ledger:this.ledger,apiKey:env.AEGI_STRIPE_TEST_KEY,customerId:env.AEGI_STRIPE_QUALIFICATION_CUSTOMER_ID,adminDigest:env.AEGI_STRIPE_ADMIN_TOKEN_DIGEST,validateJson});
     if(webhook)return reply(200,await q.webhook(request,env.AEGI_STRIPE_SANDBOX_WEBHOOK_SECRET));
     const op=url.searchParams.get("op");
     if(op==="status")return reply(200,q.status());
     if(op==="seed"){
      const batch=url.searchParams.get("batch");
      if(!/^[0-9]$/.test(batch??""))return reply(400,{error:"invalid batch"});
      return reply(200,await q.seed(request.headers.get("authorization").slice(7),Number(batch)));
     }
     if(["draft","finalize","reconcile"].includes(op))return reply(200,await q.run(op));
     return reply(400,{error:"unknown qualification operation"});
    }catch{return reply(503,{error:"qualification reconciliation required; do not generate a new fixture"});}
   }
   if(url.pathname==="/sandbox/stripe/webhook"){
    if(!billingEnabled(env)||env.AEGI_STRIPE_SANDBOX_WEBHOOK!=="1")return reply(503,{error:"sandbox webhook disabled"});
    let event;try{event=await verifySandboxWebhook(request,env.AEGI_STRIPE_SANDBOX_WEBHOOK_SECRET);}catch{return reply(400,{error:"webhook rejected"});}
    try{const sql=this.ctx.storage.sql;const bill=createDraftBilling({sql,ledger:this.ledger,apiKey:env.AEGI_STRIPE_TEST_KEY,customerId:env.AEGI_STRIPE_TEST_CUSTOMER_ID,livemode:false});
     return reply(200,await createWebhookReconciler({sql,bill,customerRef:env.AEGI_STRIPE_CUSTOMER_REF})(event));
    }catch{return reply(503,{error:"webhook reconciliation pending"});}
   }
   if(["/sandbox/stripe/preview","/sandbox/stripe/seal","/sandbox/stripe/draft","/sandbox/stripe/finalize","/sandbox/stripe/reconcile"].includes(url.pathname)){
    if(request.method!=="POST")return reply(405,{error:"POST required"});
    const auth=request.headers.get("authorization")??"";
    if(!/^Bearer [A-Za-z0-9_-]{32,256}$/.test(auth)||!hex.test(env.AEGI_STRIPE_ADMIN_TOKEN_DIGEST??"")||equal(env.AEGI_STRIPE_ADMIN_TOKEN_DIGEST,env.AEGI_STRIPE_CLIENT_TOKEN_DIGEST)||!equal(await digest(auth.slice(7)),env.AEGI_STRIPE_ADMIN_TOKEN_DIGEST))return reply(401,{error:"administrator authorization required"});
    const month=url.searchParams.get("month");
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month??""))return reply(400,{error:"month required"});
    const p={livemode:false,customerRef:env.AEGI_STRIPE_CUSTOMER_REF,month};
    if(["/sandbox/stripe/draft","/sandbox/stripe/finalize","/sandbox/stripe/reconcile"].includes(url.pathname)){
     if(!billingEnabled(env))return reply(503,{error:"draft billing disabled"});
     const action=url.pathname.split("/").pop();
     if(action==="finalize"&&env.AEGI_STRIPE_SANDBOX_FINALIZE!=="1")return reply(503,{error:"sandbox finalization disabled"});
     try{
      const bill=createDraftBilling({sql:this.ctx.storage.sql,ledger:this.ledger,apiKey:env.AEGI_STRIPE_TEST_KEY,customerId:env.AEGI_STRIPE_TEST_CUSTOMER_ID,livemode:false});
      return reply(200,await bill(p,action));
     }catch{return reply(409,{error:"draft not reconciled; do not generate a new batch"});}
    }
    if(url.pathname==="/sandbox/stripe/seal"){
     if(month>=new Date().toISOString().slice(0,7))return reply(409,{error:"period still open"});
     try{
      const sealed=this.ledger.sealPeriod(p);
      const aggregation=buildSandboxPreview({...p,events:sealed.events});
      return reply(200,{livemode:false,month,closed_at:sealed.closedAt,count:aggregation.count,total_minor:aggregation.total_minor,finalized:false,amount_paid:0});
     }catch{return reply(409,{error:"period not sealable; reconcile reservations"});}
    }
    const aggregation=buildSandboxPreview({...p,events:this.ledger.completedEvents(p)});
    if(!aggregation.count)return reply(200,{count:0,total_minor:0,livemode:false});
    try{
     const result=await previewSandboxStripe({livemode:false,apiKey:env.AEGI_STRIPE_TEST_KEY,customerId:env.AEGI_STRIPE_TEST_CUSTOMER_ID,aggregation});
     return reply(200,result);
    }catch(error){
     if(error instanceof StripeSandboxDiagnostic)return reply(503,{error:error.code,...(Number.isInteger(error.httpStatus)?{stripe_http_status:error.httpStatus}:{})});
     return reply(503,{error:"stripe_preview_internal_error"});
    }
   }
   if(["/sandbox/stripe/validate-json","/sandbox/stripe/verify-transfer"].includes(url.pathname)){
    if(request.method!=="POST")return reply(405,{error:"POST required"});
    const auth=request.headers.get("authorization")??"";
    if(!/^Bearer [A-Za-z0-9_-]{32,256}$/.test(auth)||!equal(await digest(auth.slice(7)),env.AEGI_STRIPE_CLIENT_TOKEN_DIGEST))return reply(401,{error:"authorization required"});
    if(!isolated&&!env.AEGI_ENROLLMENT_VERIFIER)return reply(503,{error:"financial verifier unavailable"});
    const subject=await digest(auth.slice(7)),period=new Date().toISOString().slice(0,7);
    const ok=await financialGate({subject,customer:env.AEGI_STRIPE_TEST_CUSTOMER_ID,period,cap:1000,verify:async evidence=>{
     if(isolated){
      if(env.AEGI_ENABLE_MAINNET_SETTLEMENT!=="0"||env.AEGI_ENABLE_MPP_MAINNET!=="0")throw Error("sandbox isolation required");
      const record=await env.AEGI_STRIPE_SANDBOX_JOURNAL.getByName("sandbox-consent-v1").readConsentRecord(evidence);
      if(!record||record.subject!==subject||record.customer!==consentTestCustomer||record.period!==period||record.cap!==1000||record.revoked!==false||record.contractAccepted!==true||record.spendingAuthority!==true||record.expiresAt<=Date.now())throw Error("consent unavailable");
      if(!await verifyStripeSetup({apiKey:env.AEGI_STRIPE_TEST_KEY,customer:record.customer,setupIntent:record.setupIntent,paymentMethod:record.paymentMethod}))throw Error("Stripe authorization not verified");
      return {...record,account:"acct_1UloKQCnCaV0JdY4",livemode:false,paymentMethodAuthorized:true};
     }
     const response=await env.AEGI_ENROLLMENT_VERIFIER.fetch("https://internal/verify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(evidence)});
     if(!response.ok)throw Error("verification unavailable");
     return response.json();
    }});
    if(!ok)return reply(403,{error:"financial authorization not verified"});
   }
   const cfg={livemode:false,customerRef:env.AEGI_STRIPE_CUSTOMER_REF,tokenDigest:env.AEGI_STRIPE_CLIENT_TOKEN_DIGEST,ledger:this.ledger,validateJson};
   const handler=createSandboxHttpHandler({livemode:false,executeJson:createSandboxJsonBridge(cfg),executeTransfer:createSandboxJsonBridge({...cfg,route:"/verify-transfer",verifyTransfer:verdict})});
   return await handler(request);
  }catch{return reply(503,{error:"sandbox temporarily unavailable"});}
 }
}
export default {async fetch(request,env){
 if(!enabled(env)||!env.AEGI_STRIPE_SANDBOX_JOURNAL)return reply(503,{error:"sandbox disabled"});
 const path=new URL(request.url).pathname;
 const journal=env.AEGI_STRIPE_SANDBOX_JOURNAL;
 const primary=journal.getByName("isolated-stripe-pilot-v1");
 if(["/sandbox/stripe/consent/import","/sandbox/stripe/consent/revoke"].includes(path)){
  if(request.method!=="POST")return reply(405,{error:"POST required"});
  if(env.AEGI_ENABLE_MAINNET_SETTLEMENT!=="0"||env.AEGI_ENABLE_MPP_MAINNET!=="0")return reply(503,{error:"sandbox isolation required"});
  const auth=request.headers.get("authorization")??"";
  const consentAuthFormat=/^Bearer [A-Za-z0-9_-]{32,256}$/.test(auth);
  const consentDigestFormat=hex.test(env.AEGI_CONSENT_ADMIN_DIGEST??"");
  const consentDistinct=!equal(env.AEGI_CONSENT_ADMIN_DIGEST,env.AEGI_STRIPE_CLIENT_TOKEN_DIGEST);
  const consentMatch=consentAuthFormat&&equal(await digest(auth.slice(7)),env.AEGI_CONSENT_ADMIN_DIGEST);
  if(!consentAuthFormat||!consentDigestFormat||!consentDistinct||!consentMatch){
   console.log(JSON.stringify({event:"stripe_sandbox_consent_auth_denied",header_format:consentAuthFormat,admin_digest_format:consentDigestFormat,client_digest_format:hex.test(env.AEGI_STRIPE_CLIENT_TOKEN_DIGEST??""),distinct:consentDistinct,admin_match:consentMatch}));
   return reply(403,{error:"operator authorization required"});
  }
  if(!env.AEGI_ENROLLMENT_VERIFIER)return reply(503,{error:"financial verifier unavailable"});
  try{
   const raw=await request.text();if(raw.length>4096)return reply(400,{error:"invalid request"});
   const e=JSON.parse(raw);
   if(e.subject!==env.AEGI_STRIPE_CLIENT_TOKEN_DIGEST||e.period!==new Date().toISOString().slice(0,7))return reply(400,{error:"sandbox subject or period mismatch"});
   if(path.endsWith("/import")&&(e.customer!==consentTestCustomer||e.cap!==1000))return reply(400,{error:"sandbox customer or cap mismatch"});
   const response=await env.AEGI_ENROLLMENT_VERIFIER.fetch("https://internal/"+path.split("/").pop(),{method:"POST",headers:{"Content-Type":"application/json","Authorization":auth},body:raw});
   console.log(JSON.stringify({event:"stripe_sandbox_consent",operation:path.split("/").pop(),status:response.status}));
   return response;
  }catch{return reply(503,{error:"consent forwarding unavailable"});}
 }
 if(["/sandbox/stripe/consent/ledger","/sandbox/stripe/consent/draft","/sandbox/stripe/consent/finalize","/sandbox/stripe/consent/reconcile"].includes(path)){
  if(env.AEGI_ENABLE_MAINNET_SETTLEMENT!=="0"||env.AEGI_ENABLE_MPP_MAINNET!=="0")return reply(503,{error:"sandbox isolation required"});
  return journal.getByName(consentTestJournal).fetch(request);
 }
 if(path==="/sandbox/stripe/consent/validate-json"){
  if(env.AEGI_ENABLE_MAINNET_SETTLEMENT!=="0"||env.AEGI_ENABLE_MPP_MAINNET!=="0")return reply(503,{error:"sandbox isolation required"});
  const url=new URL(request.url);url.pathname="/sandbox/stripe/validate-json";
  return journal.getByName(consentTestJournal).fetch(new Request(url,request));
 }
 if(path==="/sandbox/stripe/qualification/webhook")return reply(404,{error:"not found"});
 if(path==="/sandbox/stripe/qualification"){
  if(!qualificationEnabled(env))return reply(503,{error:"qualification disabled"});
  return journal.getByName("isolated-stripe-qualification-fixture-v1").fetch(request);
 }
 if(path==="/sandbox/stripe/webhook"&&request.method==="POST"&&qualificationEnabled(env)){
  const copy=request.clone();
  const response=await primary.fetch(request);
  if(response.status===200&&(await response.clone().json()).status==="ignored"){
   const internal=new URL(request.url);internal.pathname="/sandbox/stripe/qualification/webhook";internal.search="";
   return journal.getByName("isolated-stripe-qualification-fixture-v1").fetch(new Request(internal,copy));
  }
  // Release the unused tee branch; do not block response delivery.
  if(copy.body)copy.body.cancel().catch(()=>{});
  return response;
 }
 return primary.fetch(request);
},async scheduled(controller,env){
 if(!billingEnabled(env)||env.AEGI_STRIPE_MONTHLY_DRAFT!=="1"||!env.AEGI_STRIPE_SANDBOX_JOURNAL)return;
 await env.AEGI_STRIPE_SANDBOX_JOURNAL.getByName("isolated-stripe-pilot-v1").runMonthlyDraft(controller.scheduledTime);
}};
