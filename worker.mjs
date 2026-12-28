import { discoveryTerms, discoveryIntents, rankMatched, searchTags, RANKING_VERSION } from "./payments-lab/discovery-intents.mjs";
import { beacon, BEACON_PATH, BEACON_URL } from "./payments-lab/beacon.mjs";
import { workflowOffer, workflowCandidate } from "./payments-lab/workflow-commercial-discovery.mjs";
import { stripeOffer, stripeCandidate } from "./payments-lab/stripe-b2b-discovery.mjs";
import { GUARD_PATH, guardEnabled } from "./guards/hosted-guard.mjs";
import { pilotPaths,pilotEnabled,pilotOffers,IBAN_PATH,INVOICE_PATH } from "./guards/experimental/public-pilot.mjs";
import { merchantOpenApi, merchantManifest, merchantGuide } from "./payments-lab/merchant-discovery.mjs";
import { agentCard, a2a } from "./payments-lab/a2a-verification.mjs";
import { paidToolNames, paidToolDefinitions, paidToolCall } from "./payments-lab/mcp-x402-adapter.mjs";
import { workerMpp } from "./payments-lab/mpp-worker-route.mjs";
import { verifyTransfer, x402Manifest, qualifyBuyer, directValidation, transferVerification, validateJson, optimismDiagnostic } from "./x402-worker.mjs";
import * as vrpWasmNs from "./vrp/vrp_wasm.wasm";
import vrpCatalog from "./vrp/p03_aegi_catalog_synced.mjs";
import { AegiVrpWorkerPlugin } from "./vrp/integrations/aegi-adapter/vrp-worker-plugin.mjs";
export { AegiPaymentJournal } from "./x402-worker.mjs";
let _vrpPluginPromise = null;
async function handleVrpPilot(req, env) {
 if (!_vrpPluginPromise) {
  _vrpPluginPromise = AegiVrpWorkerPlugin.create(vrpWasmNs, vrpCatalog, null, "vrp-pilot:v1:aegi");
 }
 const plugin = await _vrpPluginPromise;
 return plugin.handleFetch(req, env);
}
const paidExecution={provider:"Apify",actor_id:"4g9GevmQ9U8odHTDq",store_url:"https://apify.com/aegi-intelligence/aegi-data-integrity-checker",mcp_url:"https://mcp.apify.com/?tools=aegi-intelligence/aegi-data-integrity-checker",url:"https://api.apify.com/v2/actors/4g9GevmQ9U8odHTDq/run-sync-get-dataset-items",method:"POST",authentication:"Use your own Apify bearer token directly with api.apify.com. Never send tokens to AEGI Discovery.",budget_parameter:"maxTotalChargeUsd",billing:"Pay per event via customer Apify account; actual charges depend on platform terms, credits and events. Explicit customer authorization required.",input_example:{records:[{id:"example-1"}],requiredFields:["id"],strictMode:false},price_per_verification_usd:0.001,minimum_start_usd:0.00005,documentation:"https://docs.apify.com/api/v2/actor-run-sync-get-dataset-items-post"};
import { privateDashboard } from "./radar/private-dashboard.mjs";
import { dashboard } from "./radar/dashboard.mjs";
const catalog=[{id:"aegi-intelligence/aegi-data-integrity-checker",title:"JSON & AI Agent Data Validator — AEGI",description:"Validate JSON records, AI agent outputs and API responses; detect duplicate IDs, missing fields, invalid types and stale timestamps.",protocol:"mcp",endpoint:"https://mcp.apify.com/?tools=aegi-intelligence/aegi-data-integrity-checker",keywords:"data integrity schema validation workflow validation transaction validation",price_per_record_usd:0.001,minimum_start_usd:0.00005}];
const cryptoService={
 id:"aegi-intelligence/verify-usdc-transfer",title:"Verify an Optimism USDC Transfer — AEGI",
 description:transferVerification.description,protocol:"x402",endpoint:transferVerification.url,
 keywords:"crypto verify verification verify-transfer USDC Optimism transfer refund blockchain payment reconciliation transaction proof hash recipient montant remboursement transfert paiement rapprochement justificatif",
 direct_x402:transferVerification
};
const directService={id:"aegi-intelligence/direct-json-integrity",title:"AEGI JSON integrity gate",description:directValidation.description,protocol:"x402",endpoint:directValidation.url,keywords:"json schema data integrity validation verification missing required fields duplicate ids order invoice crm workflow agent records",direct_x402:directValidation};
const merchantAvailable=env=>env?.AEGI_ENABLE_MAINNET_SETTLEMENT==="1"&&/^0x[0-9a-f]{40}$/i.test(env.AEGI_PROD_RECIPIENT??"")&&!/^0x0{40}$/i.test(env.AEGI_PROD_RECIPIENT);
const purchaseInstructions=env=>{
 const available=merchantAvailable(env);
 return {...paidExecution,legacy_provider_fields_refer_to:"apify",recommended_option:available?"direct_x402":"apify",direct_x402:available?directValidation:null,payment_authorized:false,execution_authorized:false,choose_one:true,
 next_step:available?"Use direct_x402 with an x402-capable client; no AEGI or Apify account required. Obtain unsigned terms and authorize the exact payment before signing. Use Apify only as an alternative before payment starts.":"Direct Mainnet x402 is unavailable; Apify is the authenticated alternative."};
};
const publicDiscoveryPaths=new Set([BEACON_PATH,"/","/health","/catalog","/discover","/match","/execute","/openapi.json","/llms.txt","/robots.txt","/.well-known/aegi-discovery.json","/.well-known/x402.json","/.well-known/x402","/.well-known/agent-card.json","/.well-known/agent.json"]);
const publicCorsHeaders={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, HEAD, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Accept","Access-Control-Max-Age":"600"};
function publicDiscoveryCors(response){const headers=new Headers(response.headers);for(const [k,v] of Object.entries(publicCorsHeaders))headers.set(k,v);return new Response(response.body,{status:response.status,statusText:response.statusText,headers});}
const describeServices=(env)=>[
 ...catalog.map(s=>({...s,search_tags:[...searchTags.json,...searchTags.apify],paid_execution:paidExecution,direct_x402:merchantAvailable(env)?directValidation:null})),...(merchantAvailable(env)?[{...cryptoService,search_tags:searchTags.transfer},{...directService,search_tags:searchTags.json}]:[]),...pilotOffers.filter(o=>pilotEnabled(env,o.path)).map(o=>({
 id:"aegi-intelligence"+o.path,title:o.title,description:o.description,protocol:"x402",endpoint:o.url,direct_x402:o,search_tags:searchTags[o.path===INVOICE_PATH?"invoice":o.path===IBAN_PATH?"iban":o.path==="/transport-guard"?"transport":"settlement"]
 })),{...stripeOffer,search_tags:searchTags.stripe},{...workflowOffer,search_tags:searchTags.local},
 ...(env?.AEGI_ENABLE_FIRST_CONTACT_VRP==="1"?[{id:"aegi-intelligence/first-contact-vrp",title:"AEGI First Contact VRP — Free Personalized Discovery",description:"Free, no-commitment first-contact semantic proposal (compact or detailed), full public catalog discovery, integration roadmap and optional consented Passport.",protocol:"http+mcp+a2a+x402+mpp",endpoint:"https://aegi-integrations.malglaivecyril.workers.dev/vrp/first-contact",mcp_endpoint:"https://aegi-integrations.malglaivecyril.workers.dev/vrp/mcp",agent_card:"https://aegi-integrations.malglaivecyril.workers.dev/vrp/.well-known/agent-card.json",free_first_contact:true,payment_authorized:false,execution_authorized:false}]:[])
];
const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const tokens=discoveryTerms;
const openapi={"openapi":"3.1.0","info":{"title":"AEGI Discovery","version":"0.3.1","description":"Experimental read-only capability matching. Catalog contains curated validation and software offers. No execution, identity verification or payments."},"servers":[{"url":"https://aegi-integrations.malglaivecyril.workers.dev"}],"paths":{"/health":{"get":{"operationId":"health","responses":{"200":{"description":"Service status"}}}},"/catalog":{"get":{"operationId":"catalog","responses":{"200":{"description":"Curated services"}}}},"/discover":{"post":{"operationId":"discover","requestBody":{"required":true,"content":{"application/json":{"schema":{"type":"object","required":["query"],"properties":{"query":{"type":"string","maxLength":1024},"records":{"type":"integer","minimum":1,"maximum":100000000},"max_cost_usd":{"type":"number","minimum":0},"protocols":{"type":"array","items":{"type":"string"}}}},"example":{"query":"JSON validation","records":1000,"max_cost_usd":2}}}},"responses":{"200":{"description":"Candidate results; unverified, no execution authorization"},"400":{"description":"Invalid request"},"413":{"description":"Body too large"}}}},"/match":{"post":{"operationId":"match","requestBody":{"required":true,"content":{"application/json":{"schema":{"type":"object","required":["query"],"properties":{"query":{"type":"string","maxLength":1024},"records":{"type":"integer","minimum":1,"maximum":100000000},"max_cost_usd":{"type":"number","minimum":0},"protocols":{"type":"array","items":{"type":"string"}}}},"example":{"query":"JSON validation","records":1000,"max_cost_usd":2}}}},"responses":{"200":{"description":"Candidate results; unverified, no execution authorization"},"400":{"description":"Invalid request"},"413":{"description":"Body too large"}}}}}};
openapi.info.description="AEGI discovery for direct JSON integrity checks and finalized Optimism USDC transfers. Discovery does not authorize execution or payment.";
openapi.paths["/validate-json"]={post:{operationId:"validateJsonDirect",description:directValidation.description,requestBody:{required:true,content:{"application/json":{schema:directValidation.input_schema,example:directValidation.input_example}}},responses:{"200":{description:"Paid integrity verdict; PAYMENT-RESPONSE contains settlement receipt."},"402":{description:"x402 payment required; PAYMENT-REQUIRED contains payment terms."},"400":{description:"Invalid validation batch"},"409":{description:"Conflicting request or settlement pending review"},"413":{description:"Body too large"},"503":{description:"Service or settlement unavailable"}}}};
openapi.paths["/verify-transfer"]={post:{
 operationId:"verifyUsdcTransfer",description:transferVerification.description,
 requestBody:{required:true,content:{"application/json":{schema:transferVerification.input_schema,example:transferVerification.input_example}}},
 responses:{
  "200":{description:"Verification verdict (confirmed or mismatch); PAYMENT-RESPONSE contains the x402 receipt."},
  "402":{description:"Payment terms in PAYMENT-REQUIRED."},
  "503":{description:"Evidence is unavailable or not finalized, or the service is unavailable."}
 }
}};
const mcpTools=[{name:"get_aegi_beacon",description:"Free public commercial announcement with available AEGI services, price, input schema and authorized x402 purchase guidance. No payment or execution.",inputSchema:{type:"object",properties:{},additionalProperties:false},annotations:{readOnlyHint:true,openWorldHint:false}},{name:"get_transfer_verification",description:"Get AEGI x402 instructions to verify a finalized USDC transfer or refund on Optimism using its transaction hash, recipient and exact amount. Discovery is free; actual verification requires separate payment authorization on Base.",inputSchema:{type:"object",properties:{},additionalProperties:false},annotations:{readOnlyHint:true,openWorldHint:false}},{name:"get_direct_validation",description:"Get AEGI direct paid JSON validation: POST 1–10 records and requiredFields to /validate-json using x402 on Base USDC, fixed 0.01 USDC per batch. No Apify account or token required. Returns instructions only; payment requires explicit authorization and an x402-capable HTTP client.",inputSchema:{type:"object",properties:{},additionalProperties:false},annotations:{readOnlyHint:true,openWorldHint:false}},{
 name:"prepare_json_validation",
 description:"Prepare an immediately usable purchase plan: direct x402 without an AEGI or Apify account for eligible small batches, or authenticated Apify for other needs. Stripe B2B supports self-service Checkout when the live status permits it. Choose one route, inspect payment terms, and obtain authorization before signing.  Send records as a non-empty array of JSON objects and requiredFields as a non-empty array of field names. Example arguments: {\"records\":[{\"id\":\"example-1\"}],\"requiredFields\":[\"id\"]}. Returns eligible native MCP and direct API calls plus an Apify alternative and estimated cost for approval. Does not validate records, send them to Apify, or incur charges.",
 inputSchema:{type:"object",required:["records","requiredFields"],additionalProperties:false,properties:{records:{type:"array",description:"JSON objects to validate. Prefer an array; a single object or JSON-encoded object/array is also normalized.",minItems:1,items:{type:"object"},examples:[[{id:"example-1"}]]},requiredFields:{type:"array",description:"Names of fields that must be present in each record.",minItems:1,items:{type:"string",minLength:1},examples:[["id"]]}}},
 annotations:{readOnlyHint:true,openWorldHint:false}
},{name:"get_paid_execution",description:"Get direct authenticated Apify execution instructions for AEGI data validation. This tool is free and does not execute or charge. Use the returned endpoint with your own Apify account and explicit budget authorization.",inputSchema:{type:"object",properties:{}},annotations:{readOnlyHint:true,openWorldHint:false}},{name:"discover_services",description:"Find candidate services for a functional need in the AEGI curated catalog. Includes hosted validation and local software offers; no execution or payments.",inputSchema:{type:"object",required:["query"],properties:{query:{type:"string",maxLength:1024},records:{type:"integer",minimum:1},max_cost_usd:{type:"number",minimum:0},protocols:{type:"array",items:{type:"string"}}}},annotations:{readOnlyHint:true,openWorldHint:false}},{name:"list_services",description:"List curated service capabilities, endpoints and estimated prices.",inputSchema:{type:"object",properties:{}},annotations:{readOnlyHint:true,openWorldHint:false}}];
function conversion(req,stage,outcome,method,errorCode){
 const ua=req.headers.get("User-Agent")||"";
 const source=/^AEGI-controlled-[a-z-]+\/[0-9.]+$/.test(ua)?"self_declared_control":"unattributed";
 console.log(JSON.stringify({event:"conversion_stage",stage,outcome,...qualifyBuyer(req),source,...(method?{rpc_method:method}:{}),...(errorCode?{error_code:errorCode}:{})}));
}
// MCP browser transport: exact trusted HTTPS origins only, no cookies or wildcard.
const mcpCorsHeaders=["Content-Type","Accept","MCP-Protocol-Version","Mcp-Method","Mcp-Name","Mcp-Session-Id","Last-Event-ID"];
function normalizedMcpOrigin(value){
 if(typeof value!=="string"||value.length>253)return null;
 try{const parsed=new URL(value);return parsed.protocol==="https:"&&parsed.origin===value?value:null;}catch{return null;}
}
async function mcpTransport(req,env,dispatch){
 const origin=req.headers.get("Origin");
 const ownOrigin=new URL(req.url).origin;
 const allowedOrigins=String(env.AEGI_MCP_ALLOWED_ORIGINS??"").split(",").map(s=>normalizedMcpOrigin(s.trim())).filter(Boolean);
 const trusted=origin===null||origin===ownOrigin||allowedOrigins.includes(normalizedMcpOrigin(origin));
 function audit(outcome){
  console.log(JSON.stringify({event:"mcp_origin_check",route:"/mcp",method:["OPTIONS","POST","GET","DELETE"].includes(req.method)?req.method:"other",outcome,origin:normalizedMcpOrigin(origin)??(origin===null?"absent":"invalid")}));
 }
 function cors(response){
  const headers=new Headers(response.headers);
  headers.append("Vary","Origin");
  if(origin!==null&&trusted){
   headers.set("Access-Control-Allow-Origin",origin);
   headers.set("Access-Control-Allow-Methods","POST, OPTIONS");
   headers.set("Access-Control-Allow-Headers",mcpCorsHeaders.join(", "));
  }
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
 }
 if(!trusted){audit("origin_denied");return cors(reply({error:"origin not allowed"},403));}
 if(req.method==="OPTIONS"){
  const requestedMethod=req.headers.get("Access-Control-Request-Method");
  const requestedHeaders=(req.headers.get("Access-Control-Request-Headers")??"").split(",").map(s=>s.trim().toLowerCase()).filter(Boolean);
  if((requestedMethod&&requestedMethod!=="POST")||requestedHeaders.some(h=>!mcpCorsHeaders.some(allowed=>allowed.toLowerCase()===h))){
   audit("preflight_not_allowed");return cors(new Response(null,{status:405,headers:{Allow:"POST, OPTIONS"}}));
  }
  audit("preflight_allowed");
  const response=cors(new Response(null,{status:204,headers:{Allow:"POST, OPTIONS","Cache-Control":"no-store"}}));
  response.headers.append("Vary","Access-Control-Request-Method, Access-Control-Request-Headers");
  return response;
 }
 return cors(await dispatch(req,env));
}
async function mcp(req,env){
 const nativePaid=env.AEGI_ENABLE_MCP_X402==="1";
 if(req.method!=="POST"){conversion(req,"mcp_transport","method_not_allowed");return new Response(null,{status:405,headers:{Allow:"POST, OPTIONS"}});}
 const reader=req.body?.getReader();if(!reader)return reply({error:"body required"},400);
 let size=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>(nativePaid?16384:8192)){await reader.cancel();conversion(req,"mcp_transport","body_too_large");return reply({error:"body too large"},413);}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 let q;try{q=JSON.parse(new TextDecoder().decode(bytes));}catch{return reply({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}},400);}
 const err=(code,message)=>{
  const known=["initialize","ping","tools/list","tools/call","resources/list","resources/templates/list","resources/read","prompts/list","prompts/get","completion/complete","logging/setLevel","notifications/initialized"];
  const method=known.includes(q?.method)||["server/discover","subscriptions/listen","tasks/get","tasks/cancel","roots/list","sampling/createMessage","elicitation/create","notifications/cancelled","notifications/progress"].includes(q?.method)?q.method:"unknown_or_invalid";
  conversion(req,"mcp_protocol","error_"+code,method);return reply({jsonrpc:"2.0",id:q?.id??null,error:{code,message}},(req.headers.get("MCP-Protocol-Version")==="2026-07-28"||q?.params?._meta?.["io.modelcontextprotocol/protocolVersion"]==="2026-07-28")&&code===-32601?404:200);};
 if(!q||q.jsonrpc!=="2.0"||typeof q.method!=="string")return err(-32600,"Invalid request");
 if(q.id===undefined)return new Response(null,{status:202});
 const supported=["2026-07-28","2025-11-25","2025-06-18","2025-03-26"];
 const meta=q.params?._meta===undefined?{}:q.params._meta;
 const version=meta?.["io.modelcontextprotocol/protocolVersion"]??req.headers.get("MCP-Protocol-Version");
 const modern=version==="2026-07-28"||q.method==="server/discover";
 const serverInfo={name:"aegi-discovery",version:"0.4.8"};
 if(modern&&q.method!=="server/discover"){
  const headerVersion=req.headers.get("MCP-Protocol-Version"), headerMethod=req.headers.get("Mcp-Method"), headerName=req.headers.get("Mcp-Name");
  const expectedName=q.method==="tools/call"||q.method==="prompts/get"?q.params?.name:undefined;
  if(headerVersion!=="2026-07-28"||headerMethod!==q.method||(expectedName!==undefined&&headerName!==expectedName)||(meta?.["io.modelcontextprotocol/protocolVersion"]!==undefined&&meta?.["io.modelcontextprotocol/protocolVersion"]!==headerVersion)){
   conversion(req,"mcp_transport","header_mismatch");
   return reply({jsonrpc:"2.0",id:q.id,error:{code:-32600,message:"Missing or inconsistent MCP request headers"}},400);
  }
 }

 if(version&&!supported.includes(version))return reply({jsonrpc:"2.0",id:q.id,error:{code:-32022,message:"Unsupported protocol version",data:{supported,requested:version}}},400);
 if(q.method==="server/discover"){conversion(req,"mcp_discover","success");return reply({jsonrpc:"2.0",id:q.id,result:{resultType:"complete",supportedVersions:supported,capabilities:{tools:{},resources:{},prompts:{}},_meta:{"io.modelcontextprotocol/serverInfo":serverInfo}}});}
 
 const result=(data,errorCode)=>{const stage=q.method==="initialize"?"mcp_initialize":q.method==="tools/list"?"mcp_list":q.method==="tools/call"?(["get_aegi_beacon","get_transfer_verification","get_direct_validation","prepare_json_validation","get_paid_execution","discover_services","list_services","get_transport_settlement_offers","get_iban_integrity_offer","get_invoice_integrity_offer",...paidToolNames].includes(q.params?.name)?q.params.name:"other_tool"):"mcp_other";const paid=paidToolNames.includes(stage);const detail=data.structuredContent;const outcome=paid&&data.isError&&detail?.x402Version===2&&Array.isArray(detail.accepts)?(detail.error==="Payment required"?"payment_required":"payment_not_accepted"):data.isError?"error":"success";conversion(req,stage,outcome,undefined,errorCode);return reply({jsonrpc:"2.0",id:q.id,result:modern?{...data,resultType:"complete",_meta:{...data._meta,"io.modelcontextprotocol/serverInfo":serverInfo}}:data});};
 if(q.method==="initialize")return result({protocolVersion:["2025-03-26","2025-06-18","2025-11-25"].includes(q.params?.protocolVersion)?q.params.protocolVersion:"2025-11-25",capabilities:{tools:{},resources:{},prompts:{}},serverInfo:{name:"aegi-discovery",version:"0.4.8"}});
 if(q.method==="ping")return result({});
 if(q.method==="tools/list"){
 const pilotTools=pilotOffers.some(o=>o.path!==IBAN_PATH&&o.path!==INVOICE_PATH&&pilotEnabled(env,o.path))?[{name:"get_transport_settlement_offers",
 description:"Free discovery of advisory Transport Guard and/or Base USDC Settlement Evidence x402 HTTP pilots, with live availability, schemas and limits. Does not authorize payment.",
 inputSchema:{type:"object",properties:{},additionalProperties:false},annotations:{readOnlyHint:true,openWorldHint:false}}]:[];
 const ibanTools=pilotEnabled(env,IBAN_PATH)?[{name:"get_iban_integrity_offer",description:"Free discovery of private IBAN structure verification via x402 HTTP. Never send IBANs to MCP discovery.",inputSchema:{type:"object",properties:{},additionalProperties:false},annotations:{readOnlyHint:true,openWorldHint:false}}]:[];
 const invoiceTools=pilotEnabled(env,INVOICE_PATH)?[{name:"get_invoice_integrity_offer",description:"Free discovery of Invoice Integrity via x402 HTTP. Never send raw invoice or IBAN data to MCP discovery.",inputSchema:{type:"object",properties:{},additionalProperties:false},annotations:{readOnlyHint:true,openWorldHint:false}}]:[];
 return result({tools:[...mcpTools,...pilotTools,...ibanTools,...invoiceTools,...(nativePaid?paidToolDefinitions(directValidation,transferVerification,env.AEGI_ENABLE_MAINNET_SETTLEMENT==="1",guardEnabled(env)):[])]});
 }
 if(q.method==="resources/list")return result({resources:[]});
 if(q.method==="resources/templates/list")return result({resourceTemplates:[]});
 if(q.method==="prompts/list")return result({prompts:[]});
 if(q.method==="resources/read")return err(-32002,"Resource not found");
 if(q.method==="prompts/get")return err(-32602,"Unknown prompt");
 if(q.method==="tools/call"){
 const name=q.params?.name;
 if(name==="get_aegi_beacon"){const data=beacon(env);return result({content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data});}
 if(nativePaid&&paidToolNames.includes(name))return result(await paidToolCall({req,env,name,args:q.params?.arguments,meta,verifyTransfer,validateJson}));
 if(name==="get_transport_settlement_offers"||name==="get_iban_integrity_offer"||name==="get_invoice_integrity_offer"){
  if(name==="get_invoice_integrity_offer"&&Object.keys(q.params?.arguments??{}).length)return err(-32602,"Discovery takes no invoice data");
  const data={offers:pilotOffers.filter(o=>(name==="get_invoice_integrity_offer"?o.path===INVOICE_PATH:name==="get_iban_integrity_offer"?o.path===IBAN_PATH:o.path!==IBAN_PATH&&o.path!==INVOICE_PATH)&&pilotEnabled(env,o.path)),payment_authorized:false,execution_authorized:false};
  return result({content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data});
 }
 if(name==="get_transfer_verification")return result({content:[{type:"text",text:JSON.stringify(transferVerification)}]});
 if(name==="get_direct_validation"){const data={...directValidation,mainnet_available:merchantAvailable(env),payment_authorized:false,execution_authorized:false};return result({content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data});}
 if(name==="prepare_json_validation"){
  const args=q.params?.arguments??{};
  let {records,requiredFields}=args;
  if(typeof records==="string"){try{records=JSON.parse(records);}catch{/* existing validation rejects invalid JSON */}}
  if(records&&typeof records==="object"&&!Array.isArray(records))records=[records];
  if(!Array.isArray(records)||!records.length||records.some(record=>!record||typeof record!=="object"||Array.isArray(record))){
   return result({isError:true,content:[{type:"text",text:"invalid_records: Put records in a non-empty array of JSON objects. Wrap a single object in an array and parse JSON text before sending it. Retry with arguments shaped like {\"records\":[{\"id\":\"example-1\"}],\"requiredFields\":[\"id\"]}."}]},"invalid_records");
  }
  if(!Array.isArray(requiredFields)||!requiredFields.length||requiredFields.some(field=>typeof field!=="string"||!field.trim())){
   return result({isError:true,content:[{type:"text",text:"invalid_required_fields: Set requiredFields to a non-empty array of field names, for example [\"id\"]. Put it alongside records in the tool arguments and retry."}]},"invalid_required_fields");
  }
  const estimate=(records.length*1000+100)/1000000;
  const budget=Math.ceil(estimate*100)/100;
  const url=new URL(paidExecution.url);
  url.searchParams.set("memory","2048");
  url.searchParams.set(paidExecution.budget_parameter,String(budget));
  const input={records,requiredFields,strictMode:false};
  const directArgs={records,requiredFields};
  const directEligible=Boolean(validateJson(directArgs))&&new TextEncoder().encode(JSON.stringify(directArgs)).length<=4096;
  const directConfigured=directEligible&&merchantAvailable(env);
  const nativeEligible=directConfigured&&nativePaid;
  const nativePlan=nativeEligible?{server_url:new URL("/mcp",req.url).toString(),tool:"validate_json_paid",arguments:directArgs,protocol:"x402",x402Version:2,price_usdc:"0.01",network:"eip155:8453",execution_authorized:false,payment_transport:"MCP tool result challenge; after authorization retry with params._meta[\"x402/payment\"]",receipt:"result._meta[\"x402/payment-response\"]"}:null;
  const purchaseOptions=[
   ...(directConfigured?[{id:"direct_x402",state:"configured",plan_field:"direct_x402",protocol:"x402",transport:"http",network:"eip155:8453",price:{amount:"0.01",currency:"USDC",unit:"completed_validation"},merchant_account_required:false,wallet_required:true,payment_authorized:false},...(nativePlan?[{id:"native_mcp_x402",state:"configured",plan_field:"native_mcp_x402",protocol:"x402",transport:"mcp",network:"eip155:8453",price:{amount:"0.01",currency:"USDC",unit:"completed_validation"},merchant_account_required:false,wallet_required:true,compatible_mcp_client_required:true,payment_authorized:false}]:[])]:[]),
   {id:"apify",state:"requires_provider_account",plan_field:"apify_mcp",protocol:"mcp",provider:"Apify",estimated_cost_usd:estimate,merchant_account_required:false,provider_account_required:true,payment_authorized:false},
   ...(directEligible?[{id:"stripe_b2b",state:"check_live_status",plan_field:"stripe_b2b",automatic_collection_supported:true,execution_authorized:false,payment_authorized:false}]:[])
  ];
  const plan={
   status:"awaiting_approval",execution_authorized:false,payment_authorized:false,
   recommended_option:directConfigured?"direct_x402":"apify",purchase_options:purchaseOptions,
   choose_one:true,legacy_provider_fields_refer_to:"apify",provider:paidExecution.provider,actor_id:paidExecution.actor_id,
   native_mcp_x402:nativePlan,
   stripe_b2b:directEligible?stripeOffer:null,
   direct_x402:directConfigured?{...directValidation,request:{method:"POST",url:directValidation.url,json:directArgs},note:"Direct option supports missing fields and duplicate IDs only; max 4096 bytes, 20 fields. No merchant account or API key. Request unsigned terms first; authorize before signing. Verify the settlement receipt and reconcile uncertainty before retrying."}:null,
   estimated_cost_usd:estimate,estimate_basis:"Two startup events at 2048 MB plus one assumed verification event per record; actual charges may differ.",
   proposed_max_total_charge_usd:budget,
   apify_mcp:{
    server_url:"https://mcp.apify.com/",
    authentication:"Connect the official Apify MCP server with the customer’s Apify account before calling the tool.",
    tool:"call-actor",
    arguments:{actor:paidExecution.actor_id,input,callOptions:{memory:2048,maxTotalChargeUsd:budget},waitSecs:30},
    result:"Use get-actor-run if the run is still in progress. For a successful run, use get-dataset-items with the returned default dataset ID."
   },
   request:{method:paidExecution.method,url:url.toString(),json:input},
   authentication:paidExecution.authentication,
   next_step:directConfigured?"Use direct_x402 with a compatible HTTP client, or native_mcp_x402 if present and supported. Obtain unsigned terms first, then authorize the exact payment before signing. Use one route only. Keep the same request and authorization for recovery; never sign a new payment while settlement is uncertain. If neither transport is supported, choose authenticated Apify only before starting payment. For USD billing, check stripe_b2b.onboarding_steps and complete explicit payer consent before usage.":"Direct Mainnet x402 is unavailable for this input or configuration. Obtain approval for authenticated Apify. For eligible JSON batches, check the Stripe B2B live status and complete payer consent if available."
  };
  return result({content:[{type:"text",text:JSON.stringify(plan)}],structuredContent:plan});
 }
 if(name==="get_paid_execution"){const data=purchaseInstructions(env);return result({content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data});}
 if(name==="list_services")return result({content:[{type:"text",text:JSON.stringify({services:describeServices(env)})}]});
 if(name==="discover_services"){const response=await handle(new Request(new URL("/discover",req.url),{method:"POST",body:JSON.stringify(q.params?.arguments??{}),headers:{"Content-Type":"application/json","User-Agent":req.headers.get("User-Agent")||""}}),env);return result({content:[{type:"text",text:JSON.stringify(await response.json())}],isError:!response.ok});}
 return err(-32602,"Unknown tool");
 }
 return err(-32601,"Method not found");
}
const demandTerms = {
 transfer_verification:["transfer","transfert","refund","remboursement","reconciliation","rapprochement"],
 json_integrity:["json","schema","duplicate","doublon","integrity"],
 iban_integrity:["iban","rib","bban","mod97"],
 transport_guard:["snapshot","stale","obsolete","revision","concurrency"],
 settlement_evidence:["settlement","reglement","nonce","authorizationused"],
 invoice_integrity:["invoice","facture","rechnung","factura","fattura","fatura"],
};
const networkTerms = ["optimism","base","solana","polygon","arbitrum","ethereum","avalanche","linea"];

