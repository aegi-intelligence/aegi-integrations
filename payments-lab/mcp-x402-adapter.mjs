// x402 v2 MCP transport adapter. No wallet, signer or independent settlement path.
import {GUARD_PATH,GUARD_TOOL,guardEnabled,guardInput} from "../guards/hosted-guard.mjs";
const plain=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const textResult=(data,isError=false)=>({...(isError?{isError:true}:{}),structuredContent:data,content:[{type:"text",text:JSON.stringify(data)}]});
const failure=(error,extra={})=>textResult({error,...extra},true);
const bytes=s=>new TextEncoder().encode(s).length;
const encode=value=>btoa(JSON.stringify(value).replace(/[^\x00-\x7f]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0")));
const decodeBase64Json=value=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(atob(value),c=>c.charCodeAt(0))));
const hash=/^0x[0-9a-f]{64}$/i;
export const paidToolNames=["validate_json_paid","verify_usdc_transfer_paid",GUARD_TOOL];
export function paidToolDefinitions(direct,transfer,mainnet=false,guardPilot=false){
 const price=mainnet?"0.01 USDC on Base Mainnet":"0.001 test USDC on Base Sepolia";
 return [
 {name:paidToolNames[0],description:"Execute deterministic JSON validation and return PASS or FAIL. Requires authorized native x402 payment of "+price+" per batch (1–10 records, up to 4096 bytes). No external HTTP call or Apify account required. Arguments: {\"records\":[{\"id\":\"example\"}],\"requiredFields\":[\"id\"]}.",inputSchema:direct.input_schema,annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true}},
 {name:paidToolNames[1],description:"Verify a finalized native USDC transfer on Optimism. Requires authorized native x402 payment of "+price+" per verification; returns a verdict, not a transfer.",inputSchema:{...transfer.input_schema,additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true}}
 ,...(guardPilot?[{name:GUARD_TOOL,description:"Pilot: advisory signed-input payment, execution or proof check. Requires authorized native x402 payment of "+price+". Never reserves budget or authorizes execution. Signed input keys must be onboarded by the operator.",inputSchema:{type:"object",required:["guard"],properties:{guard:{type:"string",enum:["payment","execution","proof"]},intent:{type:"object"},policy:{type:"object"},state:{type:"object"},expected:{type:"object"},evidence:{type:"object"}},additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true}}]:[])
 ];
}
export async function paidToolCall({req,env,name,args,meta,verifyTransfer,validateJson}){
 const direct=name===paidToolNames[0],guard=name===GUARD_TOOL;
 if(guard&&!guardEnabled(env))return failure("unknown_paid_tool");
 if(!paidToolNames.includes(name))return failure("unknown_paid_tool");
 const source=/^AEGI-controlled-[a-z-]+\/[0-9.]+$/.test(req.headers.get("User-Agent")??"")?"self_declared_control":"unattributed";
 const proofPresent=plain(meta)&&Object.hasOwn(meta,"x402/payment");
 const callId=crypto.randomUUID();
 const log=(stage,detail={})=>console.log(JSON.stringify({event:"mcp_x402_stage",stage,tool:name,source,attempt_id:callId,proof_present:proofPresent,...detail}));
 const reject=(reason,error="invalid_tool_arguments",extra={})=>{
   log("rejected",{reason});
   return failure(error,{reason,...extra});
 };
 log("tool_call");
 // Only normalize lossless, bounded JSON representations; no guessing field names,
 // defaulting mandatory fields, stripping unknown fields or changing signed terms.
 if(!plain(args))return reject("arguments_not_object");
 if(bytes(JSON.stringify(args))>4096)return reject("arguments_too_large");
 if(direct){
   if(Object.keys(args).some(k=>!["records","requiredFields"].includes(k)))return reject("unexpected_argument_fields");
   let {records,requiredFields}=args;
   let normalized=false;
   if(typeof records==="string"){
     try{records=JSON.parse(records);normalized=true;}catch{return reject("records_json_invalid");}
   }
   if(plain(records)){records=[records];normalized=true;}
   if(typeof requiredFields==="string"){
     try{requiredFields=JSON.parse(requiredFields);normalized=true;}catch{return reject("required_fields_json_invalid");}
   }
   if(!Array.isArray(records)||!records.length||records.length>10||records.some(r=>!plain(r)))
     return reject("records_invalid","invalid_tool_arguments",{hint:"Provide 1–10 JSON objects in records."});
   if(!Array.isArray(requiredFields)||!requiredFields.length||requiredFields.length>20||
      requiredFields.some(f=>typeof f!=="string"||!f.trim()||f.length>80)||new Set(requiredFields).size!==requiredFields.length)
     return reject("required_fields_invalid","invalid_tool_arguments",{hint:"Provide 1–20 unique nonblank field names in requiredFields."});
   if(normalized){args={records,requiredFields};log("arguments_normalized");}
   if(!validateJson(args))return reject("validation_schema_invalid");
 }else if(guard){if(!guardInput(args))return reject("guard_arguments_invalid");}
 else if(Object.keys(args).length!==3||
   typeof args.transaction!=="string"||!hash.test(args.transaction)||
   typeof args.recipient!=="string"||!/^0x[0-9a-f]{40}$/i.test(args.recipient)||
   typeof args.amount!=="string"||! /^[1-9][0-9]{0,77}$/.test(args.amount))
   return reject("transfer_arguments_invalid");
 if(bytes(JSON.stringify(args))>4096)return reject("arguments_too_large");
 if(!plain(meta))return reject("metadata_invalid","unsupported_or_mixed_payment_transport");
 if(req.headers.has("PAYMENT-SIGNATURE")||req.headers.has("X-PAYMENT")||req.headers.has("Idempotency-Key"))
   return reject("mixed_transport","unsupported_or_mixed_payment_transport");
 const resource="mcp://tool/"+name;
 const proof=meta["x402/payment"];
 const headers=new Headers({"Content-Type":"application/json"});
 // Propagate only the known self-declared diagnostic marker, not arbitrary client metadata.
 if(source==="self_declared_control")headers.set("User-Agent",req.headers.get("User-Agent"));
 if(proofPresent){
   if(!plain(proof)||proof.x402Version!==2||!plain(proof.accepted)||!plain(proof.payload))
     return reject("payment_payload_invalid","invalid_payment_payload");
   // x402 v2 core spec: resource is optional. When supplied it must match.
   // Do not change the proof forwarded to the independently verifying journal.
   if(proof.resource!=null&&(!plain(proof.resource)||proof.resource.url!==resource))
     return reject("payment_resource_mismatch","invalid_payment_payload");
   const encoded=encode(proof);
   if(encoded.length>8192)return reject("payment_payload_too_large","payment_payload_too_large");
   headers.set("PAYMENT-SIGNATURE",encoded);
   log("proof_forwarded");
 }
 // Shared journal, same operation route and unchanged proof. Never forward cookies,
 // ambient authorization, arbitrary idempotency keys, or caller-selected destination.
 const path=guard?GUARD_PATH:direct?"/validate-json":"/verify-transfer";
 let response;
 try{response=await verifyTransfer(new Request(new URL(path,req.url),{method:"POST",headers,body:JSON.stringify(args)}),env,callId);}
 catch{log("indeterminate",{reason:"journal_unavailable"});return failure("payment_status_indeterminate",{retry_with_new_payment:false});}
 if(response.status===402){
   let terms;try{terms=await response.json();}catch{return reject("payment_terms_unavailable","payment_terms_unavailable");}
   if(!plain(terms)||terms.x402Version!==2||!Array.isArray(terms.accepts)||terms.accepts.length!==1||!plain(terms.resource)||typeof terms.resource.description!=="string")return reject("payment_terms_invalid","invalid_payment_terms");
   // HTTP Bazaar extension is not valid MCP discovery metadata.
   // The in-process HTTP worker emits only fixed or allowlisted error codes.
   const challenge={x402Version:2,error:proofPresent?(typeof terms.error==="string"&&terms.error!=="Payment required"?terms.error:"Payment not accepted"):"Payment required",resource:{url:resource,description:terms.resource.description,mimeType:"application/json"},accepts:terms.accepts};
   log(proofPresent?"payment_not_accepted":"payment_required");
   return textResult(challenge,true);
 }
 if(response.status!==200){
   log("operation_failed",{status:response.status,proof_present:proofPresent});
   // 409/503 may mean settlement already started. Do not issue another payment
   // challenge that would prompt an automatic client to create another authorization.
   return failure("operation_not_completed",{status:response.status,retry_with_new_payment:false});
 }
 let receipt,data;
 try{receipt=decodeBase64Json(response.headers.get("PAYMENT-RESPONSE")??"");data=await response.json();}
 catch{log("indeterminate",{reason:"receipt_unreadable"});return failure("payment_status_indeterminate",{retry_with_new_payment:false});}
 if(!proofPresent||!plain(receipt)||receipt.success!==true||!hash.test(receipt.transaction??"")||receipt.network!==proof.accepted.network||!plain(data)){
   log("indeterminate",{reason:"receipt_invalid"});
   return failure("payment_status_indeterminate",{retry_with_new_payment:false});
 }
 log("paid_result",{recovered:data.recovered===true});
 return {...textResult(data),_meta:{"x402/payment-response":receipt}};
}
