// Private sandbox HTTP boundary. Not registered in the production Worker.
const hex=/^[0-9a-f]{64}$/;
const reply=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
async function readLimited(request){
 const reader=request.body?.getReader();if(!reader)return "";
 const decoder=new TextDecoder("utf-8",{fatal:true});let raw="",size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return null;}raw+=decoder.decode(value,{stream:true});}return raw+decoder.decode();}
 finally{reader.releaseLock();}
}
export function createSandboxHttpHandler({livemode,executeJson,executeTransfer}){
 if(livemode!==false||typeof executeJson!=="function"||typeof executeTransfer!=="function")throw Error("sandbox configuration required");
 return async request=>{
  const path=new URL(request.url).pathname;
  const execute=path==="/sandbox/stripe/validate-json"?executeJson:path==="/sandbox/stripe/verify-transfer"?executeTransfer:null;
  if(!execute)return reply(404,{error:"not found"});
  if(request.method!=="POST")return reply(405,{error:"POST required"});
  const auth=request.headers.get("authorization")??"";
  if(!/^Bearer [A-Za-z0-9_-]{32,256}$/.test(auth))return reply(401,{error:"authorization required"});
  if(["payment-signature","x-payment","payment-response","aegi-payment-protocol","payment-authorization"].some(k=>request.headers.has(k)))return reply(400,{error:"mixed payment protocols rejected"});
  if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return reply(415,{error:"JSON required"});
  const key=request.headers.get("idempotency-key")??"";
  if(!hex.test(key))return reply(400,{error:"idempotency key required"});
  try{
   const raw=await readLimited(request);
   if(raw===null)return reply(413,{error:"body too large"});
   const result=await execute({token:auth.slice(7),key,raw,channel:"stripe",paymentProofPresent:false});
   return reply(result.status,result.body);
  }catch{return reply(503,{error:"sandbox temporarily unavailable"});}
 };
}
