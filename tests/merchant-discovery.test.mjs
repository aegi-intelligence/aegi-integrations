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

test("recurring B2B discovery offers actionable voluntary onboarding and never authorizes payment",async()=>{
 const {stripeOffer,stripeCandidate}=await import("../payments-lab/stripe-b2b-discovery.mjs");
 assert.equal(stripeOffer.invitation_required,false);
 assert.equal(stripeOffer.automatic_registration_supported,true);
 assert.equal(stripeOffer.automatic_collection_supported,true);
 assert.equal(stripeOffer.automatic_renewal,false);
 assert.equal(stripeOffer.availability,"check_live_status");
 assert.equal(stripeOffer.payment_authorized,false);
 assert.equal(stripeOffer.execution_authorized,false);
 assert.equal(stripeOffer.price.amount,"0.01");
 assert.equal(stripeOffer.limits.contract_cap_max,10000);
 assert.equal(stripeOffer.onboarding_steps.status.required_field,"checkout_enabled");
 assert.equal(stripeOffer.onboarding_steps.status.required_value,true);
 assert.match(stripeOffer.onboarding_steps.setup.url,/\/v1\/enrollment\/setup$/);
 assert.match(stripeOffer.onboarding_steps.confirm.url,/\/v1\/enrollment\/setup-status$/);
 assert.equal(stripeCandidate(new Set(["monthly","json","validation"]),1,1,["https"]).length,1);
 assert.equal(stripeCandidate(new Set(["monthly","json"]),11,1,["https"]).length,0);
 assert.equal(stripeCandidate(new Set(["monthly","json"]),1,0.001,["https"]).length,0);
 assert.equal(stripeCandidate(new Set(["monthly","json"]),1,1,["x402"]).length,0);
 assert.equal(merchantOpenApi(base,env)["x-aegi-stripe-b2b"].payment_authorized,false);
 assert.match(await merchantGuide(env).text(),/If checkout_enabled is true/);
 const {readFile}=await import("node:fs/promises");
 const offers=JSON.parse(await readFile(new URL("../broadcast/commercial-offers.json",import.meta.url),"utf8"));
 const b2b=offers.offers.find(x=>x.id==="aegi-json-validation-b2b-v1");
 assert.equal(b2b.automatic_payments,false);
 assert.equal(b2b.price.amount,0.01);
 assert.equal(b2b.setup_url,stripeOffer.onboarding_steps.setup.url);
 assert.equal(b2b.setup_status_url,stripeOffer.onboarding_steps.confirm.url);
 assert.equal(b2b.contract_terms_url,stripeOffer.onboarding_steps.terms.url);
 assert.equal(b2b.automatic_registration_supported,true);
});

 test("native MPP metadata is live-gated and does not change x402",()=>{
 const live={...env,AEGI_ENABLE_MPP:"1",AEGI_ENABLE_MPP_MAINNET:"1",MPP_SECRET_KEY:"synthetic-offline-fixture-not-a-production-secret"};
 const doc=merchantOpenApi(base,live),op=doc.paths["/validate-json-mpp"].post;
 assert.equal(op["x-payment-info"].protocols[0].mpp.method,"evm");
 assert.equal(op["x-payment-info"].protocols[0].mpp.intent,"charge");
 assert.equal(op["x-payment-info"].price.amount,"0.01");
 assert.equal(op["x-payment-info"].offers[0].amount,"10000");
 assert.ok(op.responses["402"].headers["WWW-Authenticate"]);
 assert.ok(op.responses["200"].headers["Payment-Receipt"]);
 assert.equal(op.parameters[0].name,"Idempotency-Key");
 assert.equal(op.parameters[0].required,true);
 assert.deepEqual(op.requestBody,base.paths["/validate-json"].post.requestBody);
 for(const p of routes)assert.deepEqual(doc.paths[p],merchantOpenApi(base,env).paths[p]);
 for(const bad of [{...live,MPP_SECRET_KEY:"short"},{...live,AEGI_ENABLE_MPP:"0"},{...live,AEGI_ENABLE_MPP_MAINNET:"0"},{...live,AEGI_ENABLE_MAINNET_SETTLEMENT:"0"},{...live,AEGI_PROD_RECIPIENT:"0x"+"0".repeat(40)}])assert.equal(merchantOpenApi(base,bad).paths["/validate-json-mpp"],undefined);
 assert.equal(base.paths["/validate-json-mpp"],undefined);
});
