// Shared x402 transport. All new settlements require an operator-selected route,
// existing proof checks, and a durable journal reservation before settlement.
import {cdpJwt} from "./cdp-auth-probe.mjs";
const origin="https://api.cdp.coinbase.com/platform/v2/x402";
const merchant="https://aegi-integrations.malglaivecyril.workers.dev";
const expected={
 "eip155:8453":{asset:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",amount:"10000",flag:"AEGI_ENABLE_CDP_MAINNET"},
 "eip155:84532":{asset:"0x036cbd53842c5426634e7929541ec2318f3dcf7e",amount:"1000",flag:"AEGI_ENABLE_CDP_TESTNET"}
};
const paths=new Set(["/validate-json","/verify-transfer","/guard-check"]);
const mcp={"/validate-json":"mcp://tool/validate_json_paid","/verify-transfer":"mcp://tool/verify_usdc_transfer_paid","/guard-check":"mcp://tool/check_guard_paid"};
const previewHost=/^[a-z0-9-]+-aegi-integrations\.malglaivecyril\.workers\.dev$/;
function routeEnabled(env,path){
 if(!paths.has(path))return false;
 if(path==="/guard-check"&&env.AEGI_ENABLE_CDP_GUARDS!=="1")return false;
 const routes=env.AEGI_CDP_ROUTES??"/validate-json,/verify-transfer";
 return typeof routes==="string"&&routes.split(",").map(x=>x.trim()).includes(path);
}
export function journalProvider(env,{network,path,ingress,requestUrl}){
 const config=expected[network];
 if(!config||env?.[config.flag]!=="1"||!routeEnabled(env,path))return "existing";
 if(ingress==="internal")return network==="eip155:8453"&&env.AEGI_ENABLE_CDP_INTERNAL==="1"?"cdp":"existing";
 if(ingress!=="http")return "existing";
 const u=new URL(requestUrl);
 if(u.protocol!=="https:"||u.port||u.username||u.password||u.pathname!==path)return "existing";
 if(network==="eip155:8453")return u.origin===merchant?"cdp":"existing";
 return previewHost.test(u.hostname)?"cdp":"existing";
}
export function canonicalCdpResource({network,path,ingress,requestUrl,proofResource,challengeResource}){
 if(!paths.has(path))throw Error("unsupported operation resource");
 if(ingress==="http"){
  const u=new URL(requestUrl);
  const url=network==="eip155:8453"?merchant+path:u.origin+path;
  if(u.protocol!=="https:"||u.port||u.pathname!==path||u.username||u.password||
    (network==="eip155:8453"?u.origin!==merchant:!previewHost.test(u.hostname)))throw Error("CDP resource mismatch");
  if(proofResource!=null&&proofResource.url!==url)throw Error("CDP proof resource mismatch");
  return {url,description:challengeResource.description,mimeType:"application/json"};
 }
 // Do not index the HTTP operation as if an MCP/A2A purchase were a direct call.
 // Without a declared resource, leave resource absent rather than invent a URI.
 if(ingress!=="internal"||network!=="eip155:8453")throw Error("CDP ingress mismatch");
 if(proofResource==null)return undefined;
 const url=proofResource.url;
 if(url!==mcp[path]&&!(path!=="/guard-check"&&[merchant+"/a2a",merchant+"/a2a/v0.3"].includes(url)))throw Error("CDP internal resource mismatch");
 return {url,description:challengeResource.description,mimeType:"application/json"};
}
export function createCdpJournalTransport(env,{network,path,requirements,canonicalResource,bazaar},fetchImpl=(url,options)=>globalThis.fetch(url,options)){
 const config=expected[network];
 if(!config||env?.[config.flag]!=="1"||!routeEnabled(env,path)||!env.CDP_API_KEY_ID||!env.CDP_API_KEY_SECRET)throw Error("CDP not enabled");
 if(requirements.network!==network||requirements.scheme!=="exact"||requirements.asset?.toLowerCase()!==config.asset||requirements.amount!==config.amount||!/^0x[0-9a-f]{40}$/i.test(requirements.payTo??"")||/^0x0{40}$/i.test(requirements.payTo))throw Error("CDP terms mismatch");
 const call=async(operation,proof)=>{
  if(!["verify","settle"].includes(operation))throw Error("unsupported operation");
  if(proof?.x402Version!==2||proof.accepted?.network!==network||proof.accepted?.amount!==config.amount||proof.accepted?.asset?.toLowerCase()!==config.asset||proof.accepted?.scheme!=="exact"||proof.accepted?.payTo?.toLowerCase()!==requirements.payTo.toLowerCase())throw Error("CDP proof terms mismatch");
  if(proof.resource!=null&&proof.resource.url!==canonicalResource?.url)throw Error("CDP proof resource mismatch");
  const {resource:_resource,extensions:_extensions,...unchanged}=proof;
  // Never alter accepted terms or the EIP-3009 authorization. Only merchant
  // discovery metadata is reconstructed, for an actual direct HTTP mainnet call.
  const paymentPayload={...unchanged,...(canonicalResource?{resource:canonicalResource}:{}),...(bazaar?{extensions:{bazaar}}:{})};
  // Log only a fixed diagnostic vocabulary, never payloads, headers or secrets.
  const diagnostic=(reason,httpStatus)=>{
   try{console.warn(JSON.stringify({event:"cdp_upstream_error",operation,network,path,reason,...(Number.isInteger(httpStatus)?{http_status:httpStatus}:{})}));}catch{/* Logging cannot change payment behavior. */}
  };
  let jwt;
  try{jwt=await cdpJwt(env.CDP_API_KEY_ID,env.CDP_API_KEY_SECRET,operation);}
  catch(error){diagnostic("jwt_generation_failed");throw error;}
  let phase="transport",httpStatus;
  try{
   const r=await fetchImpl(origin+"/"+operation,{method:"POST",headers:{Authorization:"Bearer "+jwt,"Content-Type":"application/json"},body:JSON.stringify({x402Version:2,paymentPayload,paymentRequirements:requirements}),redirect:"manual",signal:AbortSignal.timeout(25000)});
   httpStatus=r.status;
   if(operation==="verify"&&[400,402,422].includes(r.status)){
    let rejected;
    try{rejected=await r.json();}catch{phase="invalid_json";throw Error("invalid json");}
    if(rejected&&typeof rejected==="object"&&rejected.isValid===false){
     return {isValid:false,http_status:r.status,invalidReason:rejected.invalidReason};
    }
    phase="upstream_rejected";throw Error("upstream rejected");
   }
   if(!r.ok){phase="upstream_rejected";throw Error("upstream rejected");}
   phase="invalid_json";
   const parsed=await r.json();
   if(operation==="verify"&&parsed&&typeof parsed==="object"&&parsed.isValid===false){
    return {isValid:false,http_status:r.status,invalidReason:parsed.invalidReason};
   }
   return parsed;
  }catch(error){
   const reason=phase==="transport"&&(error?.name==="TimeoutError"||error?.name==="AbortError")?"timeout":httpStatus===429?"rate_limited":phase;
   diagnostic(reason,httpStatus);
   const failure=Error(operation==="settle"?"settlement_uncertain":httpStatus===429?"facilitator_rate_limited":"facilitator_unavailable");
   if(Number.isInteger(httpStatus))failure.httpStatus=httpStatus;
   throw failure;
  }
 };
 return Object.freeze({verify:proof=>call("verify",proof),settle:proof=>call("settle",proof)});
}
