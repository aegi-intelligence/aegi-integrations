import {acquireSetup,readCompletedSetup} from "./checkout-acquisition.mjs";
import {collectAuthorizedBatch} from "./automatic-collection.mjs";
import {LiveConsentRegistry} from "./live-consent-registry.mjs";
import {verifyEnrollment,liveEvidenceAdapters} from "./enrollment-verifier.mjs";
import {authorizeEnrollment} from "./enrollment-gate.mjs";
import {DurableObject} from "cloudflare:workers";
import {validateJson} from "../x402-worker.mjs";
import {PilotLedger,hex,customerId,digest,equal} from "./pilot-ledger.mjs";
import {stripeClient,assertCustomer,makeDraft,qualifyLiveReadOnly,reconcileInvoiceReadOnly} from "./pilot-invoice.mjs";
const reply=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const route=/^\/v1\/customers\/(cus_[A-Za-z0-9]{1,128})\/(\d{4}-(?:0[1-9]|1[0-2]))\/(validate-json|enroll|stop|usage|draft|reconcile|collect)$/;
const configChecks=e=>{
 let bindingsValid=false;
 try{const b=JSON.parse(e.AEGI_LIVE_CLIENT_BINDINGS??"null");bindingsValid=!!b&&typeof b==="object"&&!Array.isArray(b)&&Object.keys(b).length<=20&&Object.entries(b).every(([k,v])=>/^cus_[A-Za-z0-9]{1,128}:\d{4}-(?:0[1-9]|1[0-2])$/.test(k)&&typeof v==="string"&&hex.test(v)&&!equal(v,e.AEGI_LIVE_ADMIN_DIGEST));}catch{}
 return {admin_digest_valid:typeof e.AEGI_LIVE_ADMIN_DIGEST==="string"&&hex.test(e.AEGI_LIVE_ADMIN_DIGEST),stripe_key_format_valid:typeof e.AEGI_LIVE_STRIPE_KEY==="string"&&/^rk_live_[A-Za-z0-9_]{8,256}$/.test(e.AEGI_LIVE_STRIPE_KEY),account_configured:e.AEGI_LIVE_ACCOUNT_ID==="acct_1Ulr2KCedOwulQvi",client_registry_valid:bindingsValid,journal_bound:!!e.AEGI_LIVE_JOURNAL};
};
const configured=e=>hex.test(e.AEGI_LIVE_ADMIN_DIGEST??"")&&/^rk_live_[A-Za-z0-9_]{8,256}$/.test(e.AEGI_LIVE_STRIPE_KEY??"")&&e.AEGI_LIVE_ACCOUNT_ID==="acct_1Ulr2KCedOwulQvi";
const enabled=e=>e.AEGI_LIVE_ENABLED==="1"&&configured(e);
function binding(e,customer,period){try{const bindings=JSON.parse(e.AEGI_LIVE_CLIENT_BINDINGS??"{}");if(!bindings||typeof bindings!=="object"||Array.isArray(bindings)||Object.keys(bindings).length>20)return null;const v=bindings[customer+":"+period];return hex.test(v??"")&&!equal(v,e.AEGI_LIVE_ADMIN_DIGEST)?v:null;}catch{return null;}}
const tokenOf=r=>/^Bearer [A-Za-z0-9_-]{32,256}$/.test(r.headers.get("authorization")??"")?r.headers.get("authorization").slice(7):"";
async function body(r){
 const declared=r.headers.get("content-length");if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>4096))throw Error("body too large");
 if(!r.body)return "";
 const reader=r.body.getReader(),chunks=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>4096){await reader.cancel();throw Error("body too large");}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let n=0;for(const c of chunks){bytes.set(c,n);n+=c.length;}
 return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
}
const publicContract={version:"aegi-b2b-v2-proposal",currency:"usd",unit_minor:1,billable:"completed PASS or FAIL validation",replay_billed_minor:0,invalid_input_billed_minor:0,period:"UTC calendar month",usage_cap:{minimum:100,maximum:10000,selected_by:"customer_subject_to_approval"},renewal:"explicit consent required",collection:"not enabled",enrollment:"administrator approval currently required",status:"proposal_not_binding",payment_prerequisites:{contract_acceptance:"verified",agent_spending_authority:"verified",payment_method_authorization:"verified",budget_limit:"enforced",all_required:true},automatic_registration:false,payment_authorized:false};
const terms={service:"AEGI JSON integrity validation",currency:"usd",unit_minor:1,billing:"B2B contracted usage, manual invoice review",automatic_collection:false,automatic_renewal:false,invitation_required:false,onboarding_method:"contact_for_contract_approval",automatic_registration:false,onboarding:"aegi.intelligence@proton.me"};
export class AegiLivePilotJournal extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.registry=new LiveConsentRegistry(ctx.storage.sql);this.ledger=new PilotLedger(ctx.storage.sql,fn=>ctx.storage.transactionSync(fn));}
 async scheduleClose(period){
  const [year,month]=period.split("-").map(Number);
  const close=Date.UTC(year,month,1,0,1);
  if(close>Date.now())await this.ctx.storage.setAlarm(close);
 }
 async alarm(){
  const c=this.ledger.contract;
  if(!c||!enabled(this.env)||c.period>=new Date().toISOString().slice(0,7)||this.ledger.count()<50)return;
  await this.ledger.seal();
  const e=this.env;
  const response=await e.AEGI_LIVE_JOURNAL.getByName("live-consent:"+c.token_digest+":"+c.period).fetch(new Request("https://internal/internal/consent/alarm-evidence",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({subject:c.token_digest,period:c.period,customer:c.customer,agreement_digest:c.agreement_digest})}));
  if(!response.ok){await this.ctx.storage.put("monthly_close_status",{period:c.period,status:"authorization_unavailable"});return;}
  const evidence=await response.json();
  if(evidence.customer!==c.customer||evidence.contractProofDigest!==c.agreement_digest||evidence.cap!==c.cap||evidence.expiresAt<=Date.now())return;
  this.ledger.sql.exec("CREATE TABLE IF NOT EXISTS billing_mode (singleton INTEGER PRIMARY KEY CHECK(singleton=1), mode TEXT NOT NULL)");
  this.ledger.atomic(()=>{if(this.ledger.batch?.invoice_id||this.ledger.batch?.item_id)throw Error("legacy invoice exists");this.ledger.sql.exec("INSERT INTO billing_mode VALUES(1,'automatic') ON CONFLICT(singleton) DO NOTHING");if(this.ledger.sql.exec("SELECT mode FROM billing_mode WHERE singleton=1").toArray()[0].mode!=="automatic")throw Error("legacy billing reserved");});
  const result=await collectAuthorizedBatch({ledger:this.ledger,evidence,apiKey:e.AEGI_LIVE_STRIPE_KEY,enabled:true});
  await this.ctx.storage.put("monthly_close_status",{period:c.period,...result});
 }
 async fetch(r){
  const e=this.env,path=new URL(r.url).pathname,m=path.match(route);
  if(path==="/internal/consent/checkout-complete"){
   if(r.method!=="POST"||!enabled(e)||e.AEGI_CHECKOUT_TERMS_READY!=="1")return reply(503,{error:"checkout unavailable"});
   try{
    const token=tokenOf(r),input=JSON.parse(await body(r)),subject=await digest(token),cap=input.cap,period=new Date().toISOString().slice(0,7);
    if(!token||equal(subject,e.AEGI_LIVE_ADMIN_DIGEST)||!Number.isInteger(cap)||cap<100||cap>10000||input.terms_version!==publicContract.version)return reply(403,{error:"invalid proposal"});
    const proposal={terms_version:publicContract.version,period,cap,currency:"usd",unit_minor:1,maximum_usage_subtotal_minor:cap,taxes_may_apply:true};
    const proposalDigest=await digest(JSON.stringify(proposal));
    const proof=await readCompletedSetup({apiKey:e.AEGI_LIVE_STRIPE_KEY,sessionId:input.session,subject,proposalDigest,period,cap});
    if(!proof.termsAccepted||!proof.paymentMethodAuthorized)return reply(403,{error:"explicit consent required"});
    const proofDigest=await digest(JSON.stringify(["checkout-consent-v1",input.session,proposalDigest,proof.customer,proof.setupIntent,proof.paymentMethod]));
    const key="checkout-consent:"+subject+":"+period;
    const existing=await this.ctx.storage.get(key);
    if(existing&&existing.proofDigest!==proofDigest)return reply(409,{error:"existing consent differs"});
    const recordedAt=existing?.recordedAt??Date.now();
    const [year,month]=period.split("-").map(Number);
    const expiresAt=Math.min(recordedAt+31*86400000,Date.UTC(year,month,1)+7*86400000);
    // The payer explicitly accepts the displayed bounded mandate in Stripe Checkout.
    // This is a payer-funded service credential, not proof of corporate identity.
    this.registry.import({subject,period,customer:proof.customer,termsVersion:publicContract.version,cap,budgetMinor:cap,currency:"usd",expiresAt,contractAccepted:true,spendingAuthority:true,contractProofDigest:proofDigest,mandateProofDigest:proofDigest,setupIntent:proof.setupIntent,paymentMethod:proof.paymentMethod});
    await this.ctx.storage.put(key,{...proof,proofDigest,recordedAt});
    return reply(200,{consent_recorded:true,payment_method_authorized:true,spending_authority_verified:true,customer:proof.customer,proposal});
   }catch{return reply(409,{error:"consent not confirmed"});}
  }
  if(path==="/internal/consent/alarm-evidence"){
   if(r.method!=="POST"||!configured(e))return reply(503,{error:"consent unavailable"});
   try{const input=JSON.parse(await body(r));const record=this.registry.read(input.subject,input.period);
   if(!record||record.customer!==input.customer||record.contractProofDigest!==input.agreement_digest)return reply(403,{error:"consent unavailable"});
   return reply(200,record);}catch{return reply(403,{error:"consent unavailable"});}
  }
  if(["/internal/consent/import","/internal/consent/revoke","/internal/consent/verify","/internal/consent/collection-evidence"].includes(path)){
   if(r.method!=="POST"||!configured(e))return reply(503,{error:"consent unavailable"});
   try{
    const input=JSON.parse(await body(r)),subject=input.subject,period=input.period??input.proposal?.period;
    if(!hex.test(subject??"")||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period??""))return reply(400,{error:"invalid consent scope"});
    if(path.endsWith("/verify")){
     const token=tokenOf(r);if(!token||!equal(await digest(token),subject))return reply(403,{error:"subject mismatch"});
     const record=this.registry.read(subject,period);
     if(!record)return reply(403,{error:"consent unavailable"});
     const registry={contract:async()=>record,mandate:async()=>record,payment:async()=>record};
     const evidence=await verifyEnrollment({subject,proposal:input.proposal,adapters:liveEvidenceAdapters({registry,apiKey:e.AEGI_LIVE_STRIPE_KEY})});
     return evidence?reply(200,{...evidence,customer:record.customer,agreement_digest:record.contractProofDigest}):reply(403,{error:"authorization not verified"});
    }
    const token=tokenOf(r);if(!token||!equal(await digest(token),e.AEGI_LIVE_ADMIN_DIGEST))return reply(403,{error:"administrator required"});
    if(path.endsWith("/collection-evidence")){const record=this.registry.read(subject,period);return record?reply(200,record):reply(403,{error:"consent unavailable"});}
    if(path.endsWith("/import"))return reply(201,{registered:this.registry.import(input)});
    this.registry.revoke(subject,period);return reply(200,{revoked:true});
   }catch{return reply(409,{error:"consent operation not confirmed"});}
  }
  if(path==="/internal/enroll-verified"){
   if(r.method!=="POST"||!enabled(e)||e.AEGI_AUTONOMOUS_ENROLLMENT!=="1")return reply(503,{error:"enrollment unavailable"});
   try{
    const token=tokenOf(r),input=JSON.parse(await body(r)),p=input.proposal,subject=await digest(token);
    if(!token||equal(subject,e.AEGI_LIVE_ADMIN_DIGEST)||!customerId.test(input.customer??"")||!p||p.period!==new Date().toISOString().slice(0,7))return reply(403,{error:"invalid enrollment"});
    const v=await e.AEGI_LIVE_JOURNAL.getByName("live-consent:"+subject+":"+p.period).fetch(new Request("https://internal/internal/consent/verify",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({subject,proposal:p})}));
    if(!v.ok)return reply(403,{error:"consent unavailable"});const evidence=await v.json();
    if(evidence.customer!==input.customer||!hex.test(evidence.agreement_digest??"")||!await authorizeEnrollment({proposal:p,subject,verify:async()=>evidence}))return reply(403,{error:"authorization not verified"});
    const result=this.ledger.enroll({customer:input.customer,period:p.period,token_digest:subject,agreement_digest:evidence.agreement_digest,cap:p.cap});
    if(result.enabled)await this.scheduleClose(p.period);
    return reply(200,{...result,status:"enrolled",execution_authorized:result.enabled,payment_authorized:false,customer_created:false});
   }catch{return reply(409,{error:"enrollment not confirmed"});}
  }
  if(!m||r.method!=="POST"||!(m[3]==="reconcile"?configured(e):enabled(e)))return reply(503,{error:"pilot unavailable"});
  const [,customer,period,op]=m,token=tokenOf(r);
  if(!token)return reply(401,{error:"not authorized"});
  try{
   if(op==="validate-json"){
    if(["payment-signature","x-payment","payment","payment-response","payment-required","x-payment-response","payment-authorization"].some(h=>r.headers.has(h)))return reply(400,{error:"exclusive Stripe contract required"});
    const contract=this.ledger.contract;
    const subject=await digest(token);
    if(!equal(subject,contract?.token_digest)||contract?.customer!==customer||contract?.period!==period)return reply(401,{error:"not authorized"});
    if(!equal(binding(e,customer,period),subject)){
     if(e.AEGI_AUTONOMOUS_ENROLLMENT!=="1")return reply(403,{error:"enrollment unavailable"});
     const proposal={terms_version:publicContract.version,period,cap:contract.cap,currency:"usd",unit_minor:1,maximum_usage_subtotal_minor:contract.cap};
     const v=await e.AEGI_LIVE_JOURNAL.getByName("live-consent:"+subject+":"+period).fetch(new Request("https://internal/internal/consent/verify",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({subject,proposal})}));
     if(!v.ok)return reply(403,{error:"consent unavailable"});const evidence=await v.json();
     if(evidence.customer!==customer||evidence.agreement_digest!==contract.agreement_digest||!await authorizeEnrollment({proposal,subject,verify:async()=>evidence}))return reply(403,{error:"authorization not verified"});
    }
    const raw=await body(r);
    const out=await this.ledger.consume({token,key:r.headers.get("idempotency-key"),raw,validate:validateJson});
    return reply(out.status,out.body);
   }
   if(!equal(await digest(token),e.AEGI_LIVE_ADMIN_DIGEST))return reply(401,{error:"administrator required"});
   if(op==="enroll"){
    const input=JSON.parse(await body(r));
    if(!input||typeof input!=="object"||Object.keys(input).some(k=>!["token_digest","agreement_digest","cap"].includes(k))||!equal(binding(e,customer,period),input.token_digest))return reply(400,{error:"invalid contract"});
    const call=stripeClient({key:e.AEGI_LIVE_STRIPE_KEY,expectedAccount:e.AEGI_LIVE_ACCOUNT_ID});
    await assertCustomer(call,e.AEGI_LIVE_ACCOUNT_ID,customer);
    return reply(200,this.ledger.enroll({customer,period,token_digest:input.token_digest,agreement_digest:input.agreement_digest,cap:input.cap}));
   }
   const c=this.ledger.contract;
   if(!c||c.customer!==customer||c.period!==period)return reply(404,{error:"contract not found"});
   if(op==="stop"){this.ledger.stop();return reply(200,{enabled:false});}
   if(op==="usage")return reply(200,{customer,period,count:this.ledger.count(),cap:c.cap,unit_minor:1,currency:"usd",enabled:c.enabled===1,invoice_id:this.ledger.batch?.invoice_id??null});
   if(op==="reconcile"){
    if(!this.ledger.batch?.invoice_id||!this.ledger.batch?.item_id)return reply(404,{error:"sealed invoice not found"});
    const call=stripeClient({key:e.AEGI_LIVE_STRIPE_KEY,expectedAccount:e.AEGI_LIVE_ACCOUNT_ID});
    return reply(200,await reconcileInvoiceReadOnly({ledger:this.ledger,call,expectedAccount:e.AEGI_LIVE_ACCOUNT_ID}));
   }
   if(op==="collect"){
    const v=await e.AEGI_LIVE_JOURNAL.getByName("live-consent:"+c.token_digest+":"+period).fetch(new Request("https://internal/internal/consent/collection-evidence",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({subject:c.token_digest,period})}));
    if(!v.ok)return reply(403,{error:"verified consent required"});
    const evidence=await v.json();
    if(evidence.customer!==customer||evidence.contractProofDigest!==c.agreement_digest||evidence.cap!==c.cap||evidence.expiresAt<=Date.now())return reply(403,{error:"consent mismatch"});
    if(this.ledger.count()<50)return reply(409,{error:"below minimum invoice"});
    if(this.ledger.batch?.invoice_id||this.ledger.batch?.item_id)return reply(409,{error:"legacy invoice exists"});
    await this.ledger.seal();
    this.ledger.sql.exec("CREATE TABLE IF NOT EXISTS billing_mode (singleton INTEGER PRIMARY KEY CHECK(singleton=1), mode TEXT NOT NULL)");
    this.ledger.atomic(()=>{if(this.ledger.batch?.invoice_id||this.ledger.batch?.item_id)throw Error("legacy invoice exists");this.ledger.sql.exec("INSERT INTO billing_mode VALUES(1,\'automatic\') ON CONFLICT(singleton) DO NOTHING");if(this.ledger.sql.exec("SELECT mode FROM billing_mode WHERE singleton=1").toArray()[0].mode!=="automatic")throw Error("legacy billing reserved");});
    return reply(200,await collectAuthorizedBatch({ledger:this.ledger,evidence,apiKey:e.AEGI_LIVE_STRIPE_KEY,enabled:true}));
   }
   if(op==="draft"){
    this.ledger.sql.exec("CREATE TABLE IF NOT EXISTS automatic_collection (batch TEXT PRIMARY KEY, started INTEGER NOT NULL, invoice TEXT, item TEXT)");
    if(this.ledger.sql.exec("SELECT batch FROM automatic_collection LIMIT 1").toArray().length)return reply(409,{error:"automatic collection already initiated"});
    if(e.AEGI_LIVE_DRAFT_ENABLED!=="1")return reply(503,{error:"draft issuance disabled"});
    if(this.ledger.count()<50)return reply(409,{error:"below minimum pilot invoice"});
    const call=stripeClient({key:e.AEGI_LIVE_STRIPE_KEY,expectedAccount:e.AEGI_LIVE_ACCOUNT_ID});
    this.ledger.sql.exec("CREATE TABLE IF NOT EXISTS billing_mode (singleton INTEGER PRIMARY KEY CHECK(singleton=1), mode TEXT NOT NULL)");
    this.ledger.atomic(()=>{this.ledger.sql.exec("INSERT INTO billing_mode VALUES(1,\'manual\') ON CONFLICT(singleton) DO NOTHING");if(this.ledger.sql.exec("SELECT mode FROM billing_mode WHERE singleton=1").toArray()[0].mode!=="manual")throw Error("automatic billing reserved");});
    return reply(200,await makeDraft({ledger:this.ledger,call,expectedAccount:e.AEGI_LIVE_ACCOUNT_ID}));
   }
   return reply(404,{error:"not found"});
  }catch{return reply(409,{error:"operation not confirmed; inspect contract and original batch before retry"});}
 }
}
export default {async fetch(r,e){
 const path=new URL(r.url).pathname;
 if(r.method==="POST"&&["/operator/consent/import","/operator/consent/revoke"].includes(path)){
  const token=tokenOf(r);if(!configured(e)||!e.AEGI_LIVE_JOURNAL||!token||!equal(await digest(token),e.AEGI_LIVE_ADMIN_DIGEST))return reply(403,{error:"administrator required"});
  try{const raw=await body(r),input=JSON.parse(raw);if(!hex.test(input.subject??"")||!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.period??""))return reply(400,{error:"invalid consent scope"});
  return e.AEGI_LIVE_JOURNAL.getByName("live-consent:"+input.subject+":"+input.period).fetch(new Request("https://internal/internal/consent/"+path.split("/").pop(),{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:raw}));}catch{return reply(400,{error:"invalid consent request"});}
 }
 if(r.method==="GET"&&path==="/v1/contract-terms")return reply(200,publicContract);
 if(r.method==="POST"&&path==="/v1/enrollment/authorize"){
  // No buyer-supplied evidence is trusted. The private verifier binding is not provisioned by this release.
  if(e.AEGI_AUTONOMOUS_ENROLLMENT!=="1"||!e.AEGI_LIVE_JOURNAL||!configured(e))return reply(503,{error:"verified enrollment unavailable",payment_authorized:false});
  const token=tokenOf(r);if(!token)return reply(401,{error:"not authorized"});
  try{
   const input=JSON.parse(await body(r));
   if(!input||Object.keys(input).some(k=>!["proposal"].includes(k))||input.proposal?.terms_version!==publicContract.version)return reply(400,{error:"invalid proposal"});
   const subject=await digest(token);
   let verified;
   const ok=await authorizeEnrollment({proposal:input.proposal,subject,verify:async({proposal,subject})=>{
    const response=await e.AEGI_LIVE_JOURNAL.getByName("live-consent:"+subject+":"+proposal.period).fetch(new Request("https://internal/internal/consent/verify",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({proposal,subject})}));
    if(!response.ok)throw Error("verification unavailable");verified=await response.json();return verified;
   }});
   if(!ok||!customerId.test(verified?.customer??"")||!hex.test(verified?.agreement_digest??"")||equal(subject,e.AEGI_LIVE_ADMIN_DIGEST))return reply(403,{error:"authorization not verified"});
   if(!enabled(e))return reply(503,{error:"usage unavailable"});
   return e.AEGI_LIVE_JOURNAL.getByName("live-b2b-v1:"+verified.customer+":"+input.proposal.period).fetch(new Request("https://internal/internal/enroll-verified",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({proposal:input.proposal,customer:verified.customer})}));
  }catch{return reply(403,{error:"authorization not verified",payment_authorized:false});}
 }
 if(r.method==="POST"&&["/v1/enrollment/setup","/v1/enrollment/setup-status"].includes(path)){
  if(!enabled(e)||!e.AEGI_LIVE_JOURNAL)return reply(503,{error:"enrollment unavailable"});
  const token=tokenOf(r);if(!token)return reply(401,{error:"not authorized"});
  try{
   const subject=await digest(token),input=JSON.parse(await body(r)),cap=input.cap,period=new Date().toISOString().slice(0,7);
   if(equal(subject,e.AEGI_LIVE_ADMIN_DIGEST)||!Number.isInteger(cap)||cap<100||cap>10000||input.terms_version!==publicContract.version)return reply(400,{error:"invalid proposal"});
   const proposal={terms_version:publicContract.version,period,cap,currency:"usd",unit_minor:1,maximum_usage_subtotal_minor:cap,taxes_may_apply:true};
   const proposalDigest=await digest(JSON.stringify(proposal));
   if(path.endsWith("/setup-status")){
    const result=await e.AEGI_LIVE_JOURNAL.getByName("live-consent:"+subject+":"+period).fetch(new Request("https://internal/internal/consent/checkout-complete",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify(input)}));
    if(!result.ok)return result;
    const proof=await result.json();
    if(!proof.spending_authority_verified||!customerId.test(proof.customer??""))return reply(403,{error:"consent unavailable"});
    return e.AEGI_LIVE_JOURNAL.getByName("live-b2b-v1:"+proof.customer+":"+period).fetch(new Request("https://internal/internal/enroll-verified",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({proposal:proof.proposal,customer:proof.customer})}));
   }
   if(e.AEGI_CHECKOUT_TERMS_READY!=="1")return reply(503,{error:"Stripe terms configuration not verified"});
   return reply(200,await acquireSetup({apiKey:e.AEGI_LIVE_STRIPE_KEY,subject,proposalDigest,period,cap,successUrl:"https://aegi-stripe-live.malglaivecyril.workers.dev/enrollment/complete",cancelUrl:"https://aegi-stripe-live.malglaivecyril.workers.dev/enrollment/cancel"}));
  }catch{return reply(409,{error:"payment setup not confirmed"});}
 }
 if(r.method==="GET"&&["/enrollment/complete","/enrollment/cancel"].includes(path))return reply(200,{status:path.endsWith("/complete")?"return_received_verify_setup_status":"cancelled",payment_authorized:false});
 if(r.method==="POST"&&path==="/v1/enrollment/prepare"){
  try{
   const input=JSON.parse(await body(r));
   if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!["terms_version","cap"].includes(k))||input.terms_version!==publicContract.version||!Number.isInteger(input.cap)||input.cap<100||input.cap>10000)return reply(400,{error:"invalid enrollment proposal"});
   const proposal={terms_version:publicContract.version,period:new Date().toISOString().slice(0,7),cap:input.cap,currency:"usd",unit_minor:1,maximum_usage_subtotal_minor:input.cap,taxes_may_apply:true};
   return reply(200,{proposal,proposal_digest:await digest(JSON.stringify(proposal)),status:"prepared_not_enrolled",required_before_payment:publicContract.payment_prerequisites,customer_created:false,payment_authorized:false,execution_authorized:false});
  }catch{return reply(400,{error:"invalid enrollment proposal"});}
 }
 if(r.method==="GET"&&(path==="/"||path==="/health"))return reply(200,{...terms,status:enabled(e)?"open_onboarding_request":"onboarding_pending",usage_enabled:enabled(e),draft_enabled:enabled(e)&&e.AEGI_LIVE_DRAFT_ENABLED==="1",collection_enabled:false,configuration_checks:configChecks(e)});
 if(path==="/operator/qualify"&&r.method==="POST"){
  const t=tokenOf(r),c=configChecks(e);
  if(!t||!c.admin_digest_valid||!equal(await digest(t),e.AEGI_LIVE_ADMIN_DIGEST))return reply(401,{error:"administrator required"});
  if(!c.stripe_key_format_valid||!c.account_configured)return reply(503,{error:"Stripe configuration invalid",account_verified:false,price_verified:false});
  const checks=await qualifyLiveReadOnly({key:e.AEGI_LIVE_STRIPE_KEY,expectedAccount:e.AEGI_LIVE_ACCOUNT_ID,diagnostics:true});
  return reply(checks.account_verified&&checks.price_verified?200:503,{...checks,read_only:true,collection_enabled:false});
 }
 const m=path.match(route);if(!m||r.method!=="POST")return reply(404,{error:"not found"});
 if(!(m[3]==="reconcile"?configured(e):enabled(e))||!e.AEGI_LIVE_JOURNAL)return reply(503,{error:"pilot unavailable"});
 // Reject unauthenticated traffic at the edge before allocating a journal.
 const token=tokenOf(r);if(!token)return reply(401,{error:"not authorized"});
 const tokenDigest=await digest(token);
 if(m[3]==="validate-json"){if(equal(tokenDigest,e.AEGI_LIVE_ADMIN_DIGEST)||(!equal(tokenDigest,binding(e,m[1],m[2]))&&e.AEGI_AUTONOMOUS_ENROLLMENT!=="1"))return reply(401,{error:"not authorized"});}
 else if(!equal(tokenDigest,e.AEGI_LIVE_ADMIN_DIGEST))return reply(401,{error:"administrator required"});
 return e.AEGI_LIVE_JOURNAL.getByName("live-b2b-v1:"+m[1]+":"+m[2]).fetch(r);
}};
