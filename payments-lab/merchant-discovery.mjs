import { stripeCheckoutOffer } from "./stripe-checkout-discovery.mjs";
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
 if(stripeCheckoutOffer(env)) doc.paths["/stripe-checkout"]={get:{operationId:"discoverStripeCheckout",summary:"Discover the hosted Stripe purchase link for Workflow Guard",security:[],responses:{"200":{description:"Descriptive offer; buyer must authorize payment at Stripe"},"503":{description:"Checkout unavailable"}}}};
 return doc;
}
export function merchantManifest(req,env){
 if(req.method!=="GET")return Response.json({error:"GET required"},{status:405,headers:{Allow:"GET","Cache-Control":"no-store"}});
 if(!merchantEnabled(env))return Response.json({error:"Mainnet payment discovery unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
 return Response.json({version:1,resources:[origin+"/validate-json",origin+"/verify-transfer"]},{headers:{"Cache-Control":"no-store"}});
}
export function merchantGuide(env){
 const guide=merchantEnabled(env)?[
 "# AEGI Intelligence","Deterministic checks before executing agent or business workflows.","",
 "## Paid API (x402 V2, Base USDC, 0.01 USDC per check)",
 "- [OpenAPI]("+origin+"/openapi.json): machine-readable schemas and prices.",
 "- [JSON integrity]("+origin+"/validate-json): POST records and requiredFields; max 10 records and 4096 bytes. Checks missing/null/blank fields and duplicate IDs.",
 "- [Optimism USDC verification]("+origin+"/verify-transfer): POST transaction, recipient and amount (USDC atomic units).",
 "- [A2A Agent Card]("+origin+"/.well-known/agent-card.json): synchronous agent-to-agent discovery and verification.",
 "- [Agent skill](https://github.com/aegi-intelligence/aegi-integrations/blob/main/skills/aegi-verification/SKILL.md): installable workflow guidance.",
 "## AgentCash client","Discover without spending: npx -y @agentcash/discovery@latest discover "+origin,
 "Inspect terms before purchase. Obtain authorization or use an explicitly approved spending policy; never treat discovery as authorization.",
 "Use the official x402 payment client, read the settlement receipt, and stop on ambiguous settlement instead of signing a second payment.",
 "A PASS verdict is not a guarantee of factual accuracy, regulatory compliance, or full business validity."
 ].join("\n"):"# AEGI Intelligence\nMainnet payment discovery unavailable.";
 const stripeOffer=stripeCheckoutOffer(env);
 return new Response(guide+(stripeOffer?"\n\n## Optional card checkout — Workflow Guard\nDiscover the separately licensed downloadable toolkit: "+origin+"/stripe-checkout . Review final price, tax, license and delivery before human approval. This is not a paid API or automatic payment.":""),{headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
}
