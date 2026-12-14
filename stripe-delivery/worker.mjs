// Isolated Stripe delivery candidate. No payment creation or collection.
const headers={"Cache-Control":"no-store, private","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow"};
const json=(status,data)=>Response.json(data,{status,headers});
const diagnostic=(stage,status)=>Object.assign(new Error("delivery dependency failure"),{stage,status});
const failure=(err,e,route)=>{const stage=["stripe_session","stripe_items","artifact_read","artifact_head","order_record"].includes(err?.stage)?err.stage:"unexpected";const status=Number.isInteger(err?.status)&&err.status>=400&&err.status<=599?err.status:null;console.warn(JSON.stringify({event:"delivery_dependency_failure",route,stage,status,mode:e.DELIVERY_MODE}));return e.DELIVERY_MODE==="test"?{diagnostic:stage,...(status?{upstream_status:status}:{})}:{};};
const enc=new TextEncoder();
const sessionPattern=/^cs_(test|live)_[A-Za-z0-9]{16,256}$/;
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join("");
const hash=async v=>hex(await crypto.subtle.digest("SHA-256",enc.encode(v)));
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
async function readBounded(req){
 const reader=req.body?.getReader();if(!reader)throw Error("body");
 let length=0;const chunks=[];try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>65536){await reader.cancel();throw Error("too large");}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(length);let off=0;for(const chunk of chunks){bytes.set(chunk,off);off+=chunk.length;}
 return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
}
export function createHandler(callFetch=fetch){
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
 async function qualify(id,e,webhook=false){
  if(!sessionPattern.test(id)||!id.startsWith("cs_"+e.DELIVERY_MODE+"_"))return null;
  const s=await stripe("checkout/sessions/"+id+"?expand%5B%5D=payment_intent.latest_charge",e);
  if(!s||s.id!==id)return null;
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
  const live={...bindings,DELIVERY_MODE:"live",STRIPE_READ_KEY:bindings.STRIPE_READ_KEY_LIVE,STRIPE_WEBHOOK_SECRET:bindings.STRIPE_WEBHOOK_SECRET_LIVE,STRIPE_LINK_ID:bindings.STRIPE_LINK_ID_LIVE,STRIPE_PRICE_ID:bindings.STRIPE_PRICE_ID_LIVE};
  const e=bindings.DELIVERY_MODE==="live"?live:bindings;
  const u=new URL(req.url);
  if(u.pathname==="/health"&&req.method==="GET")return json(200,{enabled:Boolean(validConfig(e)),mode:e.DELIVERY_MODE==="live"?"live":"test",payment_creation:false,live_configured:Boolean(validConfig(live))});
  // Temporary launch check; authenticated by a high-entropy one-use operator challenge, no secrets or customer data returned.
  if(u.pathname==="/launch-preflight"&&req.method==="GET"){
   const challenge=u.searchParams.get("challenge")??"";
   if(challenge.length!==43||await hash(challenge)!=="aa0ef5777bdc3089112cb90e6680a309cfa38f6d652f1aa6c4a25bd8f884dd07")return json(404,{error:"not found"});
   const checks={live_configured:Boolean(validConfig(live)),stripe_live_read:false,artifact_present:false,order_storage_read:false};
   if(!checks.live_configured)return json(503,checks);
   try{const r=await stripe("checkout/sessions?payment_link="+encodeURIComponent(live.STRIPE_LINK_ID)+"&limit=1",live);checks.stripe_live_read=r?.object==="list"&&Array.isArray(r.data);}catch{}
   try{const obj=await live.ARTIFACTS.head(artifactKey(live));checks.artifact_present=Boolean(obj&&obj.size>0);if(checks.artifact_present)checks.artifact_bytes=obj.size;}catch{}
   try{await live.ORDERS.list({prefix:"paid/",limit:1});checks.order_storage_read=true;}catch{}
   return json(checks.stripe_live_read&&checks.artifact_present&&checks.order_storage_read?200:503,checks);
  }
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
   try{const order=await qualify(id,e,thin);if(!order)return json(409,{error:"order qualification failed"});if(order.ignored)return json(200,{received:true});let found;try{found=await e.ARTIFACTS.head(artifactKey(e));}catch{throw diagnostic("artifact_head");}if(!found)return json(503,{error:"artifact unavailable"});await record(order,e);return json(200,{received:true});}catch(err){return json(503,{error:"retry required",...failure(err,e,"webhook")});}
  }
  if(u.pathname==="/download"&&req.method==="GET"){
   try{const order=await qualify(u.searchParams.get("session_id")??"",e);if(!order)return json(403,{error:"payment not confirmed",support:"aegi.intelligence@proton.me"});let artifact;try{artifact=await e.ARTIFACTS.get(artifactKey(e));}catch{throw diagnostic("artifact_read");}if(!artifact)return json(503,{error:"artifact unavailable",support:"aegi.intelligence@proton.me"});await record(order,e);return new Response(artifact.body,{headers:{...headers,"Content-Type":"application/zip","Content-Disposition":'attachment; filename="'+downloadName(e)+'"'}});}catch(err){return json(503,{error:"delivery temporarily unavailable",support:"aegi.intelligence@proton.me",...failure(err,e,"download")});}
  }
  return json(404,{error:"not found"});
 }};
}
export default createHandler();
