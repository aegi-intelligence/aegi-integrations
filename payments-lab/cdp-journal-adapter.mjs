// Only used by the shared journal after its existing proof and body checks.
// All production settlement remains on the existing facilitator unless explicitly enabled.
import {cdpJwt} from "./cdp-auth-probe.mjs";
const origin="https://api.cdp.coinbase.com/platform/v2/x402";
const expected={
 "eip155:8453":{asset:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",amount:"10000",flag:"AEGI_ENABLE_CDP_MAINNET"},
 "eip155:84532":{asset:"0x036cbd53842c5426634e7929541ec2318f3dcf7e",amount:"1000",flag:"AEGI_ENABLE_CDP_TESTNET"}
};
export function journalProvider(env,{network,path,ingress,resource}){
 const config=expected[network];
 if(!config||env?.[config.flag]!=="1"||path!=="/validate-json"||ingress!=="http")return "existing";
 // MCP/A2A and Guard traffic remain on the existing path.
 if(resource!=null&&(typeof resource.url!=="string"||!resource.url.startsWith("https://")))return "existing";
 return "cdp";
}
export function createCdpJournalTransport(env,{network,requirements,canonicalResource,bazaar},fetchImpl=(url,options)=>globalThis.fetch(url,options)){
 const config=expected[network];
 if(!config||env?.[config.flag]!=="1"||!env.CDP_API_KEY_ID||!env.CDP_API_KEY_SECRET)throw Error("CDP not enabled");
 if(requirements.network!==network||requirements.scheme!=="exact"||requirements.asset?.toLowerCase()!==config.asset||requirements.amount!==config.amount||!/^0x[0-9a-f]{40}$/i.test(requirements.payTo??"")||/^0x0{40}$/i.test(requirements.payTo))throw Error("CDP terms mismatch");
 const u=new URL(canonicalResource.url);
 if(u.protocol!=="https:"||u.pathname!=="/validate-json"||u.search||u.hash||u.port||u.username||u.password)throw Error("CDP resource mismatch");
 if(network==="eip155:8453"&&u.hostname!=="aegi-integrations.malglaivecyril.workers.dev")throw Error("CDP mainnet origin mismatch");
 if(network==="eip155:84532"&&!/^[a-z0-9-]+-aegi-integrations\.malglaivecyril\.workers\.dev$/.test(u.hostname))throw Error("CDP testnet origin mismatch");
 const call=async(operation,proof)=>{
  if(!["verify","settle"].includes(operation))throw Error("unsupported operation");
  if(proof?.x402Version!==2||proof.accepted?.network!==network||proof.accepted?.amount!==config.amount||proof.accepted?.asset?.toLowerCase()!==config.asset||proof.accepted?.scheme!=="exact")throw Error("CDP proof terms mismatch");
  if(proof.resource!=null&&proof.resource.url!==canonicalResource.url)throw Error("CDP proof resource mismatch");
  // EIP-3009 signed authorization and accepted terms stay unmodified. Bazaar data
  // is server-owned; testnet does not claim production discovery metadata.
  const paymentPayload={...proof,resource:canonicalResource,extensions:network==="eip155:8453"?{bazaar}:{}};
  const jwt=await cdpJwt(env.CDP_API_KEY_ID,env.CDP_API_KEY_SECRET,operation);
  try{
   const r=await fetchImpl(origin+"/"+operation,{method:"POST",headers:{Authorization:"Bearer "+jwt,"Content-Type":"application/json"},body:JSON.stringify({x402Version:2,paymentPayload,paymentRequirements:requirements}),redirect:"manual",signal:AbortSignal.timeout(25000)});
   if(!r.ok)throw Error("upstream rejected");
   return await r.json();
  }catch{throw Error(operation==="settle"?"settlement_uncertain":"facilitator_unavailable");}
 };
 return Object.freeze({verify:proof=>call("verify",proof),settle:proof=>call("settle",proof)});
}