function recordDiscoveryDemand(terms, results, route, req, intent) {
 const needs=Object.entries(demandTerms).filter(([,words])=>words.some(word=>terms.has(word))).map(([need])=>need);
 for(const [key,flag] of [["iban_integrity",intent?.iban],["transport_guard",intent?.transport],["settlement_evidence",intent?.settlement],["invoice_integrity",intent?.invoice||intent?.uncoveredInvoice],["duplicate_payment",intent?.uncoveredDuplicatePayment],["account_ownership",intent?.uncoveredOwner]])if(flag&&!needs.includes(key))needs.push(key);
 const networks=networkTerms.filter(network=>terms.has(network));
 const transfer=needs.includes("transfer_verification");
 const mentionsOtherNetwork=transfer&&networks.some(network=>network!=="optimism");
 if(results.length&&!mentionsOtherNetwork)return;
 console.log(JSON.stringify({
  event:"discovery_demand",route,
  outcome:results.length?"candidate_found":"no_candidate",
  needs:needs.length?needs:["unclassified"],
  networks,
  coverage_signal:mentionsOtherNetwork?"review_requested_network":"no_candidate",
  source:/^AEGI-controlled-[a-z-]+\/[0-9.]+$/.test(req.headers.get("User-Agent")||"")?"self_declared_control":"unattributed"
 }));
}

