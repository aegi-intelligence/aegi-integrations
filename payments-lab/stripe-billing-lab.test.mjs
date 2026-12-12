import test from "node:test";
import assert from "node:assert/strict";
import {buildSandboxPreview} from "./stripe-billing-lab.mjs";
const event=(id,route="/validate-json",overrides={})=>({id,route,livemode:false,customerRef:"demo",month:"2026-12",billingChannel:"stripe",executionState:"completed",billable:true,...overrides});
const batch=(events,overrides={})=>({livemode:false,customerRef:"demo",month:"2026-12",events,...overrides});
test("aggregate 1000 distinct billable checks to USD 10",()=>{
 const events=Array.from({length:1000},(_,i)=>event("evt"+i,i<800?"/validate-json":"/verify-transfer"));
 const result=buildSandboxPreview(batch(events));
 assert.equal(result.total_minor,1000);assert.equal(result.count,1000);
 assert.deepEqual(result.preview.invoice_items.map(x=>[x.unit_amount,x.quantity]),[[1,800],[1,200]]);
});
test("deduplicate exact event IDs",()=>assert.equal(buildSandboxPreview(batch([event("a"),event("a")])).count,1));
test("reject conflicting reuse of event ID",()=>assert.throws(()=>buildSandboxPreview(batch([event("a"),event("a","/verify-transfer")]))));
test("reject live, x402, uncompleted and nonbillable events",()=>{
 for(const patch of [{livemode:true},{billingChannel:"x402"},{executionState:"failed"},{billable:false},{customerRef:"other"},{month:"2026-11"},{route:"/health"}])
  assert.throws(()=>buildSandboxPreview(batch([event("a","/validate-json",patch)])));
 assert.throws(()=>buildSandboxPreview(batch([],{livemode:true})));
});
test("empty batch produces no charges",()=>assert.deepEqual(buildSandboxPreview(batch([])),{count:0,total_minor:0,preview:{currency:"usd",invoice_items:[]}}));
test("reject invalid identifiers and months",()=>{
 assert.throws(()=>buildSandboxPreview(batch([event("")])));
 assert.throws(()=>buildSandboxPreview(batch([],{month:"2026-13"})));
});
