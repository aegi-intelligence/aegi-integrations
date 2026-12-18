import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Buffer } from "node:buffer";

// Execute the actual HTTP wrapper offline; the journal binding is a strict fake.
// No wallet, RPC, facilitator, secrets or live network are used.
const original = await readFile(new URL("../x402-worker.mjs", import.meta.url), "utf8");
const source = original.replace('import { DurableObject } from "cloudflare:workers";', 'class DurableObject {}').replace('"./guards/hosted-guard.mjs"', JSON.stringify(new URL("../guards/hosted-guard.mjs", import.meta.url).href)).replace('"./guards/experimental/public-pilot.mjs"', JSON.stringify(new URL("../guards/experimental/public-pilot.mjs", import.meta.url).href));
assert.notEqual(source, original, "Cloudflare import must be replaced for Node");
const { verifyTransfer, safeFacilitatorReason } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const base = "https://aegi-integrations.malglaivecyril.workers.dev";
const recipient = "0x" + "1".repeat(40);
const env = {AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_PROD_RECIPIENT:recipient,
  AEGI_PAYMENT_JOURNAL:{getByName(){throw new Error("unexpected journal invocation")}}};
const req = (path, method, headers = {}, body) => new Request(base+path,{method,headers,...(body===undefined?{}:{body})});
const batch={records:[{id:"synthetic"}],requiredFields:["id"]};
const validBody=path=>path==="/validate-json"?JSON.stringify(batch):"{}";
const decode = value => JSON.parse(Buffer.from(value,"base64").toString("utf8"));
function cors(response) {
  assert.equal(response.headers.get("access-control-allow-origin"),"*");
  assert.equal(response.headers.get("access-control-allow-credentials"),null);
  const exposed=response.headers.get("access-control-expose-headers").toUpperCase();
  assert.ok(exposed.includes("PAYMENT-REQUIRED"));
  assert.ok(exposed.includes("PAYMENT-RESPONSE"));
}
for (const path of ["/validate-json","/verify-transfer"]) {
  test(path + " preflight is free and permits explicit V2 headers", async()=>{
    const r=await verifyTransfer(req(path,"OPTIONS",{"Origin":"https://example.test","Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"content-type,payment-signature"}),{});
    assert.equal(r.status,204);cors(r);
    assert.ok(r.headers.get("access-control-allow-methods").includes("POST"));
    assert.ok(r.headers.get("access-control-allow-headers").toUpperCase().includes("PAYMENT-SIGNATURE"));
    assert.equal(r.headers.get("payment-required"),null);
  });
  test(path + " V2 unsigned challenge matches the body and price",async()=>{
    const r=await verifyTransfer(req(path,"POST",{"Content-Type":"application/json","Origin":"https://example.test"},validBody(path)),env);
    assert.equal(r.status,402);cors(r);
    const decoded=decode(r.headers.get("payment-required"));
    assert.deepEqual(decoded,await r.json());
    assert.equal(decoded.x402Version,2);
    assert.equal(decoded.resource.url,base+path);
    assert.equal(decoded.accepts[0].network,"eip155:8453");
    assert.equal(decoded.accepts[0].scheme,"exact");
    assert.equal(decoded.accepts[0].amount,"10000");
    assert.equal(decoded.accepts[0].payTo,recipient);
  });
  test(path + " legacy header is diagnostic, not accepted as a V2 proof",async()=>{
    const r=await verifyTransfer(req(path,"POST",{"X-PAYMENT":"synthetic-not-a-signature"},validBody(path)),env);
    assert.equal(r.status,402);
    assert.equal(decode(r.headers.get("payment-required")).x402Version,2);
  });
  test(path + " signed routing preserves journal receipt without treating the fake as settlement",async()=>{
    let calls=0;
    const mock={...env,AEGI_PAYMENT_JOURNAL:{getByName(network){assert.equal(network,"eip155:8453");return {fetch(request){calls++;assert.equal(request.headers.get("payment-signature"),"synthetic-proof");
      return Response.json({status:"SIMULATED"},{headers:{"PAYMENT-RESPONSE":"synthetic-receipt","Cache-Control":"no-store"}});}}}}};
    const r=await verifyTransfer(req(path,"POST",{"PAYMENT-SIGNATURE":"synthetic-proof"},validBody(path)),mock);
    assert.equal(calls,1);assert.equal(r.status,200);cors(r);
    assert.equal(r.headers.get("payment-response"),"synthetic-receipt");
    assert.equal((await r.json()).status,"SIMULATED");
  });
}
test("signed GET discovery never invokes the journal",async()=>{
  const r=await verifyTransfer(req("/validate-json","GET",{"PAYMENT-SIGNATURE":"synthetic-proof"}),env);
  assert.equal(r.status,402);cors(r);assert.equal(r.headers.get("AEGI-Discovery-Only"),"true");
});
test("missing recipient is fail-closed and browser-readable",async()=>{
  const r=await verifyTransfer(req("/validate-json","POST",{},"{}"),{});
  assert.equal(r.status,503);cors(r);
  assert.equal(r.headers.get("payment-response"),null);
});
for (const path of ["/validate-json","/verify-transfer"]) {
  for (const method of ["GET","HEAD"]) test(path+" "+method+" exposes discovery terms without journal access, even with payment headers",async()=>{
    for(const headers of [{},{"PAYMENT-SIGNATURE":"synthetic-proof","Idempotency-Key":"a".repeat(64)}]){
      const r=await verifyTransfer(req(path,method,headers),env);
      assert.equal(r.status,402);cors(r);
      assert.equal(r.headers.get("AEGI-Discovery-Only"),"true");
      assert.equal(r.headers.get("PAYMENT-RESPONSE"),null);
      const terms=decode(r.headers.get("PAYMENT-REQUIRED"));
      assert.equal(terms.resource.url,base+path);
      assert.equal(terms.accepts[0].amount,"10000");
      assert.equal(terms.extensions.bazaar.info.input.method,"POST");
      if(method==="HEAD") assert.equal(await r.text(),"");
      else assert.deepEqual(await r.json(),terms);
    }
  });
  for (const method of ["PUT","PATCH","DELETE"]) test(path+" "+method+" remains unsupported",async()=>{
    const r=await verifyTransfer(req(path,method),env);
    assert.equal(r.status,405);cors(r);
    assert.equal(r.headers.get("PAYMENT-REQUIRED"),null);
    assert.equal(r.headers.get("Allow"),"GET, HEAD, POST, OPTIONS");
  });
}
test("HEAD missing recipient fails closed with no body",async()=>{
  const r=await verifyTransfer(req("/verify-transfer","HEAD"),{});
  assert.equal(r.status,503);assert.equal(await r.text(),"");
  assert.equal(r.headers.get("PAYMENT-REQUIRED"),null);
});
for (const body of [undefined,"","{}"]) test("transfer empty unsigned POST remains free discovery "+String(body),async()=>{
  const r=await verifyTransfer(req("/verify-transfer","POST",{},body),env);
  assert.equal(r.status,402);assert.equal(r.headers.get("AEGI-Discovery-Only"),"true");
});
for (const body of ["{","null",JSON.stringify({transaction:"bad"}),JSON.stringify({transaction:"0x"+"1".repeat(64),recipient:"0x"+"2".repeat(40),amount:0}),JSON.stringify({padding:"x".repeat(4096)})]) test("transfer invalid or oversized unsigned POST rejects before offering payment",async()=>{
  const r=await verifyTransfer(req("/verify-transfer","POST",{},body),env);
  assert.ok([400,413].includes(r.status));assert.equal(r.headers.get("PAYMENT-REQUIRED"),null);
  assert.equal((await r.json()).payment_authorized,false);
});
test("transfer valid input receives operational challenge and complete logs",async()=>{
  const log=[],original=console.log;console.log=(s)=>log.push(JSON.parse(s));
  try{
    const r=await verifyTransfer(req("/verify-transfer","POST",{},JSON.stringify({transaction:"0x"+"1".repeat(64),recipient:"0x"+"2".repeat(40),amount:"10000"})),env);
    assert.equal(r.status,402);assert.equal(r.headers.get("AEGI-Discovery-Only"),null);
    assert.ok(log.some(x=>x.stage==="payment_input_preflight_passed"));
    const end=log.find(x=>x.stage==="payment_request_finished");
    assert.equal(end.http_method,"POST");assert.equal(end.protocol_hint,"none");assert.equal(end.discovery_only,false);
    assert.ok(!JSON.stringify(log).includes("0x"+"1".repeat(64)));
  }finally{console.log=original;}
});

test("facilitator reasons use an allowlist and never retain free-form data",()=>{
 assert.equal(safeFacilitatorReason("invalid_exact_evm_insufficient_balance"),"invalid_exact_evm_insufficient_balance");
 for(const bad of [undefined,null,{}, "invalid_signature: private signed proof", "0x"+ "a".repeat(64)])
  assert.equal(safeFacilitatorReason(bad),"unknown_or_unclassified");
});
test("HTTP client cannot control attempt ID; MCP internal ID is retained",async()=>{
 const ids=[];
 const mock={...env,AEGI_PAYMENT_JOURNAL:{getByName(){return {fetch(request){
  ids.push(request.headers.get("x-aegi-attempt-id"));return Response.json({}, {status:402});
 }}}}};
 const input=()=>req("/validate-json","POST",{"PAYMENT-SIGNATURE":"synthetic-proof","x-aegi-attempt-id":"spoof"},JSON.stringify(batch));
 await verifyTransfer(input(),mock);
 const internal="12345678-1234-4234-8234-123456789abc";
 await verifyTransfer(input(),mock,internal);
 assert.notEqual(ids[0],"spoof");assert.equal(ids[1],internal);
});

// Invalid purchase inputs must not get a payment challenge. GET discovery remains intact.
for(const [label,body,code,status] of [
 ["empty batch",JSON.stringify({records:[],requiredFields:["id"]}),"records_count_out_of_range",400],
 ["unsupported options",JSON.stringify({...batch,strictMode:false}),"unsupported_top_level_field",400],
 ["missing requiredFields",JSON.stringify({records:batch.records}),"required_fields_array_required",400],
 ["malformed JSON","{","invalid_json",400],
 ["non-object","null","expected_object",400],
 ["duplicate names",JSON.stringify({...batch,requiredFields:["id","id"]}),"duplicate_required_field_name",400],
 ["too many records",JSON.stringify({...batch,records:Array(11).fill({id:"x"})}),"records_count_out_of_range",400],
 ["oversized body",JSON.stringify({...batch,records:[{id:"x".repeat(4096)}]}),"body_too_large",413]
])test("unsigned direct POST rejects "+label+" without payment terms",async()=>{
 const r=await verifyTransfer(req("/validate-json","POST",{"Content-Type":"application/json"},body),env);
 assert.equal(r.status,status);cors(r);assert.equal(r.headers.get("payment-required"),null);assert.equal(r.headers.get("payment-response"),null);
 const data=await r.json();assert.equal(data.input_error,code);assert.equal(data.payment_authorized,false);assert.equal(data.execution_authorized,false);assert.deepEqual(data.example.requiredFields,["id","amount"]);
});
test("unsigned direct POST with malformed recovery key is rejected",async()=>{
 const r=await verifyTransfer(req("/validate-json","POST",{"Idempotency-Key":"invalid"},JSON.stringify(batch)),env);
 assert.equal(r.status,400);assert.equal(r.headers.get("payment-required"),null);
 assert.equal((await r.json()).input_error,"invalid_idempotency_key");
});
test("a valid batch with missing record fields remains eligible for a paid FAIL verdict",async()=>{
 const r=await verifyTransfer(req("/validate-json","POST",{},JSON.stringify({records:[{}],requiredFields:["id"]})),env);
 assert.equal(r.status,402);assert.equal(decode(r.headers.get("payment-required")).accepts[0].amount,"10000");
});

for(const [label,body] of [["bodyless",undefined],["empty string",""],["empty JSON","{}"]])test("unsigned "+label+" POST preserves scanner discovery, not purchase",async()=>{
 const r=await verifyTransfer(req("/validate-json","POST",{"Content-Type":"application/json"},body),env);
 assert.equal(r.status,402);cors(r);assert.equal(r.headers.get("AEGI-Discovery-Only"),"true");
 assert.equal(r.headers.get("PAYMENT-RESPONSE"),null);const terms=decode(r.headers.get("PAYMENT-REQUIRED"));
 assert.match(terms.error,/Discovery only/);assert.equal(terms.accepts[0].amount,"10000");
 assert.deepEqual(terms,await r.json());
});
test("operational valid POST is not marked as scanner discovery",async()=>{
 const r=await verifyTransfer(req("/validate-json","POST",{},JSON.stringify(batch)),env);
 assert.equal(r.status,402);assert.equal(r.headers.get("AEGI-Discovery-Only"),null);
});


test("Bazaar output envelope is portable while examples and payment terms remain complete", async()=>{
  for(const path of ["/validate-json","/verify-transfer"]){
    const r=await verifyTransfer(req(path,"POST",{"Content-Type":"application/json"},validBody(path)),env);
    assert.equal(r.status,402);
    assert.equal(r.headers.get("payment-response"),null);
    const d=decode(r.headers.get("payment-required"));
    assert.deepEqual(d,await r.json());
    assert.ok(d.resource.description.length <= 500, "CDP resource description limit");
    const b=d.extensions.bazaar;
    assert.deepEqual(b.schema.properties.output,{type:"object",properties:{type:{type:"string"},example:{type:"object"}},required:["type"]});
    assert.equal(b.info.output.type,"json");
    assert.match(b.info.output.example.verification_id,/^[0-9a-f]{64}$/);
    assert.equal(b.info.input.method,"POST");
    assert.equal(b.info.input.bodyType,"json");
    assert.equal(d.accepts[0].amount,"10000");
    assert.equal(d.accepts[0].network,"eip155:8453");
    assert.equal(d.accepts[0].payTo,recipient);
    if(path==="/validate-json"){
      assert.equal(b.info.output.example.status,"PASS");
      assert.deepEqual(b.info.output.example.issues,[]);
      assert.deepEqual(b.schema.properties.input.properties.body.required,["records","requiredFields"]);
      assert.equal(b.schema.properties.input.properties.body.properties.records.maxItems,10);
    }else{
      assert.equal(b.info.output.example.status,"confirmed");
      assert.deepEqual(b.schema.properties.input.properties.body.required,["transaction","recipient","amount"]);
    }
  }
});