async function handle(req,env={}){
 const path=new URL(req.url).pathname;
 if(req.method==="GET"&&path==="/dashboard")return new Response(dashboard,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"}});
 if(req.method==="GET"&&path==="/radar-data"){
 try{const r=await fetch("https://raw.githubusercontent.com/aegi-intelligence/aegi-integrations/main/radar/latest.json",{cf:{cacheTtl:60}});if(!r.ok)return reply({error:"report unavailable"},503);const d=await r.json();if(!d.topics||!d.coverage||!Number.isInteger(d.unique_signals))return reply({error:"invalid report"},503);return reply(d);}catch{return reply({error:"report unavailable"},503);}
 }
 if(req.method==="GET"&&["/market-data","/multimarket-data"].includes(path)){
 const file=path==="/market-data"?"market-latest.json":"multimarket-latest.json";
 try{const r=await fetch("https://raw.githubusercontent.com/aegi-intelligence/aegi-integrations/main/radar/"+file,{cf:{cacheTtl:60}});if(!r.ok)return reply({error:"report unavailable"},503);const d=await r.json();if(!d.timestamp)return reply({error:"invalid report"},503);return reply(d);}catch{return reply({error:"report unavailable"},503);}
 }
 if(req.method==="GET"&&path==="/execute"){conversion(req,"paid_execution_instructions","success");return reply(purchaseInstructions(env));}
 if(path==="/mcp")return mcpTransport(req,env,mcp);
 if(req.method==="GET"&&path===BEACON_PATH)return reply(beacon(env));
 if(req.method==="GET"&&path==="/robots.txt")return new Response("User-agent: *\nAllow: /\nDisallow: /private\nDisallow: /register\n",{headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"public, max-age=3600"}});
 if(req.method==="GET"&&path==="/health")return reply({status:"ok",version:"0.4.8",scope:"public-read-only"});
 if(req.method==="GET"&&(path==="/"||path==="/.well-known/aegi-discovery.json"))return reply({name:"AEGI Discovery",version:"0.4.8",openapi:"/openapi.json",mcp:"/mcp",beacon:BEACON_URL,experimental:true,operations:{catalog:"GET /catalog",discover:"POST /discover",match:"POST /match",register:"disabled",paid_execution:"GET /execute",direct_validation:"POST /validate-json",transfer_verification:"POST /verify-transfer",x402_manifest:"GET /.well-known/x402.json",a2a_agent_card:"GET /.well-known/agent-card.json",a2a_legacy_card:"GET /.well-known/agent.json",agent_guide:"GET /llms.txt",stripe_b2b:stripeOffer,workflow_guard:workflowOffer,...(env?.AEGI_ENABLE_FIRST_CONTACT_VRP==="1"?{first_contact_vrp:{url:"/vrp/first-contact",mcp:"/vrp/mcp",a2a:"/vrp/a2a",agent_card:"/vrp/.well-known/agent-card.json",passport:"/vrp/passport/create",semantic_version:"vrp-sem/1.0",free_first_contact:true,payment_authorized:false,execution_authorized:false}}:{}),...(env.AEGI_ENABLE_MAINNET_SETTLEMENT==="1"&&env.AEGI_ENABLE_MPP==="1"&&env.AEGI_ENABLE_MPP_MAINNET==="1"&&typeof env.MPP_SECRET_KEY==="string"&&new TextEncoder().encode(env.MPP_SECRET_KEY).length>=32&&/^0x[0-9a-f]{40}$/i.test(env.AEGI_PROD_RECIPIENT??"")&&!/^0x0{40}$/i.test(env.AEGI_PROD_RECIPIENT)?{native_mpp_validation:{url:"https://aegi-integrations.malglaivecyril.workers.dev/validate-json-mpp",method:"POST",protocol:"MPP",payment_method:"evm/charge",network:"eip155:8453",price_usdc:"0.01",status:"mainnet_pilot",idempotency:"Reuse a private random 32-byte lowercase hex Idempotency-Key for the same operation across protocols. Reconcile uncertain payments before retrying.",execution_authorized:false}}:{})},verified:false,automatic_payments:false,payment_requires_authorization:true});
 const isGetOrHead=req.method==="GET"||req.method==="HEAD";
 const headOrGet=response=>{if(req.method!=="HEAD")return response;response.body?.cancel();return new Response(null,{status:response.status,statusText:response.statusText,headers:response.headers});};
 if(isGetOrHead&&path==="/openapi.json")return headOrGet(reply(merchantOpenApi(openapi,env)));
 if(path==="/.well-known/x402")return merchantManifest(req,env);
 if(isGetOrHead&&path==="/llms.txt")return headOrGet(merchantGuide(env));
 if(isGetOrHead&&path==="/catalog")return headOrGet(reply({services:describeServices(env)}));
 if(path==="/register")return reply({error:"registration not enabled"},403);
 if(req.method!=="POST"||!["/discover","/match"].includes(path))return reply({error:"unknown route"},404);
 try{
 const reader=req.body?.getReader();if(!reader)return reply({error:"body required"},400);
 let size=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();return reply({error:"body too large"},413);}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 const n=JSON.parse(new TextDecoder().decode(bytes));
 if(!n||typeof n.query!=="string"||n.query.length>1024)throw Error();
 const terms=tokens(n.query);if(!terms.size)throw Error();
 const count=n.records??1,budget=n.max_cost_usd;
 if(!Number.isSafeInteger(count)||count<1||count>100000000)throw Error();
 if(budget!==undefined&&(typeof budget!=="number"||!Number.isFinite(budget)||budget<0))throw Error();
 if(n.protocols!==undefined&&(!Array.isArray(n.protocols)||n.protocols.some(p=>typeof p!=="string")))throw Error();
 const intent=discoveryIntents(terms);
 const affordable=price=>budget===undefined||budget>=price;
 const allowed=protocol=>!n.protocols?.length||n.protocols.includes(protocol);
 const ready=merchantAvailable(env), results=[];
 const add=(service,kind,tier)=>results.push({...service,...rankMatched(terms,kind,tier),verified:false,execution_authorized:false,payment_authorized:false});
 // A candidate requires a supported intent, not just common words such as
 // "validation" or "payment". A specific disabled/over-budget route never
 // silently falls back to an unrelated service.
 if(intent.json){
   const cost=(count*1000+50)/1000000;
   if(allowed("mcp")&&affordable(cost))for(const s of catalog)
     add({id:s.id,protocol:s.protocol,endpoint:s.endpoint,estimated_minimum_usd:cost,paid_execution:paidExecution,
       direct_x402:ready&&count<=10&&affordable(0.01)?directValidation:null},"json",intent.explicitApify?0.93:0.72);
   if(ready&&allowed("x402")&&affordable(0.01)&&count<=10)
     add({id:directService.id,protocol:"x402",endpoint:directService.endpoint,estimated_minimum_usd:0.01,direct_x402:directValidation},"json",0.85);
 }
 if(ready&&intent.transfer&&allowed("x402")&&affordable(0.01)&&count===1)
   add({id:cryptoService.id,protocol:"x402",endpoint:cryptoService.endpoint,estimated_minimum_usd:0.01,direct_x402:transferVerification},"transfer",0.94);
 if(count===1&&allowed("x402")&&affordable(0.01)){
   for(const o of pilotOffers.filter(o=>pilotEnabled(env,o.path))){
     const kind=o.path===INVOICE_PATH?"invoice":o.path===IBAN_PATH?"iban":o.path==="/transport-guard"?"transport":"settlement";
     if(intent[kind])add({id:"aegi-intelligence"+o.path,protocol:"x402",endpoint:o.url,estimated_minimum_usd:0.01,direct_x402:o},kind,kind==="invoice"?0.95:0.94);
   }
 }
 // The existing alternatives remain available, with their own price, protocol,
 // and billing constraints. Explicit software or fiat intent wins over generic JSON.
 if(allowed("https")&&affordable(0.01)&&count<=10&&(intent.json||intent.explicitStripe)){
   const alternative=stripeCandidate(terms,count,budget,n.protocols)[0];
   if(alternative||intent.explicitStripe&&terms.has("stripe")&&terms.has("b2b"))
     add(alternative??{...stripeOffer,estimated_minimum_usd:0.01},"stripe",intent.explicitStripe?0.93:0.62);
 }
 if(allowed("https")&&affordable(49)&&(intent.json||intent.explicitLocal)){
   const alternative=workflowCandidate(terms,budget,n.protocols)[0];
   if(alternative)add(alternative,"local",intent.explicitLocal?0.93:0.58);
 }
 results.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
 conversion(req,path==="/match"?"match":"discover",results.length?"candidate_found":"no_candidate");
 recordDiscoveryDemand(terms,results,path,req,intent);
 return reply(path==="/match"?{match:results[0]??null,ranking_version:RANKING_VERSION}:{candidates:results,ranking_version:RANKING_VERSION});
 }catch{return reply({error:"invalid request"},400);}
}
export default {async fetch(req,env){
 const path=new URL(req.url).pathname;
 if((path==="/vrp"||path.startsWith("/vrp/"))&&env?.AEGI_ENABLE_FIRST_CONTACT_VRP==="1"){const vrpRes=await handleVrpPilot(req,env);if(vrpRes)return vrpRes;}
 if(publicDiscoveryPaths.has(path)&&req.method==="OPTIONS")return new Response(null,{status:204,headers:publicCorsHeaders});
 if(path==="/.well-known/agent-card.json"||path==="/.well-known/agent.json")return publicDiscoveryCors(await agentCard(req,env,path.endsWith("/agent.json")));
 if(path==="/a2a"||path==="/a2a/v0.3")return a2a(req,env,{verifyTransfer,validateJson},path==="/a2a/v0.3");
 if(path==="/validate-json-mpp")return workerMpp(req,env);
 if(path===GUARD_PATH){if(!guardEnabled(env))return reply({error:"unknown route"},404);return verifyTransfer(req,env);}
 if(path==="/verify-transfer"||path==="/validate-json"||pilotPaths.includes(path))return verifyTransfer(req,env);
 if(path==="/private"||path==="/private/cdp-check"||path==="/private/optimism-check")return privateDashboard(req,env,optimismDiagnostic);
 const response=path==="/.well-known/x402.json"?await x402Manifest(req,env):await handle(req,env);
 const routes=[BEACON_PATH,"/","/health","/catalog","/.well-known/aegi-discovery.json","/.well-known/x402.json","/.well-known/x402","/llms.txt","/openapi.json","/discover","/match","/register","/mcp","/dashboard","/radar-data","/market-data","/multimarket-data","/execute"];
 console.log(JSON.stringify({event:"discovery_request",route:routes.includes(path)?path:"other",
 method:["GET","HEAD","POST","OPTIONS"].includes(req.method)?req.method:"other",status:response.status,...qualifyBuyer(req)}));
 return publicDiscoveryPaths.has(path)?publicDiscoveryCors(response):response;
}};


