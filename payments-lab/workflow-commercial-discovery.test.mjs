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
 assert.equal(workflowCandidate(new Set(["json","validation"]),49,[]).length,0);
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
