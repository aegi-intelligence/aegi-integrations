import test from "node:test";
import assert from "node:assert/strict";
import {paidToolCall,paidToolDefinitions} from "../payments-lab/mcp-x402-adapter.mjs";
const args={records:[{id:"synthetic"}],requiredFields:["id"]};
const name="validate_json_paid";
const terms={x402Version:2,resource:{url:"https://example.test/validate-json",description:"JSON check"},accepts:[{network:"eip155:84532",amount:"1000",scheme:"exact"}],extensions:{bazaar:{}}};
const proof={x402Version:2,resource:{url:"mcp://tool/"+name},accepted:terms.accepts[0],payload:{authorization:{nonce:"synthetic"}}};
const receipt={success:true,network:"eip155:84532",transaction:"0x"+"1".repeat(64)};
const call=(overrides={})=>paidToolCall({req:new Request("https://example.test/mcp",{method:"POST"}),env:{},name,args,meta:{},validateJson:()=>true,verifyTransfer:async req=>{
 assert.equal(new URL(req.url).pathname,"/validate-json");assert.deepEqual(await req.json(),args);assert.equal(req.headers.has("PAYMENT-SIGNATURE"),false);
 return Response.json(terms,{status:402});
},...overrides});
test("unsigned MCP call yields native dual-format challenge",async()=>{
 const r=await call();assert.equal(r.isError,true);assert.deepEqual(JSON.parse(r.content[0].text),r.structuredContent);
 assert.equal(r.structuredContent.resource.url,"mcp://tool/"+name);assert.equal(r.structuredContent.extensions,undefined);assert.deepEqual(r.structuredContent.accepts,terms.accepts);
});
test("proof and same input go to shared journal; native receipt returned",async()=>{
 const r=await call({meta:{"x402/payment":proof},verifyTransfer:async req=>{
 assert.deepEqual(JSON.parse(atob(req.headers.get("PAYMENT-SIGNATURE"))),proof);assert.deepEqual(await req.json(),args);
 assert.equal(req.headers.has("Idempotency-Key"),false);
 return Response.json({status:"PASS"},{headers:{"PAYMENT-RESPONSE":btoa(JSON.stringify(receipt))}});
 }});
 assert.deepEqual(r._meta["x402/payment-response"],receipt);assert.equal(r.structuredContent.status,"PASS");
});
test("invalid proof cannot reach journal",async()=>{
 const r=await call({meta:{"x402/payment":{...proof,resource:{url:"mcp://tool/other"}}},verifyTransfer:()=>assert.fail("must not execute")});
 assert.equal(r.isError,true);assert.equal(r.structuredContent.error,"invalid_payment_payload");
});
test("invalid arguments cannot reach journal",async()=>{
 const r=await call({args:{},validateJson:()=>null,verifyTransfer:()=>assert.fail("must not execute")});
 assert.equal(r.structuredContent.error,"invalid_tool_arguments");
});
test("mixed HTTP and MCP payment rejected",async()=>{
 const r=await call({req:new Request("https://example.test/mcp",{headers:{"PAYMENT-SIGNATURE":"synthetic"}}),verifyTransfer:()=>assert.fail("must not execute")});
 assert.equal(r.structuredContent.error,"unsupported_or_mixed_payment_transport");
});
test("uncertain settlement never requests fresh payment",async()=>{
 for(const status of [409,503]){
 const r=await call({meta:{"x402/payment":proof},verifyTransfer:()=>Response.json({}, {status})});
 assert.equal(r.isError,true);assert.equal(r.structuredContent.retry_with_new_payment,false);assert.equal(r.structuredContent.accepts,undefined);
 }
});
test("missing receipt never exposes verdict",async()=>{
 const r=await call({meta:{"x402/payment":proof},verifyTransfer:()=>Response.json({status:"PASS"})});
 assert.equal(r.isError,true);assert.equal(r.structuredContent.status,undefined);
});
test("transfer route remains separate and uses same shared journal",async()=>{
 const transfer={transaction:"0x"+"1".repeat(64),recipient:"0x"+"2".repeat(40),amount:"1000000"};
 const r=await call({name:"verify_usdc_transfer_paid",args:transfer,verifyTransfer:async req=>{
 assert.equal(new URL(req.url).pathname,"/verify-transfer");assert.deepEqual(await req.json(),transfer);return Response.json(terms,{status:402});
 }});
 assert.equal(r.structuredContent.resource.url,"mcp://tool/verify_usdc_transfer_paid");
});
test("paid tools disclose actual testnet and mainnet prices",()=>{
 const defs=paidToolDefinitions({input_schema:{}},{input_schema:{}},false);assert.equal(defs.length,2);assert.match(defs[0].description,/0\.001 test USDC/);
 assert.match(paidToolDefinitions({input_schema:{}},{input_schema:{}},true)[0].description,/0\.01 USDC on Base Mainnet/);
});
