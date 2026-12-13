// Stripe sandbox webhook verification. Events never initiate charges or create invoices.
const eventId=/^evt_[A-Za-z0-9]{1,128}$/;
const invoiceId=/^in_[A-Za-z0-9]{1,128}$/;
const types=new Set(["invoice.finalized","invoice.paid","invoice.payment_failed"]);
const enc=new TextEncoder();
const toHex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join("");
const MAX=256*1024;
function reject(){throw Error("webhook rejected");}
async function rawBytes(request){
 const len=request.headers.get("content-length");if(len!==null&&(!/^\d+$/.test(len)||Number(len)>MAX))reject();
 if(!request.body)reject();const reader=request.body.getReader(),chunks=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>MAX){await reader.cancel();reject();}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}return bytes;
}
export async function verifySandboxWebhook(request,secret,now=Date.now()){
 if(request.method!=="POST"||!/^whsec_[A-Za-z0-9_]{8,256}$/.test(secret??""))reject();
 const h=request.headers.get("stripe-signature")??"";if(h.length>2048)reject();
 const parts=h.split(",").map(s=>s.trim());const timestamps=parts.filter(s=>s.startsWith("t=")).map(s=>s.slice(2));
 const signatures=parts.filter(s=>s.startsWith("v1=")).map(s=>s.slice(3));
 if(timestamps.length!==1||!/^\d{1,12}$/.test(timestamps[0])||signatures.length<1||signatures.length>8||signatures.some(s=>!/^[0-9a-f]{64}$/.test(s)))reject();
 const ts=Number(timestamps[0]);if(!Number.isSafeInteger(ts)||!Number.isFinite(now)||Math.abs(now-ts*1000)>300000)reject();
 const body=await rawBytes(request),prefix=enc.encode(timestamps[0]+".");const signed=new Uint8Array(prefix.length+body.length);signed.set(prefix);signed.set(body,prefix.length);
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
 let valid=false;for(const sig of signatures){const bytes=Uint8Array.from(sig.match(/../g),s=>parseInt(s,16));if(await crypto.subtle.verify("HMAC",key,bytes,signed))valid=true;}
 if(!valid)reject();
 let e;try{e=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(body));}catch{reject();}
 if(e?.object!=="event"||e.livemode!==false||!eventId.test(e.id??""))reject();
 if(!types.has(e.type))return null;
 const x=e.data?.object;if(x?.object!=="invoice"||x.livemode!==false||!invoiceId.test(x.id??""))reject();
 return {id:e.id,type:e.type,invoiceId:x.id,digest:toHex(await crypto.subtle.digest("SHA-256",body))};
}
export function createWebhookReconciler({sql,bill,customerRef,clock=()=>Date.now()}){
 sql.exec(`CREATE TABLE IF NOT EXISTS stripe_sandbox_webhook_event(
 event_id TEXT PRIMARY KEY NOT NULL,digest TEXT NOT NULL,invoice_id TEXT NOT NULL,
 event_type TEXT NOT NULL,observed_status TEXT NOT NULL,observed_at INTEGER NOT NULL)`);
 return async function process(e){
  if(e===null)return {status:"ignored"};
  if(!eventId.test(e.id)||!invoiceId.test(e.invoiceId)||!types.has(e.type)||! /^[0-9a-f]{64}$/.test(e.digest))reject();
  const prior=sql.exec("SELECT * FROM stripe_sandbox_webhook_event WHERE event_id=?",e.id).toArray()[0];
  if(prior){if(prior.digest!==e.digest||prior.invoice_id!==e.invoiceId||prior.event_type!==e.type)reject();return {status:"duplicate"};}
  const rows=sql.exec("SELECT customer_ref,month FROM stripe_sandbox_draft WHERE invoice_id=? AND customer_ref=?",e.invoiceId,customerRef).toArray();
  if(!rows.length)return {status:"ignored"};if(rows.length!==1)reject();
  const result=await bill({livemode:false,customerRef,month:rows[0].month},"reconcile");
  if(result.livemode!==false||result.invoice_id!==e.invoiceId||!["draft","open","paid"].includes(result.status))reject();
  if(e.type==="invoice.paid"&&result.status!=="paid")throw Error("payment not yet reconciled");
  if(e.type==="invoice.finalized"&&result.status==="draft")throw Error("finalization not yet reconciled");
  sql.exec("INSERT INTO stripe_sandbox_webhook_event(event_id,digest,invoice_id,event_type,observed_status,observed_at) VALUES(?,?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING",e.id,e.digest,e.invoiceId,e.type,result.status,clock());
  const saved=sql.exec("SELECT * FROM stripe_sandbox_webhook_event WHERE event_id=?",e.id).toArray()[0];if(saved?.digest!==e.digest||saved.invoice_id!==e.invoiceId)reject();
  return {status:"reconciled",invoice_status:saved.observed_status};
 };
}
