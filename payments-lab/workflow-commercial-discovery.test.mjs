import test from "node:test";
import assert from "node:assert/strict";
import { workflowOffer, workflowCandidate, workflowGuide } from "./workflow-commercial-discovery.mjs";
import worker from "../worker.mjs";
const origin="https://aegi-integrations.malglaivecyril.workers.dev";
const stripe="https://buy.stripe.com/8x200i9pj10M2FHaa8ao800";
const gumroad="https://aegis53.gumroad.com/l/workflow-guard";
const env={};
const get=path=>worker.fetch(new Request(origin+path),env);
const post=(path,body)=>worker.fetch(new Request(origin+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}),env);
test("workflow checkout metadata is read-only and respects protocol and budget",()=>{
 assert.equal(workflowOffer.price.amount,49);
 assert.equal(workflowOffer.payment_authorized,false);
 assert.equal(workflowOffer.execution_authorized,false);
 assert.equal(workflowOffer.purchase_options[0].url,stripe);
 assert.equal(workflowOffer.purchase_options[1].url,gumroad);
 assert.equal(workflowCandidate(new Set(["workflow","guard"]),48,[]).length,0);
 assert.equal(workflowCandidate(new Set(["workflow","guard"]),49,["x402"]).length,0);
 assert.equal(workflowCandidate(new Set(["json","validation"]),49,[]).length,1);
 assert.equal(workflowCandidate(new Set(["json","validation"]),48,[]).length,0);
 assert.equal(workflowCandidate(new Set(["json","validation"]),49,["x402"]).length,0);
 assert.equal(workflowCandidate(new Set(["weather","forecast"]),49,[]).length,0);
 assert.equal(workflowCandidate(new Set(["workflow","guard"]),49,["https"]).length,1);
 assert.ok(workflowGuide.includes(stripe));
});
test("public catalog, discovery, llms and A2A expose the two purchase links",async()=>{
 for(const path of ["/catalog","/.well-known/aegi-discovery.json","/llms.txt","/.well-known/agent-card.json","/.well-known/agent.json","/openapi.json"]){
  const res=await get(path);assert.equal(res.status,200,path);
  const t=await res.text();assert.ok(t.includes(stripe),path);assert.ok(t.includes(gumroad),path);
 }
});
test("MCP list_services and discovery expose checkout without executing payment",async()=>{
 const r=await post("/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"list_services",arguments:{}}});
 assert.equal(r.status,200);const j=await r.json();const payload=JSON.parse(j.result.content[0].text);const offer=payload.services.find(s=>s.id===workflowOffer.id);assert.equal(offer.endpoint,stripe);assert.equal(offer.payment_authorized,false);
 const d=await post("/discover",{query:"workflow guard",protocols:["https"],max_cost_usd:49});assert.equal(d.status,200);const found=(await d.json()).candidates.find(s=>s.id===workflowOffer.id);assert.equal(found.endpoint,stripe);assert.equal(found.payment_authorized,false);
});

test("purchase preparation prefers no-account x402 only when configured and never authorizes payment",async()=>{
 const cfg={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_ENABLE_MCP_X402:"1",AEGI_PROD_RECIPIENT:"0x"+"1".repeat(40)};
 const args={records:[{id:"synthetic"}],requiredFields:["id"]};
 async function plan(e,a=args){
  const res=await worker.fetch(new Request(origin+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"prepare_json_validation",arguments:a}})}),e);
  assert.equal(res.status,200);const r=(await res.json()).result;
  const p=JSON.parse(r.content[0].text);assert.deepEqual(r.structuredContent,p);
  assert.equal(p.payment_authorized,false);assert.equal(p.execution_authorized,false);assert.equal(p.choose_one,true);
  assert.ok(p.purchase_options.every(o=>o.payment_authorized===false));
  return p;
 }
 const ready=await plan(cfg);assert.equal(ready.recommended_option,"direct_x402");
 assert.equal(ready.purchase_options[0].merchant_account_required,false);
 assert.equal(ready.purchase_options[0].price.amount,"0.01");
 assert.equal(ready.purchase_options[0].price.currency,"USDC");
 assert.equal(ready.direct_x402.request.url,origin+"/validate-json");assert.deepEqual(ready.direct_x402.request.json,args);
 assert.equal(ready.native_mcp_x402.tool,"validate_json_paid");
 assert.equal(ready.purchase_options.find(o=>o.id==="stripe_b2b").state,"check_live_status");
 assert.equal(ready.stripe_b2b.onboarding_steps.status.required_field,"checkout_enabled");
 assert.equal(ready.stripe_b2b.payment_authorized,false);
 assert.equal(ready.stripe_b2b.execution_authorized,false);
 assert.match(ready.next_step,/never sign a new payment while settlement is uncertain/);
 const httpOnly=await plan({...cfg,AEGI_ENABLE_MCP_X402:"0"});assert.equal(httpOnly.recommended_option,"direct_x402");assert.equal(httpOnly.native_mcp_x402,null);
 for(const bad of [{},{...cfg,AEGI_ENABLE_MAINNET_SETTLEMENT:"0"},{...cfg,AEGI_PROD_RECIPIENT:"0x"+"0".repeat(40)}]){
  const p=await plan(bad);assert.equal(p.recommended_option,"apify");assert.equal(p.direct_x402,null);assert.equal(p.native_mcp_x402,null);
  assert.ok(!p.purchase_options.some(o=>o.protocol==="x402"));
 }
 const large=await plan(cfg,{records:Array.from({length:11},(_,i)=>({id:i})),requiredFields:["id"]});
 assert.equal(large.recommended_option,"apify");assert.equal(large.direct_x402,null);
});
test("discovery cannot advertise direct mainnet checkout as a nested alternative when disabled",async()=>{
 const r=await post("/discover",{query:"JSON validation",records:1,max_cost_usd:0.02});
 assert.equal(r.status,200);const cs=(await r.json()).candidates;
 assert.ok(cs.length);assert.ok(cs.every(c=>!c.direct_x402));
});

