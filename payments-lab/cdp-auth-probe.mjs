// Read-only authentication probe. No payment data, no settlement operations.
const url="https://api.cdp.coinbase.com/platform/v2/x402/supported";
const encode=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const json=value=>encode(new TextEncoder().encode(JSON.stringify(value)));
export async function cdpJwt(id,secret,operation,now=Math.floor(Date.now()/1000)){
  if(!["supported","verify","settle"].includes(operation))throw Error("unsupported operation");
  const method=operation==="supported"?"GET":"POST";
  if(typeof id!=="string"||!id.trim()||typeof secret!=="string")throw Error("missing credentials");
  const raw=Uint8Array.from(atob(secret),c=>c.charCodeAt(0));
  if(raw.length!==64)throw Error("invalid Ed25519 credential format");
  const key=await crypto.subtle.importKey("jwk",{kty:"OKP",crv:"Ed25519",d:encode(raw.slice(0,32)),x:encode(raw.slice(32)),ext:false},{name:"Ed25519"},false,["sign"]);
  const nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
  const message=json({alg:"EdDSA",typ:"JWT",kid:id,nonce})+"."+json({sub:id,iss:"cdp",iat:now,nbf:now,exp:now+120,uris:[method+" api.cdp.coinbase.com/platform/v2/x402/"+operation]});
  return message+"."+encode(new Uint8Array(await crypto.subtle.sign("Ed25519",key,new TextEncoder().encode(message))));
}
export const supportedJwt=(id,secret,now)=>cdpJwt(id,secret,"supported",now);
export async function cdpReadOnlyProbe(env,fetchImpl=(url,options)=>globalThis.fetch(url,options)){
  if(!env?.CDP_API_KEY_ID||!env?.CDP_API_KEY_SECRET)return {status:"credentials_missing"};
  let jwt;
  try{jwt=await supportedJwt(env.CDP_API_KEY_ID,env.CDP_API_KEY_SECRET);}
  catch{return {status:"credential_format_or_runtime_error"};}
  let r;
  const start=Date.now();
  try{
    r=await fetchImpl(url,{method:"GET",headers:{Authorization:"Bearer "+jwt,Accept:"application/json"},redirect:"manual",signal:AbortSignal.timeout(10000)});
  }catch(e){
    const reason=e?.name==="TimeoutError"||e?.name==="AbortError"?"timeout":e?.name==="TypeError"&&/illegal invocation/i.test(e.message??"")?"runtime_binding":e?.name==="TypeError"?"network_or_runtime":"unexpected_runtime";
    return {status:"upstream_request_error",reason,elapsed_ms:Date.now()-start,payment_executed:false};
  }
  if(!r.ok)return {status:"upstream_rejected",http_status:r.status};
  let data;
  try{data=await r.json();}catch{return {status:"upstream_non_json_response",http_status:r.status,payment_executed:false};}
  if(!Array.isArray(data?.kinds)||data.kinds.some(k=>!k||typeof k!=="object"))return {status:"upstream_unexpected_schema",http_status:r.status,payment_executed:false};
  const kinds=data.kinds;
  return {status:"supported_response_received",http_status:r.status,base_mainnet_exact_v2:kinds.some(k=>k.x402Version===2&&k.network==="eip155:8453"&&k.scheme==="exact"),base_sepolia_exact_v2:kinds.some(k=>k.x402Version===2&&k.network==="eip155:84532"&&k.scheme==="exact"),payment_executed:false};
}
