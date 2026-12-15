import test from "node:test";
import assert from "node:assert/strict";
import {selectProvider,createTransport} from "./cdp-facilitator.mjs";
const config={network:"eip155:8453",path:"/validate-json",enabled:"1",provider:"cdp"};
const body={x402Version:2,paymentPayload:{x402Version:2},paymentRequirements:{network:"eip155:8453",amount:"10000",asset:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",scheme:"exact",payTo:"0x"+"1".repeat(40)}};
test("disabled by default and isolated to explicit mainnet routes",()=>{
 assert.equal(selectProvider({...config,enabled:undefined}),"existing");
 assert.equal(selectProvider({...config,path:"/guard-check"}),"existing");
 assert.equal(selectProvider({...config,network:"eip155:84532"}),"existing");
 assert.equal(selectProvider(config),"cdp");
 assert.equal(selectProvider({...config,provider:"payai"}),"payai");
 assert.throws(()=>selectProvider({...config,provider:"other"}));
});
test("CDP requires explicit credentials",()=>assert.throws(()=>createTransport({provider:"cdp"})));
test("JWT bound to official path and method, same provider, unchanged price",async()=>{
 const auth=[],calls=[];
 const t=createTransport({provider:"cdp",apiKeyId:"test",apiKeySecret:"synthetic",generateJwt:async a=>{auth.push(a);return "synthetic-token"},fetchImpl:async(url,o)=>{calls.push({url,...o});return Response.json({success:true})}});
 await t.supported();await t.verify(body);await t.settle(body);
 assert.deepEqual(auth.map(a=>[a.requestMethod,a.requestHost,a.requestPath]),[["GET","api.cdp.coinbase.com","/platform/v2/x402/supported"],["POST","api.cdp.coinbase.com","/platform/v2/x402/verify"],["POST","api.cdp.coinbase.com","/platform/v2/x402/settle"]]);
 assert.ok(calls.every(c=>c.headers.Authorization==="Bearer synthetic-token"&&c.redirect==="error"));
 assert.deepEqual(JSON.parse(calls[2].body),body);
});
test("PayAI does not receive CDP credentials",async()=>{
 const t=createTransport({provider:"payai",apiKeyId:"test",apiKeySecret:"synthetic",generateJwt:()=>{throw Error("must not sign")},fetchImpl:async(u,o)=>{assert.equal(u,"https://facilitator.payai.network/verify");assert.equal(o.headers.Authorization,undefined);return Response.json({isValid:true})}});
 assert.equal((await t.verify(body)).isValid,true);
});
test("settle uncertainty is terminal and does not retry or fall back",async()=>{
 let count=0;
 const t=createTransport({provider:"cdp",apiKeyId:"test",apiKeySecret:"synthetic",generateJwt:async()=>"synthetic",fetchImpl:async()=>{count++;throw Error("secret upstream error")}});
 await assert.rejects(t.settle(body),/^Error: settlement_uncertain$/);
 assert.equal(count,1);
});
test("price/network guard rejects before any request",async()=>{
 const t=createTransport({provider:"payai",fetchImpl:()=>{throw Error("must not call")}});
 await assert.rejects(t.verify({...body,paymentRequirements:{...body.paymentRequirements,amount:"1000"}}),/unsupported payment requirements/);
});
