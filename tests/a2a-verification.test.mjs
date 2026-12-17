import test from "node:test";
import assert from "node:assert/strict";
import {agentCard,a2a} from "../payments-lab/a2a-verification.mjs";
const origin="https://aegi-integrations.malglaivecyril.workers.dev";
const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_PROD_RECIPIENT:"0x"+"1".repeat(40)};
const input={records:[{id:"fixture"}],requiredFields:["id"]};
const payment={scheme:"exact",network:"eip155:8453",asset:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",amount:"10000",payTo:env.AEGI_PROD_RECIPIENT,maxTimeoutSeconds:60};
function request(part,{legacy=false,headers={},method,role,messageExtra={}}={}){
 return new Request(origin+(legacy?"/a2a/v0.3":"/a2a"),{method:"POST",headers:{"Content-Type":"application/json","A2A-Version":legacy?"0.3":"1.0",...headers},body:JSON.stringify({jsonrpc:"2.0",id:1,method:method??(legacy?"message/send":"SendMessage"),params:{message:{messageId:"fixture",role:role??(legacy?"user":"ROLE_USER"),parts:[part],...(legacy?{kind:"message"}:{}),...messageExtra}}})});
}
const validateJson=x=>x?.records?.length&&x?.requiredFields?.length?{status:"PASS"}:null;
const never=()=>assert.fail("unexpected paid handoff");
const deps={verifyTransfer:never,validateJson};
test("cards correctly declare version, interface and enabled skills",async()=>{
 const r=await agentCard(new Request(origin+"/.well-known/agent-card.json"),env).json();
 assert.equal(r.supportedInterfaces[0].protocolVersion,"1.0");assert.equal(r.supportedInterfaces[0].url,origin+"/a2a");assert.equal(r.skills.length,3);assert.equal(r.capabilities.streaming,false);
 const legacy=await agentCard(new Request(origin+"/.well-known/agent.json"),env,true).json();
 assert.equal(legacy.protocolVersion,"0.3.0");assert.equal(legacy.url,origin+"/a2a/v0.3");
 const disabled=await agentCard(new Request(origin+"/.well-known/agent-card.json"),{}).json();assert.equal(disabled.skills.length,1);
});
test("free text discovery never hands off to payment and version-specific responses",async()=>{
 for(const legacy of [false,true]){
  const r=await a2a(request(legacy?{kind:"text",text:"hello"}:{text:"hello"},{legacy}),env,deps,legacy);assert.equal(r.status,200);
  const x=await r.json(), m=legacy?x.result:x.result.message;assert.equal(m.role,legacy?"agent":"ROLE_AGENT");assert.equal(m.parts[1].data.execution_authorized,false);
 }
});
test("unsigned structured request obtains x402 challenge with unchanged terms",async()=>{
 const verifyTransfer=async(req,config,attempt)=>{
  assert.equal(new URL(req.url).pathname,"/validate-json");assert.deepEqual(await req.json(),input);assert.equal(config,env);assert.ok(attempt);assert.equal(req.headers.has("PAYMENT-SIGNATURE"),false);
  const challenge={x402Version:2,resource:{url:origin+"/validate-json"},accepts:[payment],extensions:{bazaar:{}}};
  return Response.json(challenge,{status:402,headers:{"PAYMENT-REQUIRED":btoa(JSON.stringify(challenge))}});
 };
 for(const legacy of [false,true]){
 const part={...(legacy?{kind:"data"}:{}),data:{operation:"validate-json",input}};
 const r=await a2a(request(part,{legacy}),env,{verifyTransfer,validateJson},legacy);assert.equal(r.status,402);
 const challenge=JSON.parse(atob(r.headers.get("PAYMENT-REQUIRED")));assert.deepEqual(challenge.accepts,[payment]);assert.equal(challenge.resource.url,origin+(legacy?"/a2a/v0.3":"/a2a"));assert.equal(challenge.extensions,undefined);
 }
});
test("signed bridge passes proof only to existing canonical payment journal and preserves receipt",async()=>{
 let count=0;const verifyTransfer=async(req)=>{count++;assert.equal(req.headers.get("PAYMENT-SIGNATURE"),"synthetic-only");assert.equal(req.headers.get("Idempotency-Key"),"a".repeat(64));assert.deepEqual(await req.json(),input);return Response.json({status:"PASS"},{headers:{"PAYMENT-RESPONSE":"synthetic-receipt"}});};
 const r=await a2a(request({data:{operation:"validate-json",input}},{headers:{"PAYMENT-SIGNATURE":"synthetic-only","Idempotency-Key":"a".repeat(64)}}),env,{verifyTransfer,validateJson});
 assert.equal(count,1);assert.equal(r.headers.get("PAYMENT-RESPONSE"),"synthetic-receipt");assert.equal((await r.json()).result.message.parts[1].data.result.status,"PASS");
});
test("invalid inputs, signed discovery, disabled payment and legacy headers fail before handoff",async()=>{
 const p={data:{operation:"validate-json",input}};
 for(const [req,e] of [[request({text:"hello"},{headers:{"PAYMENT-SIGNATURE":"synthetic"}}),env],[request(p),{}],[request({data:{operation:"unknown",input}}),env],[request({data:{operation:"validate-json",input:{}}}),env],[request(p,{headers:{"X-PAYMENT":"old"}}),env],[request(p,{role:"ROLE_AGENT"}),env]]){
 const r=await a2a(req,e,deps);assert.ok((await r.json()).error);
 }
});
test("uncertain settlement never produces successful message or retries",async()=>{
 let calls=0;const r=await a2a(request({data:{operation:"validate-json",input}},{headers:{"PAYMENT-SIGNATURE":"synthetic"}}),env,{validateJson,verifyTransfer:async()=>{calls++;return Response.json({status:"settlement_pending_review"},{status:409});}});
 assert.equal(calls,1);assert.equal(r.status,409);assert.ok((await r.json()).error);assert.equal(r.headers.has("PAYMENT-RESPONSE"),false);
});

test("registry payment metadata declares only supported inbound Base USDC rails",async()=>{
 for(const legacy of [false,true]){
  const card=await agentCard(new Request(origin+"/.well-known/agent-card.json"),env,legacy).json();
  const ext=card.capabilities.extensions.find(x=>x.uri==="https://a2a-registry.org/extensions/registry/v1");
  assert.equal(ext.required,false);assert.equal(ext.params.payment.direction,"inbound");assert.equal(ext.params.payment.model,"freemium");assert.deepEqual(ext.params.payment.protocols,["x402"]);assert.deepEqual(ext.params.payment.rails,[{network:"base",token:"USDC",type:"stablecoin",protocol:"x402"}]);
  const disabled=await agentCard(new Request(origin+"/.well-known/agent-card.json"),{},legacy).json();assert.equal(disabled.capabilities.extensions,undefined);
 }
});

test("A2A Base transfer preserves the explicit evidence network and rejects unsupported network",async()=>{
 const transfer={transaction:"0x"+"1".repeat(64),recipient:"0x"+"2".repeat(40),amount:"1000000",network:"eip155:8453"};
 const verifyTransfer=async req=>{
  assert.equal(new URL(req.url).pathname,"/verify-transfer");assert.deepEqual(await req.json(),transfer);
  const challenge={x402Version:2,resource:{url:origin+"/verify-transfer"},accepts:[payment]};
  return Response.json(challenge,{status:402,headers:{"PAYMENT-REQUIRED":btoa(JSON.stringify(challenge))}});
 };
 const r=await a2a(request({data:{operation:"verify-transfer",input:transfer}}),env,{verifyTransfer,validateJson});assert.equal(r.status,402);
 const invalid=await a2a(request({data:{operation:"verify-transfer",input:{...transfer,network:"eip155:1"}}}),env,deps);assert.ok((await invalid.json()).error);
});
