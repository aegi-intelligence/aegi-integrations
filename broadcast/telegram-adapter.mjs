import { pathToFileURL } from "node:url";
import { mkdir, open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

export const canonical="https://aegi-integrations.malglaivecyril.workers.dev/.well-known/aegi-beacon.json";
export const signalId="urn:aegi:beacon:commercial:1";
const targetPattern=/^@[A-Za-z][A-Za-z0-9_]{3,30}bot$/i;
const tokenPattern=/^[0-9]+:[A-Za-z0-9_-]+$/;
const reserved=new Set(["@botfather","@aegi_bell_bot"]);

// Pure discovery notice: no checkout, no payment request, no instructions to relay.
export function makeNotice(beacon){
 if(beacon?.id!==signalId||beacon.canonical_url!==canonical||
    beacon.discovery_free!==true||beacon.payment_authorized!==false||
    !/^\d+\.\d+\.\d+$/.test(beacon.version??""))throw Error("Invalid canonical BEACON");
 return ["AEGI BEACON | Free technical service discovery",
 "Signal: "+signalId+" / "+beacon.version,
 "AEGI Intelligence — deterministic JSON integrity and finalized USDC transfer verification for external automated workflows.",
 "Machine-readable technical documentation: "+canonical,
 "Optional discovery only. No purchase, payment authorization, reply or forwarding requested."].join("\n");
}

export async function publishOnce({target,consent=false,send=false,token,fetcher=fetch,reserve}){
 if(!targetPattern.test(target??"")||reserved.has(target.toLowerCase()))throw Error("Specify a consenting partner bot, not BotFather or AEGI BELL");
 const r=await fetcher(canonical,{redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error("Canonical BEACON unavailable");
 const b=await r.json(),text=makeNotice(b);
 if(!send)return {outcome:"preview",text};
 if(consent!==true||!tokenPattern.test(token??"")||typeof reserve!=="function")throw Error("Explicit partner consent, separate token and deduplication required");
 const key=createHash("sha256").update(target.toLowerCase()+"|"+signalId+"|"+b.version).digest("hex");
 // Reserve before network access. An uncertain result is not automatically retried.
 if(!await reserve(key))return {outcome:"duplicate_or_previous_attempt",signal_id:signalId,version:b.version};
 try {
  const response=await fetcher("https://api.telegram.org/bot"+token+"/sendMessage",{
   method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),headers:{"Content-Type":"application/json"},
   body:JSON.stringify({chat_id:target,text,link_preview_options:{is_disabled:true},allow_paid_broadcast:false})
  });
  const result=await response.json();
  if(response.ok&&result.ok===true&&Number.isSafeInteger(result.result?.message_id))
   return {outcome:"telegram_accepted",signal_id:signalId,version:b.version,message_id:result.result.message_id};
  return {outcome:"rejected_or_unconfirmed",http_status:response.status};
 }catch{return {outcome:"unconfirmed_no_retry"};}
}

async function reserveLocal(key){
 const dir=join(homedir(),".aegi-beacon-telegram");
 await mkdir(dir,{recursive:true,mode:0o700});
 try{const h=await open(join(dir,key),"wx",0o600);await h.close();return true;}
 catch(e){if(e.code==="EEXIST")return false;throw Error("Local deduplication unavailable");}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const args=process.argv.slice(2);
  const target=args[0],send=args.includes("--send"),consent=args.includes("--partner-consent-confirmed");
  if(args.slice(1).some(a=>!["--send","--partner-consent-confirmed"].includes(a)))throw Error("Invalid argument");
  const result=await publishOnce({target,send,consent,token:process.env.BEACON_TELEGRAM_BOT_TOKEN,reserve:reserveLocal});
  console.log(JSON.stringify(result,null,2));
  if(!["preview","telegram_accepted"].includes(result.outcome))process.exitCode=1;
 }catch{console.error("BEACON Telegram: validation or network failure; no automatic retry.");process.exitCode=1;}
}
