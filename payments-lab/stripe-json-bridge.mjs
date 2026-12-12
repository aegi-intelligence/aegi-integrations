// Internal sandbox bridge: no public Worker route, Stripe API or payment execution.
// Configuration (including customer binding and authorization) is server-owned.
const hex=/^[0-9a-f]{64}$/;
const ref=/^[A-Za-z0-9_-]{1,128}$/;
const encoder=new TextEncoder();
const digest=async text=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(text))),b=>b.toString(16).padStart(2,"0")).join("");
function equal(a,b){if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
const reply=(status,body)=>({status,body});
export function createSandboxJsonBridge({livemode,customerRef,tokenDigest,ledger,validateJson,clock=()=>new Date(),route='/validate-json',verifyTransfer}){
 if(livemode!==false||!ref.test(customerRef??"")||!hex.test(tokenDigest??"")||!ledger||typeof validateJson!=="function"||!["/validate-json","/verify-transfer"].includes(route)||(route==="/verify-transfer"&&typeof verifyTransfer!=="function"))throw Error("invalid sandbox configuration");
 return async function execute({token,key,raw,channel,paymentProofPresent}={}){
  if(typeof token!=="string"||token.length>256||!equal(await digest(token),tokenDigest))return reply(401,{error:"unauthorized"});
  if(channel!=="stripe"||paymentProofPresent!==false)return reply(400,{error:"exclusive sandbox Stripe channel required"});
  if(typeof key!=="string"||!hex.test(key)||typeof raw!=="string")return reply(400,{error:"invalid request"});
  if(encoder.encode(raw).length>4096)return reply(413,{error:"body too large"});
  let input;
  try{input=JSON.parse(raw);}catch{return reply(400,{error:"invalid JSON"});}
  const id=await digest(JSON.stringify(["aegi-stripe-sandbox-v1",customerRef,key]));
  const inputDigest=await digest(JSON.stringify([id,raw]));
  const previous=ledger.get(id);
  const event={id,inputDigest,customerRef,month:previous?.month??clock().toISOString().slice(0,7),route,billingChannel:"stripe",livemode:false};
  let reservation;
  try{reservation=ledger.reserve(event);}catch{return reply(409,{error:"reservation conflict or unavailable"});}
  if(!reservation.created){
   // Do not execute again; recover only a digest-verified stored verdict.
   if(reservation.state==="completed"){
    if(typeof reservation.resultJson!=="string"||await digest(reservation.resultJson)!==reservation.outcomeDigest)return reply(503,{error:"stored verdict unavailable"});
    return reply(200,{status:"already_completed",verdict:JSON.parse(reservation.resultJson),verification_id:id,outcome_digest:reservation.outcomeDigest});
   }
   return reply(409,{status:reservation.state,verification_id:id});
  }
  let verdict;
  try{
   if(route==="/validate-json")verdict=await validateJson(input);
   else {
    const {transaction,recipient,amount}=input??{};
    if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!["transaction","recipient","amount"].includes(k))||typeof transaction!=="string"||!/^0x[0-9a-f]{64}$/i.test(transaction)||typeof recipient!=="string"||!/^0x[0-9a-f]{40}$/i.test(recipient)||typeof amount!=="string"||!/^[1-9][0-9]{0,77}$/.test(amount)||BigInt(amount)>2n**256n-1n){
     ledger.finish(event,{state:"failed",outcomeDigest:await digest("invalid_transfer_input")});return reply(400,{error:"invalid transfer input"});
    }
    verdict=await verifyTransfer([transaction.toLowerCase(),recipient.toLowerCase(),amount]);
   }
  }catch{
   ledger.finish(event,{state:"failed",outcomeDigest:await digest("internal_failure")});
   return reply(503,{error:"validation unavailable"});
  }
  if(!verdict||!(route==="/validate-json"?["PASS","FAIL"]:["confirmed","mismatch"]).includes(verdict.status)){
   ledger.finish(event,{state:"failed",outcomeDigest:await digest("invalid_input")});
   return route==="/verify-transfer"?reply(503,{error:"transfer verdict indeterminate"}):reply(400,{error:"invalid validation input"});
  }
  const resultJson=JSON.stringify(verdict);
  const outcomeDigest=await digest(resultJson);
  ledger.finish(event,{state:"completed",outcomeDigest,resultJson});
  return reply(200,{...verdict,verification_id:id,billing:"sandbox_only"});
 };
}
