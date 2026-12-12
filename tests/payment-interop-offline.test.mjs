import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Buffer } from "node:buffer";

// Execute the actual HTTP wrapper offline; the journal binding is a strict fake.
// No wallet, RPC, facilitator, secrets or live network are used.
const original = await readFile(new URL("../x402-worker.mjs", import.meta.url), "utf8");
const source = original.replace('import { DurableObject } from "cloudflare:workers";', 'class DurableObject {}').replace('"./guards/hosted-guard.mjs"', JSON.stringify(new URL("../guards/hosted-guard.mjs", import.meta.url).href));
assert.notEqual(source, original, "Cloudflare import must be replaced for Node");
const { verifyTransfer, safeFacilitatorReason } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const base = "https://aegi-integrations.malglaivecyril.workers.dev";
const recipient = "0x" + "1".repeat(40);
const env = {AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_PROD_RECIPIENT:recipient,
  AEGI_PAYMENT_JOURNAL:{getByName(){throw new Error("unexpected journal invocation")}}};
const req = (path, method, headers = {}, body) => new Request(base+path,{method,headers,...(body===undefined?{}:{body})});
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
    const r=await verifyTransfer(req(path,"POST",{"Content-Type":"application/json","Origin":"https://example.test"},"{}"),env);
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
    const r=await verifyTransfer(req(path,"POST",{"X-PAYMENT":"synthetic-not-a-signature"},"{}"),env);
    assert.equal(r.status,402);
    assert.equal(decode(r.headers.get("payment-required")).x402Version,2);
  });
  test(path + " signed routing preserves journal receipt without treating the fake as settlement",async()=>{
    let calls=0;
    const mock={...env,AEGI_PAYMENT_JOURNAL:{getByName(network){assert.equal(network,"eip155:8453");return {fetch(request){calls++;assert.equal(request.headers.get("payment-signature"),"synthetic-proof");
      return Response.json({status:"SIMULATED"},{headers:{"PAYMENT-RESPONSE":"synthetic-receipt","Cache-Control":"no-store"}});}}}}};
    const r=await verifyTransfer(req(path,"POST",{"PAYMENT-SIGNATURE":"synthetic-proof"},"{}"),mock);
    assert.equal(calls,1);assert.equal(r.status,200);cors(r);
    assert.equal(r.headers.get("payment-response"),"synthetic-receipt");
    assert.equal((await r.json()).status,"SIMULATED");
  });
}
test("signed GET discovery never invokes the journal",async()=>{
  const r=await verifyTransfer(req("/validate-json","GET",{"PAYMENT-SIGNATURE":"synthetic-proof"}),env);
  assert.equal(r.status,402);cors(r);
});
test("missing recipient is fail-closed and browser-readable",async()=>{
  const r=await verifyTransfer(req("/validate-json","POST",{},"{}"),{});
  assert.equal(r.status,503);cors(r);
  assert.equal(r.headers.get("payment-response"),null);
});
test("unsupported method stays 405",async()=>{
  const r=await verifyTransfer(req("/verify-transfer","GET"),env);
  assert.equal(r.status,405);cors(r);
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
 const input=()=>req("/validate-json","POST",{"PAYMENT-SIGNATURE":"synthetic-proof","x-aegi-attempt-id":"spoof"},"{}");
 await verifyTransfer(input(),mock);
 const internal="12345678-1234-4234-8234-123456789abc";
 await verifyTransfer(input(),mock,internal);
 assert.notEqual(ids[0],"spoof");assert.equal(ids[1],internal);
});
