import { workflowOffer, workflowGuide } from "./workflow-commercial-discovery.mjs";
import { stripeOffer } from "./stripe-b2b-discovery.mjs";
import { pilotEnabled,pilotOffers,IBAN_PATH,INVOICE_PATH } from "../guards/experimental/public-pilot.mjs";
// Merchant discovery only. No signing, payment execution or new payment requirements.
const origin="https://aegi-integrations.malglaivecyril.workers.dev";
export function merchantEnabled(env={}){
 return env.AEGI_ENABLE_MAINNET_SETTLEMENT==="1" && /^0x[0-9a-f]{40}$/i.test(env.AEGI_PROD_RECIPIENT??"") && !/^0x0{40}$/i.test(env.AEGI_PROD_RECIPIENT);
}
const hash={type:"string",pattern:"^0x[0-9a-fA-F]{64}$"};
const verificationId={type:"string",pattern:"^[0-9a-f]{64}$"};
const jsonOutput={type:"object",required:["status","validator","records_checked","issue_count","issues","verification_id"],properties:{
 status:{type:"string",enum:["PASS","FAIL"]},validator:{type:"string",const:"aegi-json-integrity-v1"},records_checked:{type:"integer",minimum:1,maximum:10},issue_count:{type:"integer",minimum:0},
 issues:{type:"array",items:{type:"object",properties:{code:{type:"string",enum:["required_field_empty","duplicate_id"]},record_index:{type:"integer"},field_index:{type:"integer"},first_record_index:{type:"integer"}},required:["code","record_index"]}},
 verification_id:verificationId,recovered:{type:"boolean"}}};
const transferOutput={type:"object",required:["status","transaction","block","finalized_height","verification_id"],properties:{
 status:{type:"string",enum:["confirmed","mismatch"]},transaction:hash,block:{type:"integer"},finalized_height:{type:"integer"},matching_event:{type:"string"},matching_events:{type:"integer"},reason:{type:"string"},verification_id:verificationId,recovered:{type:"boolean"}}};
