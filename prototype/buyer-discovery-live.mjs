// Controlled external discovery probe. No credentials, payment or paid execution.
import assert from "node:assert/strict";
const query="json-validation";
const registry=new URL("https://registry.modelcontextprotocol.io/v0.1/servers");
registry.searchParams.set("search",query);
const headers={"User-Agent":"AEGI-controlled-buyer-lab/1.0","Accept":"application/json"};
const options={headers,redirect:"error",signal:AbortSignal.timeout(15000)};
const response=await fetch(registry,options);
assert.equal(response.status,200);
const listing=await response.json();
const candidates=(listing.servers??[]).filter(x=>x._meta?.["io.modelcontextprotocol.registry/official"]?.status==="active"&&x._meta?.["io.modelcontextprotocol.registry/official"]?.isLatest===true&&/json validation|required fields/i.test(x.server?.description??""));
console.log("DISCOVERY",JSON.stringify({query,candidates:candidates.map(x=>({name:x.server.name,version:x.server.version}))}));
const chosen=candidates.find(x=>x.server.name==="io.github.aegi-intelligence/json-validation-data-integrity");
assert.ok(chosen,"Expected approved provider absent from generic registry results");
const remote=chosen.server.remotes?.find(x=>x.type==="streamable-http");
assert.ok(remote);
const endpoint=new URL(remote.url);
// Approval policy verifies discovered destination. No blind contact of untrusted URLs.
assert.equal(endpoint.href,"https://aegi-integrations.malglaivecyril.workers.dev/mcp");
let id=0;
async function rpc(method,params={},notification=false){
 const body={jsonrpc:"2.0",method,params,...(notification?{}:{id:++id})};
 const r=await fetch(endpoint,{method:"POST",headers:{...headers,"Accept":"application/json, text/event-stream","Content-Type":"application/json","MCP-Protocol-Version":"2025-11-25"},redirect:"error",signal:AbortSignal.timeout(15000),body:JSON.stringify(body)});
 if(notification){assert.equal(r.status,202);return;}
 assert.equal(r.status,200);
 const data=await r.json();assert.equal(data.id,id);assert.ok(data.result&&!data.error);return data.result;
}
const init=await rpc("initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"controlled-buyer-lab",version:"0.1"}});
assert.equal(init.protocolVersion,"2025-11-25");
await rpc("notifications/initialized",{},true);
const tools=await rpc("tools/list");
assert.ok(tools.tools.some(x=>x.name==="prepare_json_validation"&&x.annotations?.readOnlyHint===true));
const result=await rpc("tools/call",{name:"prepare_json_validation",arguments:{records:[{id:"synthetic-1"},{id:"synthetic-2"}],requiredFields:["id"]}});
assert.ok(!result.isError);
const plan=JSON.parse(result.content[0].text);
assert.equal(plan.execution_authorized,false);
assert.equal(plan.status,"awaiting_approval");
assert.ok(plan.estimated_cost_usd>0&&plan.estimated_cost_usd<=0.01);
assert.ok(plan.proposed_max_total_charge_usd<=0.01);
console.log("PASS controlled external registry discovery, MCP connection and quote",JSON.stringify({provider:chosen.server.name,estimatedUSD:plan.estimated_cost_usd,budgetUSD:plan.proposed_max_total_charge_usd,executionAuthorized:plan.execution_authorized,actualSpendUSD:0}));
console.log("No Apify execution, no wallet, no payment. Not independent customer acquisition.");
