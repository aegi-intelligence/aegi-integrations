import test from "node:test";
import assert from "node:assert/strict";
import {merchantOpenApi,merchantManifest,merchantGuide} from "../payments-lab/merchant-discovery.mjs";
const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_PROD_RECIPIENT:"0x"+"1".repeat(40)};
const routes=["/validate-json","/verify-transfer"];
const base={openapi:"3.1.0",info:{title:"test",version:"1"},paths:Object.fromEntries([...routes,"/discover"].map(p=>[p,{post:{requestBody:{content:{"application/json":{schema:{type:"object"}}}},responses:{200:{description:"ok"},402:{description:"payment"}}}}]))};
test("declares exactly two paid operations and preserves input and original document",()=>{
 const doc=merchantOpenApi(base,env);
 assert.ok(doc.info["x-guidance"]);
 for(const p of routes){const op=doc.paths[p].post;
 assert.deepEqual(op["x-payment-info"],{protocols:[{x402:{}}],price:{mode:"fixed",currency:"USD",amount:"0.01"}});
 assert.ok(op.responses["200"].content["application/json"].schema.required.includes("status"));
 assert.ok(op.responses["402"].headers["PAYMENT-REQUIRED"]);
 assert.deepEqual(op.requestBody,base.paths[p].post.requestBody);}
 assert.equal(doc.paths["/discover"].post["x-payment-info"],undefined);
 assert.equal(base.paths[ routes[0] ].post["x-payment-info"],undefined);
});
test("mainnet configuration is required; no false merchant listing",async()=>{
 for(const bad of [{},{...env,AEGI_ENABLE_MAINNET_SETTLEMENT:"0"},{...env,AEGI_PROD_RECIPIENT:"0x"+"0".repeat(40)}]){
 const doc=merchantOpenApi(base,bad);for(const p of routes)assert.equal(doc.paths[p],undefined);
 assert.equal(merchantManifest(new Request("https://example.test/.well-known/x402"),bad).status,503);
 }
});
test("manifest lists canonical URLs; guide never authorizes payment",async()=>{
 const r=merchantManifest(new Request("https://example.test/.well-known/x402"),env);
 assert.equal(r.status,200);assert.deepEqual((await r.json()).resources.map(x=>new URL(x).pathname),routes);
 assert.match(await merchantGuide(env).text(),/Obtain authorization/);
 assert.equal(merchantManifest(new Request("https://example.test/.well-known/x402",{method:"POST"}),env).status,405);
});