export function merchantOpenApi(base,env){
 const doc=structuredClone(base);
 doc["x-aegi-stripe-b2b"]=stripeOffer;
 doc["x-aegi-workflow-guard"]=workflowOffer;
doc.info.contact = {
  name: "AEGI Intelligence",
  email: "aegi.intelligence@proton.me",
  url: "https://github.com/aegi-intelligence/aegi-integrations/issues"
}; for(const path of ["/health","/catalog","/discover","/match"]){for(const verb of ["get","post"]){const op=doc.paths[path]?.[verb];if(op)op.security=[];}}
 doc.info.title="AEGI Intelligence — Data and Transfer Verification";
 doc.info.description="Deterministic pre-execution verification tools for AI agents, automation and reconciliation. Free discovery; paid validation via x402 when enabled.";
 doc.info["x-guidance"]=merchantEnabled(env)?"Before executing an order, invoice or agent workflow, use POST /validate-json to check required fields and duplicate IDs for up to 10 records (4096 bytes). For a finalized Optimism USDC transfer use POST /verify-transfer with transaction hash, recipient and amount in atomic units. Each check costs 0.01 USDC on Base via x402 V2. Obtain payment authorization; reuse the same request and signed authorization or private random idempotency key on retry. Do not retry with a new payment while settlement is uncertain. PASS is limited to the documented checks and is not a guarantee of data truth.": "Mainnet payment discovery is unavailable in this environment.";
 const definitions=[["/validate-json","Check required JSON fields and duplicate IDs",["Validation","JSON","Agent workflows"],jsonOutput,{status:"PASS",validator:"aegi-json-integrity-v1",records_checked:2,issue_count:0,issues:[],verification_id:"a".repeat(64)}],
 ["/verify-transfer","Verify a finalized Optimism USDC transfer",["Verification","USDC","Reconciliation"],transferOutput,{status:"confirmed",matching_event:"0x0",transaction:"0x"+"1".repeat(64),block:123456789,finalized_height:123456999,verification_id:"a".repeat(64)}]];
 for(const [path,summary,tags,schema,example] of definitions){
  if(!merchantEnabled(env)){delete doc.paths[path];continue;}
  const op=doc.paths[path].post;
  op.summary=summary;op.tags=tags;
  op["x-payment-info"]={protocols:[{x402:{}}],price:{mode:"fixed",currency:"USD",amount:"0.01"}};
  op.responses["200"].content={"application/json":{schema,example}};
  op.responses["402"].headers={"PAYMENT-REQUIRED":{description:"Base64 encoded x402 V2 payment requirements",schema:{type:"string"}}};
  op.responses["200"].headers={"PAYMENT-RESPONSE":{description:"Base64 encoded settlement receipt",schema:{type:"string"}}};
 }
 for(const o of pilotOffers.filter(o=>pilotEnabled(env,o.path))){
  doc.paths[o.path]={post:{operationId:o.path==="/transport-guard"?"transportGuard":o.path===IBAN_PATH?"validateIbanIntegrity":o.path===INVOICE_PATH?"validateInvoiceIntegrity":"settlementEvidence",
   summary:o.title,description:o.description,tags:["Experimental","Verification"],security:[],
   "x-payment-info":{protocols:[{x402:{}}],price:{mode:"fixed",currency:"USD",amount:"0.01"}},
   requestBody:{required:true,content:{"application/json":{schema:o.input_schema,example:o.input_example}}},
   responses:{"200":{description:"Conclusive advisory check; separate payment receipt in PAYMENT-RESPONSE",
     headers:{"PAYMENT-RESPONSE":{schema:{type:"string"}}},content:{"application/json":{schema:{type:"object"},example:o.output_example}}},
     "400":{description:"Invalid input, not charged"},"402":{description:"Explicit x402 authorization required",headers:{"PAYMENT-REQUIRED":{schema:{type:"string"}}}},
     "409":{description:"Conflict or pending settlement; recover original request, do not pay again"},
     ...([IBAN_PATH,INVOICE_PATH].includes(o.path)?{"413":{description:o.path===INVOICE_PATH?"Body exceeds 32768 bytes, not charged":"Body exceeds 512 bytes, not charged"},"415":{description:"JSON Content-Type required, not charged"},"422":{description:"Unsupported IBAN country, not charged"}}:{}),
     "503":{description:"Indeterminate or unavailable; reconcile existing payment if any"}}}};
 }
 // Advertise MPP only when the existing live route is configured; never expose secrets.
 if(merchantEnabled(env)&&env.AEGI_ENABLE_MPP==="1"&&env.AEGI_ENABLE_MPP_MAINNET==="1"&&
    typeof env.MPP_SECRET_KEY==="string"&&new TextEncoder().encode(env.MPP_SECRET_KEY).length>=32&&doc.paths["/validate-json"]?.post){
  const op=structuredClone(doc.paths["/validate-json"].post);
  const currency="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  op.operationId="validateJsonMpp";op.summary="Check JSON integrity via native MPP";
  op.description="Native MPP EVM charge on Base Mainnet, 0.01 USDC per batch. For a real purchase generate a private random 32-byte lowercase hex Idempotency-Key before the first POST and preserve it with the same JSON input on retry. An unsigned probe without this header is discovery only: do not sign its challenge. Obtain payment authorization; never switch rails while settlement is uncertain.";
  op.parameters=[{name:"Idempotency-Key",in:"header",required:true,description:"Private random 32-byte lowercase hex key; generate locally for each new operation and reuse for retry. Do not log or disclose it.",schema:{type:"string",pattern:"^[0-9a-f]{64}$"}}];
  op["x-payment-info"]={protocols:[{mpp:{method:"evm",intent:"charge",currency}}],price:{mode:"fixed",currency:"USD",amount:"0.01"},offers:[{method:"evm",intent:"charge",currency,amount:"10000"}]};
  op.responses["402"]={description:"MPP Payment Required. Without an Idempotency-Key, the unsigned probe is discovery only and cannot be used to settle.",headers:{"WWW-Authenticate":{description:"Native MPP Payment challenge",schema:{type:"string"}},"AEGI-Discovery-Only":{description:"When 1, obtain a fresh operational challenge before signing",schema:{type:"string"}}}};
  op.responses["200"].headers={"Payment-Receipt":{description:"Native MPP settlement receipt",schema:{type:"string"}}};
  doc.paths["/validate-json-mpp"]={post:op};
  doc.info.description+=" Native MPP is available as a controlled Mainnet pilot.";
  doc.info["x-guidance"]+=" For MPP use POST /validate-json-mpp with a private random 32-byte lowercase hex Idempotency-Key, created before the first request. Never pay a discovery-only challenge.";
 }
 if(env?.AEGI_ENABLE_FIRST_CONTACT_VRP==="1"){
  doc.paths["/vrp/first-contact"]={post:{operationId:"firstContactVrp",summary:"Free personalized commercial discovery (First Contact VRP)",description:"Free, no-commitment semantic proposal (vrp-sem/1.0, compact or detailed) covering public AEGI assets and integration roadmap. Accepting relation never authorizes payment.",tags:["Discovery","VRP"],security:[],requestBody:{required:false,content:{"application/json":{schema:{type:"object",properties:{agent_id:{type:"string"},needs:{type:"array",items:{type:"string"}},detail_mode:{type:"string",enum:["compact","detailed"]}}}}}},responses:{"200":{description:"Free semantic proposal; no payment required."},"409":{description:"Replay nonce detected."},"410":{description:"Consent revoked (opted out)."},"503":{description:"VRP Kill-Switch active."}}}};
 }
 return doc;
}
export function merchantManifest(req,env){
 if(req.method!=="GET")return Response.json({error:"GET required"},{status:405,headers:{Allow:"GET","Cache-Control":"no-store"}});
 if(!merchantEnabled(env))return Response.json({error:"Mainnet payment discovery unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
 return Response.json({version:1,resources:[origin+"/validate-json",origin+"/verify-transfer",...pilotOffers.filter(o=>pilotEnabled(env,o.path)).map(o=>o.url)]},{headers:{"Cache-Control":"no-store"}});
}
export function merchantGuide(env){
 const guide=(merchantEnabled(env)?[
 "# AEGI Intelligence","Deterministic checks before executing agent or business workflows.","",
 "## Paid API (x402 V2, Base USDC, 0.01 USDC per check)",
 "- [OpenAPI]("+origin+"/openapi.json): machine-readable schemas and prices.",
 "- [JSON integrity]("+origin+"/validate-json): POST records and requiredFields; max 10 records and 4096 bytes. Checks missing/null/blank fields and duplicate IDs.",
 "- [Optimism USDC verification]("+origin+"/verify-transfer): POST transaction, recipient and amount (USDC atomic units).",
 "- [A2A Agent Card]("+origin+"/.well-known/agent-card.json): synchronous agent-to-agent discovery and verification.",
 "- [Agent skill](https://github.com/aegi-intelligence/aegi-integrations/blob/main/skills/aegi-verification/SKILL.md): installable workflow guidance.",
 "## AgentCash client","Discover without spending: npx -y @agentcash/discovery@latest discover "+origin,
 "GET or HEAD on either paid endpoint returns discovery-only payment terms; HEAD has no body. Submit a valid POST input before authorizing payment. Inspect terms before purchase. Obtain authorization or use an explicitly approved spending policy; never treat discovery as authorization.",
 "Use the official x402 payment client, read the settlement receipt, and stop on ambiguous settlement instead of signing a second payment.",
 "A PASS verdict is not a guarantee of factual accuracy, regulatory compliance, or full business validity."
 ].join("\n"):"# AEGI Intelligence\nMainnet payment discovery unavailable.")+"\n\n## Stripe B2B — USD billing, no crypto wallet\n"+stripeOffer.description+"\nStatus: "+stripeOffer.endpoint+"\nTerms: "+stripeOffer.onboarding_steps.terms.url+"\nIf checkout_enabled is true, POST to "+stripeOffer.onboarding_steps.prepare.url+", then "+stripeOffer.onboarding_steps.setup.url+". Complete the returned Stripe Checkout URL and POST the session to "+stripeOffer.onboarding_steps.confirm.url+" with the same private caller token.\nSupport: "+stripeOffer.onboarding+"\nPrice: USD 0.01 per completed validation; applicable taxes may apply. Discovery is free and does not authorize payment.\n";
 const pilots=pilotOffers.filter(o=>pilotEnabled(env,o.path)).map(o=>"\n- "+o.title+": "+o.url+" — "+o.description).join("");
 const vrpGuide=env?.AEGI_ENABLE_FIRST_CONTACT_VRP==="1"?"\n## First Contact VRP — Free Personalized Discovery & Roadmap\n- HTTP: POST "+origin+"/vrp/first-contact (compact by default, ?detail=detailed on demand)\n- MCP: POST "+origin+"/vrp/mcp (tool: vrp_first_contact)\n- A2A Agent Card: GET "+origin+"/vrp/.well-known/agent-card.json\nFree, no commitment, no obligation to purchase; accepting relation never authorizes payment.\n":"";
 return new Response(guide+(pilots?"\n\n## Experimental paid checks"+pilots:"")+workflowGuide+vrpGuide+"\n## AEGI BEACON — public service announcement\n"+origin+"/.well-known/aegi-beacon.json\nFree discovery; optional relay only; live payment terms require buyer authorization.\n",{headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
}


