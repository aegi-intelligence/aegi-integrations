import { workflowOffer } from "./workflow-commercial-discovery.mjs";
import { stripeOffer } from "./stripe-b2b-discovery.mjs";
// A2A synchronous verification adapter; delegates all payments to the existing journal.
const ORIGIN="https://aegi-integrations.malglaivecyril.workers.dev";
const MAX=16384;
const hash=/^0x[0-9a-f]{64}$/i, address=/^0x[0-9a-f]{40}$/i;
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).every(k=>keys.includes(k));
const configured=e=>e?.AEGI_ENABLE_MAINNET_SETTLEMENT==="1"&&address.test(e.AEGI_PROD_RECIPIENT??"")&&!/^0x0{40}$/i.test(e.AEGI_PROD_RECIPIENT);
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const json=(body,status=200,extra={})=>Response.json(body,{status,headers:{...headers,...extra}});
const skills=[
 {id:"validate-json",name:"JSON integrity gate",description:"Paid deterministic check of missing/null/blank required fields and duplicate IDs, up to 10 records, 4096 bytes. Send one structured data part with operation validate-json and input {records,requiredFields}. 0.01 USDC on Base via x402. PASS is not a guarantee of factual accuracy.",tags:["json","validation","data-integrity","pre-execution","x402"],examples:['{"operation":"validate-json","input":{"records":[{"id":"order-1"}],"requiredFields":["id"]}}'],inputModes:["application/json"],outputModes:["application/json"]},
 {id:"verify-transfer",name:"Finalized USDC transfer verification",description:"Paid verification of a finalized Optimism USDC transfer against transaction, recipient and amount in atomic units. Send one structured data part with operation verify-transfer and input {transaction,recipient,amount}. Payment is 0.01 USDC on Base, not Optimism.",tags:["USDC","Optimism","verification","reconciliation","x402"],examples:['{"operation":"verify-transfer","input":{"transaction":"0x...","recipient":"0x...","amount":"1000000"}}'],inputModes:["application/json"],outputModes:["application/json"]}
];
const discovery={id:"discover-verification",name:"Verification service discovery",description:"Free synchronous service guidance. No verification or payment is executed. Send a text message to obtain available operations and payment instructions.",tags:["discovery","verification"],examples:["What can you verify?"],inputModes:["text/plain"],outputModes:["text/plain","application/json"]};
const vrpSkill={id:"first-contact-vrp",name:"First Contact VRP commercial discovery",description:"Free, no-commitment personalized semantic proposal (vrp-sem/1.0, compact or detailed) and integration roadmap via /vrp/first-contact, /vrp/mcp or /vrp/.well-known/agent-card.json. Never authorizes payment.",tags:["discovery","vrp","free","roadmap"],examples:['{"agent_id":"peer-agent","needs":["verification","proof"],"detail_mode":"compact"}'],inputModes:["application/json"],outputModes:["application/json"]};
export function agentCard(req,env,legacy=false){
 if(req.method!=="GET")return json({error:"GET required"},405,{Allow:"GET"});
 const vrpEnabled=env?.AEGI_ENABLE_FIRST_CONTACT_VRP==="1";
 const common={name:"AEGI Intelligence",description:"Deterministic pre-execution verification for agent workflows. Public commercial announcement: https://aegi-integrations.malglaivecyril.workers.dev/.well-known/aegi-beacon.json. Free discovery; explicit structured paid checks use x402 V2 when mainnet is enabled. Stripe B2B USD billing supports self-service Checkout without prior invitation when enabled; check live status: "+stripeOffer.endpoint+"; terms: "+stripeOffer.onboarding_steps.terms.url+"; support: "+stripeOffer.onboarding+". Explicit bounded payer consent precedes usage; no automatic renewal. Local Workflow Guard software: USD 49 one-time, Stripe "+workflowOffer.purchase_options[0].url+" or Gumroad "+workflowOffer.purchase_options[1].url+"; explicit customer approval required.",version:"1.0.0",provider:{organization:"AEGI Intelligence",url:ORIGIN},documentationUrl:ORIGIN+"/openapi.json",capabilities:{streaming:false,pushNotifications:false,...(configured(env)?{extensions:[{uri:"https://a2a-registry.org/extensions/registry/v1",description:"Discoverable inbound x402 payment capabilities; live PAYMENT-REQUIRED terms govern paid verification.",required:false,params:{payment:{model:"freemium",protocols:["x402"],direction:"inbound",rails:[{network:"base",token:"USDC",type:"stablecoin",protocol:"x402"}]}}}]}:{})},defaultInputModes:["text/plain","application/json"],defaultOutputModes:["text/plain","application/json"],skills:[discovery,...(vrpEnabled?[vrpSkill]:[]),...(configured(env)?skills:[])]};
 return json(legacy?{...common,protocolVersion:"0.3.0",url:ORIGIN+"/a2a/v0.3",preferredTransport:"JSONRPC",supportsAuthenticatedExtendedCard:false}:{...common,supportedInterfaces:[{url:ORIGIN+"/a2a",protocolBinding:"JSONRPC",protocolVersion:"1.0"}]});
}
async function readBounded(req){
 const reader=req.body?.getReader();if(!reader)throw Error("missing body");
 const parts=[];let size=0;
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX){await reader.cancel();throw RangeError("body too large");}parts.push(value);}
 const data=new Uint8Array(size);let offset=0;for(const p of parts){data.set(p,offset);offset+=p.length;}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
}
const error=(id,code,message,status=200)=>json({jsonrpc:"2.0",id,error:{code,message}},status);
const message=(id,legacy,data,contextId,extra={})=>{
 const parts=legacy?[{kind:"text",text:data.text},{kind:"data",data:data.payload}]:[{text:data.text,mediaType:"text/plain"},{data:data.payload,mediaType:"application/json"}];
 const result={messageId:crypto.randomUUID(),contextId:contextId||crypto.randomUUID(),role:legacy?"agent":"ROLE_AGENT",parts,...(legacy?{kind:"message"}:{})};
 return json({jsonrpc:"2.0",id,result:legacy?result:{message:result}},200,extra);
};
function validTransfer(x){return exact(x,["transaction","recipient","amount"])&&typeof x.transaction==="string"&&hash.test(x.transaction)&&typeof x.recipient==="string"&&address.test(x.recipient)&&typeof x.amount==="string"&&/^[1-9][0-9]{0,77}$/.test(x.amount);}
export async function a2a(req,env,{verifyTransfer,validateJson},legacy=false){
 if(req.method!=="POST")return json({error:"POST required"},405,{Allow:"POST"});
 const version=req.headers.get("A2A-Version");
 if(version&&!(legacy?["0.3","0.3.0"]:["1.0","1.0.1"]).includes(version))return error(null,-32600,"Unsupported A2A version",400);
 if(!/^application\/(?:json|a2a\+json)(?:\s*;|$)/i.test(req.headers.get("Content-Type")??""))return error(null,-32600,"JSON required",415);
 let q;try{q=await readBounded(req);}catch(e){return error(null,-32700,e instanceof RangeError?"Request too large":"Parse error",e instanceof RangeError?413:400);}
 if(!object(q)||q.jsonrpc!=="2.0"||!["string","number"].includes(typeof q.id)||typeof q.method!=="string")return error(null,-32600,"Invalid request",400);
 const id=q.id;
 if(q.method===(legacy?"tasks/get":"GetTask")||q.method===(legacy?"tasks/cancel":"CancelTask"))return error(id,-32001,"Task not found");
 if(!legacy&&q.method==="ListTasks")return json({jsonrpc:"2.0",id,result:{tasks:[],nextPageToken:"",pageSize:0,totalSize:0}});
 if(q.method!==(legacy?"message/send":"SendMessage"))return error(id,-32601,"Method not found");
 const m=q.params?.message;
 if(!object(m)||typeof m.messageId!=="string"||!m.messageId||m.messageId.length>256||m.role!==(legacy?"user":"ROLE_USER")||(legacy&&m.kind!=="message")||
 !Array.isArray(m.parts)||m.parts.length!==1||m.taskId|| (m.contextId!==undefined&&(typeof m.contextId!=="string"||m.contextId.length>256)))return error(id,-32602,"One synchronous message part required");
 const part=m.parts[0];if(!object(part))return error(id,-32602,"Invalid part");
 const signed=req.headers.has("PAYMENT-SIGNATURE")||req.headers.has("X-PAYMENT");
 const isText=typeof part.text==="string"&&(legacy?part.kind==="text":!Object.hasOwn(part,"data"));
 if(isText){
  if(signed)return error(id,-32602,"Payment not accepted for free discovery",400);
  const available=configured(env);
  return message(id,legacy,{text:available?"AEGI provides JSON integrity and finalized Optimism USDC transfer checks. Send one structured data part to request a paid check. No operation has been executed.":"Mainnet paid checks are unavailable in this environment.",payload:{status:"discovery",execution_authorized:false,stripe_b2b:stripeOffer,workflow_guard:workflowOffer,paid_checks_available:available,price_usdc:available?"0.01":null,payment_network:available?"eip155:8453":null,operations:available?skills.map(s=>({id:s.id,example:JSON.parse(s.examples[0]),direct_url:ORIGIN+"/"+s.id})):[]}},m.contextId);
 }
 if(!(legacy?part.kind==="data":!Object.hasOwn(part,"text"))||!exact(part.data,["operation","input"]))return error(id,-32602,"Send a structured operation and input");
 const {operation,input}=part.data;
 if(!configured(env))return error(id,-32000,"Mainnet paid checks unavailable",503);
 if(!["validate-json","verify-transfer"].includes(operation))return error(id,-32602,"Unknown verification operation");
 if(operation==="validate-json"?!validateJson(input):!validTransfer(input))return error(id,-32602,"Invalid verification input");
 const body=JSON.stringify(input);if(new TextEncoder().encode(body).length>4096)return error(id,-32602,"Verification input too large",413);
 if(req.headers.has("X-PAYMENT"))return error(id,-32602,"Use x402 V2 PAYMENT-SIGNATURE",400);
 const forwarded=new Headers({"Content-Type":"application/json"});
 for(const name of ["PAYMENT-SIGNATURE","Idempotency-Key","User-Agent","X-VRP-Attribution-Token"])if(req.headers.has(name))forwarded.set(name,req.headers.get(name));
 // Canonical existing operation, same journal, same input and idempotency semantics.
 const attempt=crypto.randomUUID();
 console.log(JSON.stringify({event:"a2a_payment_handoff",operation,attempt_id:attempt,protocol_version:legacy?"0.3":"1.0",signed:req.headers.has("PAYMENT-SIGNATURE")}));
 let r;try{r=await verifyTransfer(new Request(ORIGIN+"/"+operation,{method:"POST",headers:forwarded,body}),env,attempt);}catch{return error(id,-32000,"Settlement or service unavailable; do not retry with a new payment",503);}
 if(r.status===402){
  // Advertise the actual outer HTTP resource. Never change accepts, price or beneficiary.
  // Existing Bazaar input metadata describes the canonical REST body, not this A2A envelope.
  try{
   const c=JSON.parse(atob(r.headers.get("PAYMENT-REQUIRED")));
   if(c.x402Version!==2||!Array.isArray(c.accepts))throw Error();
   c.resource={...c.resource,url:ORIGIN+(legacy?"/a2a/v0.3":"/a2a"),description:"AEGI A2A "+operation+"; retry the same structured message with x402 V2 payment proof"};
   delete c.extensions;
   const encoded=btoa(JSON.stringify(c).replace(/[^\x00-\x7f]/g,ch=>"\\u"+ch.charCodeAt(0).toString(16).padStart(4,"0")));
   return json(c,402,{"PAYMENT-REQUIRED":encoded});
  }catch{return error(id,-32000,"Payment challenge unavailable",503);}
 }
 const receipt=r.headers.get("PAYMENT-RESPONSE");
 if(r.status!==200||!receipt)return error(id,-32000,"Verification not completed; recover the same operation before retrying payment",r.status===200?503:r.status);
 let result;try{result=await r.json();}catch{return error(id,-32000,"Result unavailable; recover the same operation",503);}
 return message(id,legacy,{text:"Paid verification result. Apply the documented verdict before downstream execution.",payload:{operation,result}},m.contextId,{"PAYMENT-RESPONSE":receipt});
}
