import test from "node:test";
import assert from "node:assert/strict";
import {createSandboxHttpHandler} from "./stripe-sandbox-http.mjs";
const token="a".repeat(48),key="b".repeat(64),url="http://localhost/sandbox/stripe/validate-json";
const req=(patch={},body="{}")=>new Request(url,{method:"POST",headers:{authorization:"Bearer "+token,"idempotency-key":key,"content-type":"application/json",...patch},body});
test("HTTP boundary requires explicit Stripe sandbox routes and passes trusted protocol selection",async()=>{
 let call;
 const handler=createSandboxHttpHandler({livemode:false,executeJson:async x=>{call=x;return{status:200,body:{status:"PASS"}}},executeTransfer:async()=>({status:200,body:{status:"confirmed"}})});
 assert.equal((await handler(req())).status,200);assert.deepEqual(call,{token,key,raw:"{}",channel:"stripe",paymentProofPresent:false});
 assert.equal((await handler(new Request("http://localhost/validate-json"))).status,404);
 assert.equal((await handler(new Request(url))).status,405);
});
test("reject malformed credentials, mixed payment headers, invalid key and oversized body before execution",async()=>{
 const no=()=>assert.fail("unexpected execution");
 const handler=createSandboxHttpHandler({livemode:false,executeJson:no,executeTransfer:no});
 for(const [patch,status] of [[{authorization:""},401],[{"payment-signature":"fake"},400],[{"x-payment":"fake"},400],[{"idempotency-key":"short"},400],[{"content-type":"text/plain"},415]])assert.equal((await handler(req(patch))).status,status);
 assert.equal((await handler(req({},"x".repeat(4097)))).status,413);
 assert.throws(()=>createSandboxHttpHandler({livemode:true,executeJson:no,executeTransfer:no}));
});
