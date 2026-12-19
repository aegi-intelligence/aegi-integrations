import { nativeMppBridge } from "./mpp-journal-bridge.mjs";
const cors={
  "Access-Control-Allow-Origin":"*",
  "Access-Control-Expose-Headers":"WWW-Authenticate, Payment-Receipt, AEGI-Discovery-Only"
};
function wrap(response){
  const headers=new Headers(response.headers);
  for(const [k,v] of Object.entries(cors))headers.set(k,v);
  headers.set("Cache-Control","private, no-store");
  return new Response(response.body,{status:response.status,headers});
}
function reply(status,data){return wrap(Response.json(data,{status}));}
// The independent mainnet MPP flag is deliberately off in all checked-in configurations.
// No secret is read from the caller; no alternate settlement path.
export async function workerMpp(request,env){
  const live=env.AEGI_ENABLE_MAINNET_SETTLEMENT==="1";
  if(env.AEGI_ENABLE_MPP!=="1"||(live&&env.AEGI_ENABLE_MPP_MAINNET!=="1"))
    return reply(503,{error:"MPP not enabled"});
  if(request.method==="OPTIONS")return wrap(new Response(null,{status:204,headers:{
    "Access-Control-Allow-Methods":"POST, OPTIONS",
    "Access-Control-Allow-Headers":"Authorization, Content-Type, Idempotency-Key",
    "Access-Control-Max-Age":"300"
  }}));
  const recipient=live?env.AEGI_PROD_RECIPIENT:env.AEGI_TEST_RECIPIENT;
  const network=live?"eip155:8453":"eip155:84532";
  const attempt=crypto.randomUUID();
  const log=(status)=>console.log(JSON.stringify({event:"mpp_request_finished",route:"/validate-json-mpp",
    attempt_id:attempt,network,status,credential_present:request.headers.has("Authorization")}));
  try{
    const response=await nativeMppBridge(request,{enabled:true,recipient,network,
      secretKey:env.MPP_SECRET_KEY,attemptId:attempt,
      journal:{fetch:internal=>env.AEGI_PAYMENT_JOURNAL.getByName(network).fetch(internal)}});
    log(response.status);
    return wrap(response);
  }catch{log(503);return reply(503,{status:"indeterminate",reason:"Reconcile before retrying"});}
}
