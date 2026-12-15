// Isolated CDP candidate. Not imported by the production Worker.
// The caller must enforce the existing journal reservation and proof checks.
// A provider is selected by operator configuration, never a buyer header.
const CDP="https://api.cdp.coinbase.com/platform/v2/x402";
const PAYAI="https://facilitator.payai.network";
const ROUTES=new Set(["/validate-json","/verify-transfer"]);
export function selectProvider({network,path,enabled,provider}) {
  if(network!=="eip155:8453" || !ROUTES.has(path) || enabled!=="1") return "existing";
  if(provider==="payai" || provider==="cdp")return provider;
  throw Error("invalid facilitator configuration");
}
export function createTransport({provider,apiKeyId,apiKeySecret,generateJwt,fetchImpl=(url,options)=>globalThis.fetch(url,options)}){
  if(!["payai","cdp"].includes(provider))throw Error("unsupported provider");
  if(provider==="cdp" && (!apiKeyId || !apiKeySecret || typeof generateJwt!=="function"))throw Error("CDP authentication not configured");
  const origin=provider==="cdp"?CDP:PAYAI;
  const call=async(operation,body)=>{
    if(!["supported","verify","settle"].includes(operation))throw Error("unsupported operation");
    const method=operation==="supported"?"GET":"POST";
    if(method==="POST" && (!body || body.x402Version!==2 || body.paymentRequirements?.network!=="eip155:8453" || body.paymentRequirements?.amount!=="10000" || body.paymentRequirements?.asset?.toLowerCase()!=="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" || body.paymentRequirements?.scheme!=="exact" || !/^0x[0-9a-f]{40}$/i.test(body.paymentRequirements?.payTo??"") || /^0x0{40}$/i.test(body.paymentRequirements?.payTo??""))) throw Error("unsupported payment requirements");
    const url=new URL(origin+"/"+operation);
    const headers={"Content-Type":"application/json"};
    if(provider==="cdp"){
      try{headers.Authorization="Bearer "+await generateJwt({apiKeyId,apiKeySecret,requestMethod:method,requestHost:url.host,requestPath:url.pathname,expiresIn:120});}
      catch{throw Error("CDP authentication failed");}
    }
    // A single call, no redirect, no retry and no alternate provider.
    // In particular a failed settle is uncertain and MUST be reconciled via the existing journal.
    try{
      const response=await fetchImpl(url.href,{method,headers,redirect:"error",signal:AbortSignal.timeout(25000),...(method==="POST"?{body:JSON.stringify(body)}:{})});
      if(!response.ok)throw Error("upstream rejected");
      return await response.json();
    }catch{throw Error(operation==="settle"?"settlement_uncertain":"facilitator_unavailable");}
  };
  return Object.freeze({provider,supported:()=>call("supported"),verify:body=>call("verify",body),settle:body=>call("settle",body)});
}
