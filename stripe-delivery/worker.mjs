// Isolated Stripe delivery candidate. No payment creation or collection.
const headers={"Cache-Control":"no-store, private","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow"};
const json=(status,data)=>Response.json(data,{status,headers});
const diagnostic=(stage,status)=>Object.assign(new Error("delivery dependency failure"),{stage,status});
const failure=(err,e,route)=>{const stage=["stripe_session","stripe_items","artifact_read","artifact_head","order_record"].includes(err?.stage)?err.stage:"unexpected";const status=Number.isInteger(err?.status)&&err.status>=400&&err.status<=599?err.status:null;console.warn(JSON.stringify({event:"delivery_dependency_failure",route,stage,status,mode:e.DELIVERY_MODE}));return e.DELIVERY_MODE==="test"?{diagnostic:stage,...(status?{upstream_status:status}:{})}:{};};
const enc=new TextEncoder();
const sessionPattern=/^cs_(test|live)_[A-Za-z0-9]{16,256}$/;
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join("");
const hash=async v=>hex(await crypto.subtle.digest("SHA-256",enc.encode(v)));
// Separate per-mode credentials. Recovery is an opt-in operator-assisted path,
// not a public email lookup or a mechanism that can create a payment.
const recoveryTTL=24*60*60*1000;
const keyPattern=/^[0-9a-f]{64}$/;
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const recoveryConfig=e=>e.RECOVERY_ENABLED==="1"&&keyPattern.test(e.RECOVERY_OPERATOR_KEY??"")&&keyPattern.test(e.RECOVERY_TOKEN_KEY??"")&&e.RECOVERY_OPERATOR_KEY!==e.RECOVERY_TOKEN_KEY;
const keyBytes=k=>Uint8Array.from(k.match(/../g),v=>parseInt(v,16));
const base64url=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
const unbase64url=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")),c=>c.charCodeAt(0));
const recoveryAAD=e=>enc.encode("AEGI-WORKFLOW-RECOVERY-V1:"+e.DELIVERY_MODE);
async function recoveryKey(e,usage){return crypto.subtle.importKey("raw",keyBytes(e.RECOVERY_TOKEN_KEY),{name:"AES-GCM"},false,[usage]);}
async function operatorAuthorized(req,e){
 const value=req.headers.get("Authorization")??"";
 if(!/^Bearer [0-9a-f]{64}$/.test(value))return false;
 const a=await hash(value.slice(7)),b=await hash(e.RECOVERY_OPERATOR_KEY);
 let mismatch=0;for(let i=0;i<a.length;i++)mismatch|=a.charCodeAt(i)^b.charCodeAt(i);
 return mismatch===0;
}
async function recoveryToken(id,e,now){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:recoveryAAD(e)},await recoveryKey(e,"encrypt"),enc.encode(JSON.stringify({v:1,id,exp:now+recoveryTTL})));
 return "v1."+base64url(iv)+"."+base64url(new Uint8Array(encrypted));
}
async function recoverySession(token,e,now){
 if(typeof token!=="string"||!/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{20,1024}$/.test(token))return null;
 try{
  const [,iv,data]=token.split(".");
  const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:unbase64url(iv),additionalData:recoveryAAD(e)},await recoveryKey(e,"decrypt"),unbase64url(data));
  const p=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(clear));
  if(p?.v!==1||!Number.isSafeInteger(p.exp)||p.exp<=now||p.exp>now+recoveryTTL||typeof p.id!=="string"||!sessionPattern.test(p.id)||!p.id.startsWith("cs_"+e.DELIVERY_MODE+"_"))return null;
  return p.id;
 }catch{return null;}
}
const artifactKey=e=>e.DELIVERY_MODE==="test"?"workflow-guard-test-fixture.zip":"workflow-guard-v1.0.zip";
const downloadName=e=>e.DELIVERY_MODE==="test"?"AEGI-TEST-FIXTURE.zip":"AEGI-Workflow-Guard-v1.0.zip";
const validConfig=e=>["test","live"].includes(e.DELIVERY_MODE)&&e.DELIVERY_ENABLED==="1"&&typeof e.STRIPE_READ_KEY==="string"&&e.STRIPE_READ_KEY.startsWith("rk_"+e.DELIVERY_MODE+"_")&&/^plink_[A-Za-z0-9]+$/.test(e.STRIPE_LINK_ID??"")&&/^price_[A-Za-z0-9]+$/.test(e.STRIPE_PRICE_ID??"")&&/^whsec_[A-Za-z0-9]+$/.test(e.STRIPE_WEBHOOK_SECRET??"")&&e.ARTIFACTS&&e.ORDERS;
export function isPaidOrder(s,items,e){
 const p=s?.payment_intent,c=p?.latest_charge,l=items?.data?.[0];
 return Boolean(s?.object==="checkout.session"&&s.livemode===(e.DELIVERY_MODE==="live")&&s.mode==="payment"&&s.status==="complete"&&s.payment_status==="paid"&&s.payment_link===e.STRIPE_LINK_ID&&s.currency==="usd"&&s.amount_subtotal===4900&&Number.isSafeInteger(s.amount_total)&&s.amount_total>=4900&&items?.has_more===false&&items?.data?.length===1&&l?.quantity===1&&l?.price?.id===e.STRIPE_PRICE_ID&&l?.amount_subtotal===4900&&p?.status==="succeeded"&&p.currency==="usd"&&p.amount_received===s.amount_total&&c?.paid===true&&c.captured===true&&c.refunded===false&&c.amount_refunded===0&&c.disputed===false);
}
export async function verifySignature(raw,signature,secret,now=Date.now()){
 if(typeof signature!=="string"||signature.length>2048)return false;
 const parts=signature.split(",").map(x=>x.split("="));
 const ts=parts.filter(x=>x[0]==="t");
 if(ts.length!==1||!/^\d{1,12}$/.test(ts[0][1]??""))return false;
 if(Math.abs(Math.floor(now/1000)-Number(ts[0][1]))>300)return false;
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
 const data=enc.encode(ts[0][1]+"."+raw);
 for(const [,sig] of parts.filter(x=>x[0]==="v1"&&/^[0-9a-f]{64}$/.test(x[1]??""))){
  const bytes=Uint8Array.from(sig.match(/../g),v=>parseInt(v,16));
  if(await crypto.subtle.verify("HMAC",key,bytes,data))return true;
 }
 return false;
}
async function readBounded(req,limit=65536){
 const reader=req.body?.getReader();if(!reader)throw Error("body");
 let length=0;const chunks=[];try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>limit){await reader.cancel();throw Error("too large");}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(length);let off=0;for(const chunk of chunks){bytes.set(chunk,off);off+=chunk.length;}
 return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
}
// Owner-only notification, separate from payment and delivery. A conditional
// R2 reservation is written before sending: at most one send attempt per
// order, even under concurrent webhook retries. Ambiguous sends are not retried.
const bellChecks=e=>({flag_enabled:e.BELL_ENABLED_LIVE==="1",token_format_valid:typeof e.TELEGRAM_BOT_TOKEN==="string"&&/^[0-9]+:[A-Za-z0-9_-]+$/.test(e.TELEGRAM_BOT_TOKEN),chat_id_format_valid:typeof e.TELEGRAM_CHAT_ID==="string"&&/^[1-9][0-9]{0,20}$/.test(e.TELEGRAM_CHAT_ID)});
const bellConfig=e=>e.DELIVERY_MODE==="live"&&Object.values(bellChecks(e)).every(Boolean);
async function saleBell(order,e,callFetch){
 if(!bellConfig(e))return;
 let outcome="reservation_failed";
 try{
  const reserved=await e.ORDERS.put("bell/stripe/"+order.session_hash+".json",JSON.stringify({offer:order.offer,amount_total:order.amount_total,currency:order.currency}),{onlyIf:new Headers({"If-None-Match":"*"}),httpMetadata:{contentType:"application/json"}});
  if(!reserved)return;
  outcome="delivery_failed";
  const dollars=(order.amount_total/100).toFixed(2);
  const response=await callFetch("https://api.telegram.org/bot"+e.TELEGRAM_BOT_TOKEN+"/sendMessage",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:e.TELEGRAM_CHAT_ID,text:"AEGI BELL — Vente Stripe confirmée\n"+dollars+" USD — Workflow Guard\nPaiement vérifié et commande enregistrée.",protect_content:true,allow_paid_broadcast:false}),signal:AbortSignal.timeout(3000)});
  if(response.ok&&(await response.json()).ok===true)outcome="telegram_accepted";
 }catch{/* Never log URL, token, chat ID, customer information or exception. */}
 console.log(JSON.stringify({event:"aegi_bell",channel:"stripe",outcome}));
}
export function createHandler(callFetch=fetch,clock=Date.now){
 async function stripe(path,e){
  const stage=path.includes("/line_items")?"stripe_items":"stripe_session";
  try{
  const r=await callFetch("https://api.stripe.com/v1/"+path,{method:"GET",headers:{Authorization:"Bearer "+e.STRIPE_READ_KEY},redirect:"manual",signal:AbortSignal.timeout(10000)});
  if(r.status===404)return null;
  // Never forward the authorization header to a redirect target.
  if(r.status>=300&&r.status<400)throw diagnostic(stage,502);
  if(!r.ok)throw diagnostic(stage,r.status);
  return await r.json();
  }catch(err){throw diagnostic(stage,err?.status);}
 }
 async function qualify(id,e,webhook=false,expectedEmail=null){
  if(!sessionPattern.test(id)||!id.startsWith("cs_"+e.DELIVERY_MODE+"_"))return null;
  const s=await stripe("checkout/sessions/"+id+"?expand%5B%5D=payment_intent.latest_charge",e);
  if(!s||s.id!==id)return null;
  // Recovery is issued only for a matching checkout email and must be
  // delivered by the operator to that Stripe-recorded address.
  if(expectedEmail!==null&&(typeof s.customer_details?.email!=="string"||s.customer_details.email.trim().toLowerCase()!==expectedEmail))return null;
  if(s.payment_link!==e.STRIPE_LINK_ID||s.payment_status!=="paid")return webhook?{ignored:true}:null;
  const items=await stripe("checkout/sessions/"+id+"/line_items?limit=2",e);
  if(!isPaidOrder(s,items,e))return null;
  return {session_hash:await hash(id),offer:"workflow-guard-v1",amount_total:s.amount_total,currency:"usd"};
 }
 async function record(order,e){
  // Identical immutable business fields on repeated webhook/redirect; no PII.
  try{await e.ORDERS.put("paid/"+order.session_hash+".json",JSON.stringify(order),{httpMetadata:{contentType:"application/json"}});}catch{throw diagnostic("order_record");}
 }
 return {async fetch(req,bindings){
  const live={...bindings,DELIVERY_MODE:"live",STRIPE_READ_KEY:bindings.STRIPE_READ_KEY_LIVE,STRIPE_WEBHOOK_SECRET:bindings.STRIPE_WEBHOOK_SECRET_LIVE,STRIPE_LINK_ID:bindings.STRIPE_LINK_ID_LIVE,STRIPE_PRICE_ID:bindings.STRIPE_PRICE_ID_LIVE,RECOVERY_ENABLED:bindings.RECOVERY_ENABLED_LIVE,RECOVERY_OPERATOR_KEY:bindings.RECOVERY_OPERATOR_KEY_LIVE,RECOVERY_TOKEN_KEY:bindings.RECOVERY_TOKEN_KEY_LIVE};
  const e=bindings.DELIVERY_MODE==="live"?live:bindings;
  const u=new URL(req.url);
  if(u.pathname==="/health"&&req.method==="GET")return json(200,{enabled:Boolean(validConfig(e)),mode:e.DELIVERY_MODE==="live"?"live":"test",payment_creation:false,live_configured:Boolean(validConfig(live)),recovery_enabled:Boolean(validConfig(e)&&recoveryConfig(e)),bell_enabled:Boolean(validConfig(e)&&bellConfig(e)),bell_checks:bellChecks(e)});
  if(!validConfig(e))return json(503,{error:"delivery unavailable"});
  if(u.pathname==="/webhook"&&req.method==="POST"){
   let event;try{const raw=await readBounded(req);if(!await verifySignature(raw,req.headers.get("Stripe-Signature"),e.STRIPE_WEBHOOK_SECRET))return json(400,{error:"invalid signature"});event=JSON.parse(raw);}catch{return json(400,{error:"invalid event"});}
   if(event.livemode!==(e.DELIVERY_MODE==="live"))return json(400,{error:"wrong mode"});
   const snapshot=["checkout.session.completed","checkout.session.async_payment_succeeded"].includes(event.type);
   const thin=["v1.checkout.session.completed","v1.checkout.session.async_payment_succeeded"].includes(event.type);
   if(!snapshot&&!thin)return json(200,{received:true});
   const s=event.data?.object;
   if(snapshot&&s?.payment_link!==e.STRIPE_LINK_ID)return json(200,{received:true});
   if(snapshot&&s?.payment_status!=="paid")return json(200,{received:true,pending:true});
   // Thin notifications carry only a resource reference. Never fetch a URL supplied by an event.
   const id=thin?event.related_object?.id:s?.id;
   if(typeof id!=="string"||!sessionPattern.test(id)||!id.startsWith("cs_"+e.DELIVERY_MODE+"_"))return json(400,{error:"invalid session reference"});
   try{const order=await qualify(id,e,thin);if(!order)return json(409,{error:"order qualification failed"});if(order.ignored)return json(200,{received:true});let found;try{found=await e.ARTIFACTS.head(artifactKey(e));}catch{throw diagnostic("artifact_head");}if(!found)return json(503,{error:"artifact unavailable"});await record(order,e);await saleBell(order,e,callFetch);return json(200,{received:true});}catch(err){return json(503,{error:"retry required",...failure(err,e,"webhook")});}
  }
  if(u.pathname==="/operator/recovery"&&req.method==="POST"){
   if(!recoveryConfig(e))return json(404,{error:"not found"});
   if(!await operatorAuthorized(req,e))return json(403,{error:"not authorized"});
   let input;try{input=JSON.parse(await readBounded(req,4096));}catch{return json(400,{error:"invalid recovery request"});}
   const id=input?.session_id,email=typeof input?.checkout_email==="string"?input.checkout_email.trim().toLowerCase():"";
   if(typeof id!=="string"||!sessionPattern.test(id)||email.length>254||!emailPattern.test(email))return json(400,{error:"invalid recovery request"});
   try{
    const order=await qualify(id,e,false,email);if(!order)return json(403,{error:"order not qualified"});
    let found;try{found=await e.ARTIFACTS.head(artifactKey(e));}catch{throw diagnostic("artifact_head");}
    if(!found)return json(503,{error:"artifact unavailable"});
    await record(order,e);
    const token=await recoveryToken(id,e,clock());
    return json(200,{download_path:"/download?token="+token,expires_in_seconds:recoveryTTL/1000,delivery:"operator must send only to the verified Stripe checkout email"});
   }catch(err){return json(503,{error:"recovery temporarily unavailable",...failure(err,e,"operator_recovery")});}
  }
  if(u.pathname==="/download"&&req.method==="GET"){
   try{
    let id=u.searchParams.get("session_id")??"";
    if(u.searchParams.has("token")){
     if(!recoveryConfig(e)||u.searchParams.has("session_id")||u.searchParams.getAll("token").length!==1)return json(403,{error:"payment not confirmed",support:"aegi.intelligence@proton.me"});
     id=await recoverySession(u.searchParams.get("token"),e,clock())??"";
    }
    const order=await qualify(id,e);if(!order)return json(403,{error:"payment not confirmed",support:"aegi.intelligence@proton.me"});let artifact;try{artifact=await e.ARTIFACTS.get(artifactKey(e));}catch{throw diagnostic("artifact_read");}if(!artifact)return json(503,{error:"artifact unavailable",support:"aegi.intelligence@proton.me"});await record(order,e);return new Response(artifact.body,{headers:{...headers,"Content-Type":"application/zip","Content-Disposition":'attachment; filename="'+downloadName(e)+'"'}});}catch(err){return json(503,{error:"delivery temporarily unavailable",support:"aegi.intelligence@proton.me",...failure(err,e,"download")});}
  }
  return json(404,{error:"not found"});
 }};
}
export default createHandler();