test("HTTP and MCP legacy entrypoints prefer configured no-account checkout consistently",async()=>{
 const configured={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_ENABLE_MCP_X402:"1",AEGI_PROD_RECIPIENT:"0x"+"1".repeat(40)};
 for(const cfg of [{},configured]){
  const enabled=cfg===configured;
  const h=await worker.fetch(new Request(origin+"/execute"),cfg);const p=await h.json();
  const m=await worker.fetch(new Request(origin+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"get_paid_execution",arguments:{}}})}),cfg);
  const result=(await m.json()).result;assert.deepEqual(result.structuredContent,p);assert.deepEqual(JSON.parse(result.content[0].text),p);
  assert.equal(p.recommended_option,enabled?"direct_x402":"apify");assert.equal(Boolean(p.direct_x402),enabled);assert.equal(p.payment_authorized,false);assert.equal(p.execution_authorized,false);
 }
});
test("public discovery accepts cross-origin access without credentials",async()=>{
 for(const path of ["/catalog","/openapi.json","/robots.txt","/.well-known/agent-card.json","/discover"]){
  const r=await worker.fetch(new Request(origin+path,{method:"OPTIONS",headers:{Origin:"https://external.example","Access-Control-Request-Method":"GET"}}),{});assert.equal(r.status,204,path);assert.equal(r.headers.get("Access-Control-Allow-Origin"),"*",path);assert.equal(r.headers.get("Access-Control-Allow-Credentials"),null,path);
 }
 const r=await get("/catalog");assert.equal(r.headers.get("Access-Control-Allow-Origin"),"*");
 const robots=await get("/robots.txt");assert.match(await robots.text(),/Disallow: \/private/);
 const blocked=await worker.fetch(new Request(origin+"/mcp",{method:"POST",headers:{Origin:"https://external.example"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})}),{});assert.equal(blocked.status,403);
});

test("BEACON is public, consistent across HTTP and MCP, and never authorizes or advertises unavailable purchases",async()=>{
 const configured={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_ENABLE_MCP_X402:"1",AEGI_PROD_RECIPIENT:"0x"+"1".repeat(40)};
 for(const cfg of [{},configured]){
  const enabled=cfg===configured;
  const response=await worker.fetch(new Request(origin+"/.well-known/aegi-beacon.json"),cfg);assert.equal(response.status,200);assert.equal(response.headers.get("Access-Control-Allow-Origin"),"*");const b=await response.json();
  assert.equal(b.offers.length,enabled?2:0);assert.equal(b.purchase.available,enabled);assert.equal(b.payment_authorized,false);assert.equal(b.execution_authorized,false);assert.equal(b.relay.automatic_forwarding,false);assert.equal(b.relay.max_hops,1);
  for(const o of b.offers){assert.equal(o.price.amount,"0.01");assert.equal(o.price.network,"eip155:8453");assert.equal(o.merchant_account_required,false);assert.equal(o.payment_authorized,false);assert.ok(o.input_schema);}
  const m=await worker.fetch(new Request(origin+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"get_aegi_beacon",arguments:{}}})}),cfg);assert.deepEqual((await m.json()).result.structuredContent,b);
  for(const p of ["/","/llms.txt","/.well-known/agent-card.json"]){const res=await worker.fetch(new Request(origin+p),cfg);assert.match(await res.text(),/aegi-beacon.json/);}
 }
});
