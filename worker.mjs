const catalog=[{id:"aegi-intelligence/aegi-data-integrity-checker",title:"JSON & AI Agent Data Validator — AEGI",description:"Validate JSON records, AI agent outputs and API responses; detect duplicate IDs, missing fields, invalid types and stale timestamps.",protocol:"mcp",endpoint:"https://mcp.apify.com/?tools=aegi-intelligence/aegi-data-integrity-checker",keywords:"data integrity schema validation workflow validation transaction validation",price_per_record_usd:0.001,minimum_start_usd:0.00005}];
const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const tokens=s=>new Set(s.toLowerCase().match(/[a-z0-9]+/g)||[]);
const openapi={"openapi":"3.1.0","info":{"title":"AEGI Discovery","version":"0.3.1","description":"Experimental read-only capability matching. Catalog currently contains one curated provider. No execution, identity verification or payments."},"servers":[{"url":"https://aegi-integrations.malglaivecyril.workers.dev"}],"paths":{"/health":{"get":{"operationId":"health","responses":{"200":{"description":"Service status"}}}},"/catalog":{"get":{"operationId":"catalog","responses":{"200":{"description":"Curated services"}}}},"/discover":{"post":{"operationId":"discover","requestBody":{"required":true,"content":{"application/json":{"schema":{"type":"object","required":["query"],"properties":{"query":{"type":"string","maxLength":1024},"records":{"type":"integer","minimum":1,"maximum":100000000},"max_cost_usd":{"type":"number","minimum":0},"protocols":{"type":"array","items":{"type":"string"}}}},"example":{"query":"JSON validation","records":1000,"max_cost_usd":2}}}},"responses":{"200":{"description":"Candidate results; unverified, no execution authorization"},"400":{"description":"Invalid request"},"413":{"description":"Body too large"}}}},"/match":{"post":{"operationId":"match","requestBody":{"required":true,"content":{"application/json":{"schema":{"type":"object","required":["query"],"properties":{"query":{"type":"string","maxLength":1024},"records":{"type":"integer","minimum":1,"maximum":100000000},"max_cost_usd":{"type":"number","minimum":0},"protocols":{"type":"array","items":{"type":"string"}}}},"example":{"query":"JSON validation","records":1000,"max_cost_usd":2}}}},"responses":{"200":{"description":"Candidate results; unverified, no execution authorization"},"400":{"description":"Invalid request"},"413":{"description":"Body too large"}}}}}};
async function handle(req){
 const path=new URL(req.url).pathname;
 if(req.method==="GET"&&path==="/health")return reply({status:"ok",version:"0.3.1",scope:"public-read-only"});
 if(req.method==="GET"&&(path==="/"||path==="/.well-known/aegi-discovery.json"))return reply({name:"AEGI Discovery",version:"0.3.1",openapi:"/openapi.json",experimental:true,operations:{catalog:"GET /catalog",discover:"POST /discover",match:"POST /match",register:"disabled"},verified:false,automatic_payments:false});
 if(req.method==="GET"&&path==="/openapi.json")return reply(openapi);
 if(req.method==="GET"&&path==="/catalog")return reply({services:catalog});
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
 const results=catalog.flatMap(s=>{if(n.protocols?.length&&!n.protocols.includes(s.protocol))return [];const words=tokens(s.title+" "+s.description+" "+s.keywords);const matched=[...terms].filter(t=>words.has(t));if(!matched.length)return [];const cost=(count*1000+50)/1000000;if(budget!==undefined&&cost>budget)return [];return [{id:s.id,score:matched.length/terms.size,matched_terms:matched,protocol:s.protocol,endpoint:s.endpoint,estimated_minimum_usd:cost,verified:false,execution_authorized:false}];}).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
 return reply(path==="/match"?{match:results[0]??null}:{candidates:results});
 }catch{return reply({error:"invalid request"},400);}
}
export default {async fetch(req){const response=await handle(req);const path=new URL(req.url).pathname;const routes=["/","/health","/catalog","/.well-known/aegi-discovery.json","/openapi.json","/discover","/match","/register"];console.log(JSON.stringify({event:"discovery_request",route:routes.includes(path)?path:"other",method:["GET","POST"].includes(req.method)?req.method:"other",status:response.status}));return response;}};
