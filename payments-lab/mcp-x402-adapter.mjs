// x402 v2 MCP transport adapter. No wallet, signer or independent settlement path.
const plain=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const textResult=(data,isError=false)=>({...(isError?{isError:true}:{}),structuredContent:data,content:[{type:"text",text:JSON.stringify(data)}]});
const failure=(error,extra={})=>textResult({error,...extra},true);
const bytes=s=>new TextEncoder().encode(s).length;
const encode=value=>btoa(JSON.stringify(value).replace(/[^\x00-\x7f]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0")));
const hash=/^0x[0-9a-f]{64}$/i;
export const paidToolNames=["validate_json_paid","verify_usdc_transfer_paid"];
export function paidToolDefinitions(direct,transfer,mainnet=false){
 const price=mainnet?"0.01 USDC on Base Mainnet":"0.001 test USDC on Base Sepolia";
 return [
 {name:paidToolNames[0],description:"Execute deterministic JSON validation and return PASS or FAIL. Requires authorized native x402 payment of "+price+" per batch (1–10 records, up to 4096 bytes). No external HTTP call or Apify account required.",inputSchema:direct.input_schema,annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true}},
 {name:paidToolNames[1],description:"Verify a finalized native USDC transfer on Optimism. Requires authorized native x402 payment of "+price+" per verification; returns a verdict, not a transfer.",inputSchema:{...transfer.input_schema,additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true}}
 ];
}
export async function paidToolCall({req,env,name,args,meta,verifyTransfer,validateJson}){
 const direct=name===paidToolNames[0];
 if(!paidToolNames.includes(name))return failure("unknown_paid_tool");
 const log=(stage,detail={})=>console.log(JSON.stringify({event:"mcp_x402_stage",stage,tool:name,...detail}));
 const valid=plain(args)&&(direct?Boolean(validateJson(args)):Object.keys(args).length===3&&
   hash.test(args.transaction??"")&&typeof args.transaction==="string"&&typeof args.recipient==="string"&&/^0x[0-9a-f]{40}$/i.test(args.recipient)&&typeof args.amount==="string"&&/^[1-9][0-9]{0,77}$/.test(args.amount));
 if(!valid||bytes(JSON.stringify(args))>4096)return failure("invalid_tool_arguments");
 if(!plain(meta)||req.headers.has("PAYMENT-SIGNATURE")||req.headers.has("X-PAYMENT")||req.headers.has("Idempotency-Key"))return failure("unsupported_or_mixed_payment_transport");
 const resource="mcp://tool/"+name;
 const proofPresent=Object.hasOwn(meta,"x402/payment");
 const proof=meta["x402/payment"];
 const headers=new Headers({"Content-Type":"application/json"});
 if(proofPresent){
   if(!plain(proof)||proof.x402Version!==2||proof.resource?.url!==resource||!plain(proof.accepted)||!plain(proof.payload))return failure("invalid_payment_payload");
   const encoded=encode(proof);
   if(encoded.length>8192)return failure("payment_payload_too_large");
   headers.set("PAYMENT-SIGNATURE",encoded);
 }
 log("tool_call",{proof_present:proofPresent});
 // Shared journal, same operation route and unchanged proof. Never forward cookies,
 // ambient authorization, arbitrary idempotency keys, or caller-selected destination.
 const path=direct?"/validate-json":"/verify-transfer";
 let response;
 try{response=await verifyTransfer(new Request(new URL(path,req.url),{method:"POST",headers,body:JSON.stringify(args)}),env);}
 catch{log("indeterminate");return failure("payment_status_indeterminate",{retry_with_new_payment:false});}
 if(response.status===402){
   let terms;try{terms=await response.json();}catch{return failure("payment_terms_unavailable");}
   if(terms.x402Version!==2||!Array.isArray(terms.accepts)||terms.accepts.length!==1)return failure("invalid_payment_terms");
   // HTTP Bazaar extension is not valid MCP discovery metadata.
   const challenge={x402Version:2,error:proofPresent?"Payment not accepted":"Payment required",resource:{url:resource,description:terms.resource.description,mimeType:"application/json"},accepts:terms.accepts};
   log("payment_required",{proof_present:proofPresent});
   return textResult(challenge,true);
 }
 if(response.status!==200){
   log("operation_failed",{status:response.status,proof_present:proofPresent});
   // 409/503 may mean settlement already started. Do not issue another payment
   // challenge that would prompt an automatic client to create another authorization.
   return failure("operation_not_completed",{status:response.status,retry_with_new_payment:false});
 }
 let receipt,data;
 try{receipt=JSON.parse(atob(response.headers.get("PAYMENT-RESPONSE")??""));data=await response.json();}
 catch{return failure("payment_status_indeterminate",{retry_with_new_payment:false});}
 if(!proofPresent||receipt.success!==true||!hash.test(receipt.transaction??"")||receipt.network!==proof.accepted.network||!plain(data))
   return failure("payment_status_indeterminate",{retry_with_new_payment:false});
 log("paid_result",{recovered:data.recovered===true});
 return {...textResult(data),_meta:{"x402/payment-response":receipt}};
}
