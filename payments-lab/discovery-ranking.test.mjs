import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {cases,otherCases} from "./discovery-ranking-cases.mjs";
registerHooks({resolve(specifier,context,nextResolve){
 if(specifier==="cloudflare:workers")return {url:"data:text/javascript,export class DurableObject {}",shortCircuit:true};
 return nextResolve(specifier,context);
}});
const {default:worker}=await import("../worker.mjs");
const origin="https://aegi-integrations.malglaivecyril.workers.dev";
const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_PROD_RECIPIENT:"0x"+"1".repeat(40),AEGI_ENABLE_MCP_X402:"1",
 AEGI_ENABLE_TRANSPORT_GUARD_PILOT:"1",AEGI_ENABLE_SETTLEMENT_EVIDENCE_PILOT:"1",AEGI_ENABLE_IBAN_INTEGRITY_PILOT:"1",AEGI_ENABLE_INVOICE_INTEGRITY_PILOT:"1",
 AEGI_PAYMENT_JOURNAL:{getByName(){throw Error("Discovery must not access the payment journal");}}};
async function call(path,body,config=env){
 const r=await worker.fetch(new Request(origin+path,{method:"POST",headers:{"Content-Type":"application/json","User-Agent":"AEGI-controlled-ranking/1.0"},body:JSON.stringify(body)}),config);
 assert.equal(r.status,200);assert.equal(r.headers.get("PAYMENT-REQUIRED"),null);
 return r.json();
}
for(const {id,...query} of [...cases,...otherCases])test("rank intent: "+JSON.stringify(query),async()=>{
 const discover=await call("/discover",query),match=await call("/match",query);
 assert.equal(discover.ranking_version,"intent-v2");assert.equal(match.ranking_version,"intent-v2");
 assert.equal(discover.candidates[0]?.id??null,id);
 assert.equal(match.match?.id??null,id);
 assert.deepEqual(match.match,discover.candidates[0]??null);
 assert.ok(discover.candidates.every(x=>x.execution_authorized===false&&x.payment_authorized===false&&x.verified===false&&x.score>=0&&x.score<=1));
 if(id?.endsWith("validate-iban"))assert.ok(discover.candidates.every(x=>!x.id.includes("json")));
});
test("mainnet flags, exact network, and pilot availability are respected",async()=>{
 const off={...env,AEGI_ENABLE_MAINNET_SETTLEMENT:"0"};
 assert.equal((await call("/match",{query:"IBAN validation"},off)).match,null);
 assert.equal((await call("/match",{query:"verify finalized Optimism USDC transfer"},off)).match,null);
 assert.equal((await call("/match",{query:"JSON validation"},off)).match.id,"aegi-intelligence/aegi-data-integrity-checker");
 for(const [query,key] of [["IBAN validation","AEGI_ENABLE_IBAN_INTEGRITY_PILOT"],["verify settlement","AEGI_ENABLE_SETTLEMENT_EVIDENCE_PILOT"],["prevent stale writes","AEGI_ENABLE_TRANSPORT_GUARD_PILOT"],["invoice integrity","AEGI_ENABLE_INVOICE_INTEGRITY_PILOT"]]){
  const result=await call("/match",{query},{...env,[key]:"0"});assert.equal(result.match,null);
 }
});
test("MCP uses the same ranking; catalog exposes all available offers and their search tags",async()=>{
 const result=await call("/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"discover_services",arguments:{query:"bank account format validation"}}});
 const data=JSON.parse(result.result.content[0].text);assert.equal(data.candidates[0].id,"aegi-intelligence/validate-iban");
 const res=await worker.fetch(new Request(origin+"/catalog"),env),data2=await res.json();
 assert.equal(data2.services.length,9);assert.ok(data2.services.every(s=>Array.isArray(s.search_tags)&&s.search_tags.length));
 assert.ok(data2.services.find(s=>s.id.endsWith("validate-iban")).search_tags.includes("bank account format"));
});

