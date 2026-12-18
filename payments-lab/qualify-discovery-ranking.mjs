// Production read-only qualification. Synthetic text, tagged as controlled traffic.
// No paid endpoint, signed request, wallet, registration, or payment.
import assert from "node:assert/strict";
import {cases,otherCases} from "./discovery-ranking-cases.mjs";
const origin="https://aegi-integrations.malglaivecyril.workers.dev";
const selected=["IBAN validation","RIB verification","bank account format validation","prevent stale writes","verify settlement","verify finalized Optimism USDC transfer","validate JSON records","validate beneficiary account","verify invoice before payment","prevent duplicate payment"];
async function call(path,body){
 const res=await fetch(origin+path,{method:"POST",headers:{"Content-Type":"application/json","User-Agent":"AEGI-controlled-ranking-release/1.0"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(10000)});
 assert.equal(res.status,200);assert.equal(res.headers.get("PAYMENT-REQUIRED"),null);
 return res.json();
}
async function probe(){
 // Wait for this exact release, not a stale deployment, before the full suite.
 const first=await call("/match",{query:"IBAN validation",protocols:["x402"]});
 assert.equal(first.ranking_version,"intent-v2");assert.equal(first.match.id,"aegi-intelligence/validate-iban");
 const chosen=[...cases.filter(x=>selected.includes(x.query)),...otherCases.filter(x=>x.query==="IBAN validation"&&x.max_cost_usd===0.009)];
 const result=await Promise.all(chosen.map(async({id,...q})=>{
  const data=await call("/match",q);assert.equal(data.match?.id??null,id,q.query);
  if(data.match){assert.equal(data.match.payment_authorized,false);assert.equal(data.match.execution_authorized,false);}
  return q.query;
 }));
 const mcp=await call("/mcp",{jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"discover_services",arguments:{query:"bank account format validation",protocols:["x402"]}}});
 assert.equal(JSON.parse(mcp.result.content[0].text).candidates[0].id,"aegi-intelligence/validate-iban");
 console.log("QUALIFIED PRODUCTION INTENT RANKING",result.length,"HTTP cases + MCP, no payment or execution");
}
for(let n=0;;n++){try{await probe();break;}catch(e){if(n>=9)throw e;console.log("Awaiting exact current ranking release",e.message);await new Promise(r=>setTimeout(r,15000));}}
