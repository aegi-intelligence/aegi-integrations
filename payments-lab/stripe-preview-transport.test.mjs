import test from "node:test";
import assert from "node:assert/strict";
import {previewSandboxStripe} from "./stripe-preview-transport.mjs";
const item={description:"AEGI sandbox 2026-12 — JSON integrity checks",currency:"usd",unit_amount:1,quantity:2};
const cfg={livemode:false,apiKey:"sk_test_syntheticOnly",customerId:"cus_synthetic",aggregation:{count:2,total_minor:2,preview:{currency:"usd",invoice_items:[item]}}};
const invoice={id:"upcoming_synthetic",object:"invoice",livemode:false,status:"draft",customer:"cus_synthetic",currency:"usd",total:2,subtotal:2,amount_paid:0,attempted:false,status_transitions:{finalized_at:null},lines:{has_more:false,data:[{description:item.description,quantity:2,amount:2,currency:"usd",livemode:false}]}};
test("test-only transport sends and reconciles usage",async()=>{
 const result=await previewSandboxStripe({...cfg,transport:async(url,request)=>{
 assert.equal(url,"https://api.stripe.com/v1/invoices/create_preview");
 assert.equal(request.redirect,"manual");assert.equal(request.body.get("invoice_items[0][quantity]"),"2");
 assert.equal(request.body.get("automatic_tax[enabled]"),"false");
 return Response.json(invoice);
 }});
 assert.equal(result.total_minor,2);assert.equal(result.amount_paid,0);
});
test("reject live key or configuration before network",async()=>{
 for(const patch of [{livemode:true},{apiKey:"sk_live_syntheticOnly"},{customerId:"other"}])await assert.rejects(previewSandboxStripe({...cfg,...patch,transport:()=>{assert.fail("unexpected network");}}));
});
test("reject inconsistent or paid response",async()=>{
 for(const patch of [{livemode:true},{total:3},{amount_paid:2},{customer:"cus_other"},{attempted:true},{lines:{has_more:false,data:[]}}])await assert.rejects(previewSandboxStripe({...cfg,transport:async()=>Response.json({...invoice,...patch})}));
});

test("redirects and HTTP failures are rejected without exposing response body",async()=>{
 for(const code of [302,401,403,400])await assert.rejects(previewSandboxStripe({...cfg,transport:async()=>new Response("synthetic private data",{status:code,headers:{Location:"https://example.invalid"}})}),e=>e.code==="stripe_http_rejected"&&e.httpStatus===code&&!e.message.includes("private"));
 await assert.rejects(previewSandboxStripe({...cfg,transport:async()=>{throw Error("synthetic secret");}}),e=>e.code==="stripe_transport_failed"&&!e.message.includes("secret"));
});
