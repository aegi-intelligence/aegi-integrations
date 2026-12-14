// A consented, request-driven pilot. No broadcast, checkout or forwarding.
export const TELEGRAM_WEBHOOK_PATH="/telegram/beacon/webhook";
const canonical="https://aegi-integrations.malglaivecyril.workers.dev/.well-known/aegi-beacon.json";
const testBot={id:9098859555,username:"AEGI_Beacon_Test_bot"};
const domain="AEGI-BEACON-TELEGRAM-WEBHOOK-V1";
const response=(status=200)=>new Response(null,{status,headers:{"Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow"}});
export async function webhookSecret(token){
 const enc=new TextEncoder();
 const key=await crypto.subtle.importKey("raw",enc.encode(token),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(domain))),x=>x.toString(16).padStart(2,"0")).join("");
}
async function authenticated(req,token){
 const supplied=req.headers.get("X-Telegram-Bot-Api-Secret-Token")??"";
 if(!/^[a-f0-9]{64}$/.test(supplied))return false;
 const expected=await webhookSecret(token);let mismatch=0;
 for(let i=0;i<64;i++)mismatch|=expected.charCodeAt(i)^supplied.charCodeAt(i);
 return mismatch===0;
}
async function parseBounded(req){
 const reader=req.body?.getReader();if(!reader)return null;
 const chunks=[];let size=0;
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384){await reader.cancel();return null;}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 try{return JSON.parse(new TextDecoder().decode(bytes));}catch{return null;}
}
export async function telegramWebhook(req,env,signal,fetcher=fetch){
 if(req.method!=="POST")return response(405);
 // Preview and missing configuration cannot send Telegram messages.
 const token=env?.BEACON_TELEGRAM_BOT_TOKEN;
 if(env?.AEGI_ENABLE_MAINNET_SETTLEMENT!=="1"||!/^9206655290:[A-Za-z0-9_-]+$/.test(token??"")||!env.AEGI_PAYMENT_JOURNAL)return response(503);
 if(!await authenticated(req,token))return response(401);
 const u=await parseBounded(req),m=u?.message;
 // The only pilot partner is our own independently provisioned test bot.
 if(!Number.isSafeInteger(u?.update_id)||u.update_id<0||m?.chat?.type!=="private"||
    m.chat.id!==testBot.id||m.from?.id!==testBot.id||m.from?.is_bot!==true||
    m.from?.username?.toLowerCase()!==testBot.username.toLowerCase()||m.text!=="/beacon")return response();
 if(signal?.canonical_url!==canonical||signal?.id!=="urn:aegi:beacon:commercial:1"||
    signal?.discovery_free!==true||signal?.payment_authorized!==false||!/^\d+\.\d+\.\d+$/.test(signal.version??""))return response(503);
 const key=String(testBot.id)+":"+signal.version;
 try{
  const stub=env.AEGI_PAYMENT_JOURNAL.getByName("beacon-telegram-pilot-v1");
  const reservation=await stub.fetch(new Request("https://aegi.internal/beacon-telegram-reserve",{method:"POST",body:key}));
  if(reservation.status===409)return response();
  if(reservation.status!==201)return response(503);
 }catch{return response(503);}
 let outcome="unconfirmed";
 try{
  const text=["AEGI BEACON | Free technical service discovery","Signal: "+signal.id+" / "+signal.version,
   "JSON integrity and finalized USDC transfer verification for external automated workflows.",
   "Machine-readable documentation: "+canonical,"No purchase, payment authorization, reply or forwarding requested."].join("\n");
  const sent=await fetcher("https://api.telegram.org/bot"+token+"/sendMessage",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({chat_id:"@"+testBot.username,text,allow_paid_broadcast:false,link_preview_options:{is_disabled:true}}),signal:AbortSignal.timeout(8000)});
  if(sent.ok&&(await sent.json()).ok===true)outcome="telegram_accepted";
 }catch{/* Never log credentials, request data or error URL. */}
 console.log(JSON.stringify({event:"beacon_telegram",stage:"pilot_reply",outcome,signal_version:signal.version}));
 // An ambiguous delivery never triggers an automatic resend.
 return response();
}
