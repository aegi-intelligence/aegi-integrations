// Verify public discovery + unsigned purchase challenges only. NEVER sign/pay.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { pilotOffers, IBAN_PATH, INVOICE_PATH } from "./public-pilot.mjs";
const origin="https://aegi-integrations.malglaivecyril.workers.dev";
const live=process.argv.includes("--live");
const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_ENABLE_MCP_X402:"1",
  AEGI_PROD_RECIPIENT:"0x"+"1".repeat(40),
  AEGI_ENABLE_TRANSPORT_GUARD_PILOT:"1",AEGI_ENABLE_SETTLEMENT_EVIDENCE_PILOT:"1",AEGI_ENABLE_IBAN_INTEGRITY_PILOT:"1",AEGI_ENABLE_INVOICE_INTEGRITY_PILOT:"1"};
let worker;
if(!live){
  registerHooks({resolve(specifier,context,nextResolve){
    if(specifier==="cloudflare:workers")return {url:"data:text/javascript,export class DurableObject {}",shortCircuit:true};
    return nextResolve(specifier,context);
  }});
  worker=(await import("../../worker.mjs")).default;
}
async function call(path,options={}){
  const headers={"User-Agent":"AEGI-controlled-pilot-release/1.0",...options.headers};
  const req=new Request(origin+path,{...options,headers,redirect:"error",signal:AbortSignal.timeout(10000)});
  return live?fetch(req):worker.fetch(req,env);
}
async function probe(){
  const h=await call("/health");assert.equal(h.status,200);
  const docResponse=await call("/openapi.json");assert.equal(docResponse.status,200);
  const doc=await docResponse.json();
  for(const old of ["/validate-json","/verify-transfer"])assert.ok(doc.paths[old],old);
  const operationIds=Object.values(doc.paths).flatMap(methods=>Object.values(methods).map(op=>op.operationId).filter(Boolean));
  assert.equal(new Set(operationIds).size,operationIds.length,"unique OpenAPI operation IDs");
  const manifest=await (await call("/.well-known/x402.json")).json();
  const catalog=await (await call("/catalog")).json();
  const legacy=await (await call("/.well-known/x402")).json();
  const guide=await (await call("/llms.txt")).text();
  const mcp=await call("/mcp",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json, text/event-stream"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"get_transport_settlement_offers",arguments:{}}})});
  assert.equal(mcp.status,200);
  const discovered=(await mcp.json()).result.structuredContent;
  for(const o of pilotOffers){
    assert.ok(doc.paths[o.path],o.path);
    assert.equal(doc.paths[o.path].post["x-payment-info"].price.amount,"0.01");
    assert.ok(manifest.resources.some(r=>r.url===o.url));
    assert.ok(legacy.resources.includes(o.url));assert.ok(guide.includes(o.url));
    assert.ok(catalog.services.some(r=>r.endpoint===o.url));
    if([IBAN_PATH,INVOICE_PATH].includes(o.path)){
      const invoice=o.path===INVOICE_PATH;
      assert.equal(doc.paths[o.path].post.operationId,invoice?"validateInvoiceIntegrity":"validateIbanIntegrity");
      for(const status of ["413","415","422"])assert.ok(doc.paths[o.path].post.responses[status]);
      const ibanDiscovery=await call("/mcp",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json, text/event-stream"},
         body:JSON.stringify({jsonrpc:"2.0",id:2,method:"tools/call",params:{name:invoice?"get_invoice_integrity_offer":"get_iban_integrity_offer",arguments:{}}})});
      const data=(await ibanDiscovery.json()).result.structuredContent;
      assert.ok(data.offers.some(r=>r.url===o.url));assert.equal(data.payment_authorized,false);
    }else{assert.ok(discovered.offers.some(r=>r.url===o.url));assert.equal(discovered.payment_authorized,false);}
    const request=o.input_example;
    const r=await call(o.path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(request)});
    assert.equal(r.status,402);assert.equal(r.headers.get("PAYMENT-RESPONSE"),null);
    const terms=JSON.parse(atob(r.headers.get("PAYMENT-REQUIRED")));
    assert.equal(terms.resource.url,o.url);assert.equal(terms.accepts[0].network,"eip155:8453");
    assert.equal(terms.accepts[0].amount,"10000");assert.equal(terms.accepts[0].asset.toLowerCase(),"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    assert.equal(terms.accepts[0].payTo.toLowerCase(),(live?"0x79484317f84e0cfe4fa1ae403078459c38a82a8b":env.AEGI_PROD_RECIPIENT).toLowerCase());
    const invalid=await call(o.path,{method:"POST",headers:{"Content-Type":"application/json"},body:'{"bad":true}'});
    assert.equal(invalid.status,400);assert.equal(invalid.headers.get("PAYMENT-REQUIRED"),null);
    console.log("QUALIFIED UNSIGNED",o.path,"0.01 USDC Base, no payment signed or executed");
  }
  const b=await (await call("/.well-known/aegi-beacon.json")).json();assert.ok(b.offers.some(x=>x.id==="validate-invoice"));
  const match=await (await call("/match",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({query:"verify invoice before payment",protocols:["x402"]})})).json();assert.equal(match.match.id,"aegi-intelligence/validate-invoice");assert.equal(match.match.payment_authorized,false);
}
if(live){
  for(let n=0;;n++){try{await probe();break;}catch(e){if(n>=9)throw e;console.log("Awaiting exact published pilot contracts:",e.message);await new Promise(r=>setTimeout(r,15000));}}
}else await probe();

