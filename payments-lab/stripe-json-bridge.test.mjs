import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {SandboxUsageLedger} from "./stripe-usage-ledger.mjs";
import {buildSandboxPreview} from "./stripe-billing-lab.mjs";
import {createSandboxJsonBridge} from "./stripe-json-bridge.mjs";
// Same offline Cloudflare import substitution as the existing interoperability suite.
const original=await readFile(new URL("../x402-worker.mjs",import.meta.url),"utf8");
const source=original.replace('import { DurableObject } from "cloudflare:workers";','class DurableObject {}')
 .replace(/from "\.\/guards\/hosted-guard\.mjs"/g,()=> 'from "'+new URL("../guards/hosted-guard.mjs",import.meta.url).href+'"');
assert.notEqual(source,original);
const {validateJson}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
const token="synthetic-local-test-token-not-a-secret";
const tokenDigest=createHash("sha256").update(token).digest("hex");
const request=(key="a",patch={})=>({token,key:key.repeat(64),raw:JSON.stringify({records:[{id:"a"}],requiredFields:["id"]}),channel:"stripe",paymentProofPresent:false,...patch});
const period={livemode:false,customerRef:"demo",month:"2026-12"};
async function withBridge(fn,validator=validateJson){
 const db=new DatabaseSync(":memory:");
 const ledger=new SandboxUsageLedger({exec(sql,...args){const s=db.prepare(sql);const rows=/^(SELECT|PRAGMA)\b|\bRETURNING\b/i.test(sql.trim())?s.all(...args):(s.run(...args),[]);return{toArray:()=>rows};}});
 let now="2026-12-12T12:00:00Z",calls=0;
 const execute=createSandboxJsonBridge({...period,tokenDigest,ledger,clock:()=>new Date(now),validateJson:input=>{calls++;return validator(input);}});
 try{await fn({execute,ledger,count:()=>calls,advance:()=>{now="2027-01-01T12:00:00Z";},preview:()=>buildSandboxPreview({...period,events:ledger.completedEvents(period)})});}finally{db.close();}
}
test("real JSON validator PASS and FAIL yield two billable checks",()=>withBridge(async({execute,preview})=>{
 assert.equal((await execute(request())).body.status,"PASS");
 assert.equal((await execute(request("b",{raw:'{"records":[{}],"requiredFields":["id"]}'}))).body.status,"FAIL");
 assert.equal(preview().total_minor,2);
}));
test("concurrent retry and month rollover never execute again",()=>withBridge(async({execute,count,preview,advance})=>{
 const results=await Promise.all([execute(request()),execute(request())]);
 assert.ok(results.some(r=>r.body.status==="PASS"));assert.equal(count(),1);
 advance();assert.equal((await execute(request())).body.status,"already_completed");assert.equal(count(),1);assert.equal(preview().count,1);
}));
test("modified payload with same key is rejected",()=>withBridge(async({execute,count})=>{
 await execute(request());assert.equal((await execute(request("a",{raw:'{"records":[{"id":"other"}],"requiredFields":["id"]}'}))).status,409);assert.equal(count(),1);
}));
test("unauthorized and mixed-channel attempts never execute",()=>withBridge(async({execute,count,preview})=>{
 for(const patch of [{token:"wrong"},{channel:"x402"},{paymentProofPresent:true},{paymentProofPresent:undefined}]){
  assert.ok([400,401].includes((await execute(request("a",patch))).status));
 }assert.equal(count(),0);assert.equal(preview().count,0);
}));
test("malformed and invalid inputs excluded from billing",()=>withBridge(async({execute,preview})=>{
 assert.equal((await execute(request("a",{raw:"{"}))).status,400);
 assert.equal((await execute(request("b",{raw:"{}"}))).status,400);
 assert.equal((await execute(request("c",{raw:"x".repeat(4097)}))).status,413);
 assert.equal(preview().count,0);
}));
test("system failure is excluded and never replayed",()=>withBridge(async({execute,count,preview})=>{
 assert.equal((await execute(request())).status,503);
 assert.equal((await execute(request())).status,409);assert.equal(count(),1);assert.equal(preview().count,0);
},()=>{throw Error("synthetic failure");}));
test("live configuration rejected",()=>assert.throws(()=>createSandboxJsonBridge({livemode:true,customerRef:"demo",tokenDigest,ledger:{},validateJson})));
