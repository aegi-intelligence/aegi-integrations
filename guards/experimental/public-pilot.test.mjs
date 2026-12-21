import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { TRANSPORT_PATH, SETTLEMENT_PATH, pilotOffers, pilotEnabled, evaluatePilot } from "./public-pilot.mjs";
import { USDC, CHAIN, AUTH_USED, TRANSFER } from "./settlement-evidence.mjs";
import { addressTopic } from "./common.mjs";
import { merchantOpenApi,merchantManifest,merchantGuide } from "../../payments-lab/merchant-discovery.mjs";

// Local-only Cloudflare Durable Object shim backed by real in-memory SQLite.
// The network is completely mocked; no transactions/signatures/RPC calls leave
// the process. This tests the real Worker journal logic, not the live facilitator.
registerHooks({resolve(specifier,context,nextResolve) {
  if(specifier==="cloudflare:workers")return {url:"data:text/javascript,export class DurableObject%7Bconstructor(ctx,env)%7Bthis.ctx=ctx;this.env=env%7D%7D",shortCircuit:true};
  return nextResolve(specifier,context);
}});
const {verifyTransfer,AegiPaymentJournal,x402Manifest}=await import("../../x402-worker.mjs");
const h=c=>"0x"+c.repeat(64), a=c=>"0x"+c.repeat(40);
const owner=a("9"), wallet=a("8"), feeTx=h("9");
const origin="https://aegi-integrations.malglaivecyril.workers.dev";
const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_PROD_RECIPIENT:owner,
  AEGI_ENABLE_TRANSPORT_GUARD_PILOT:"1",AEGI_ENABLE_SETTLEMENT_EVIDENCE_PILOT:"1"};
const transport=pilotOffers[0].input_example, settlement=pilotOffers[1].input_example;
const blockHash=h("7"), txHash=settlement.transaction;
const baseLog={address:USDC,transactionHash:txHash,blockHash,removed:false};
const receipt={transactionHash:txHash,blockHash,blockNumber:"0x64",status:"0x1",logs:[
 {...baseLog,logIndex:"0x6",topics:[AUTH_USED,addressTopic(settlement.payer),settlement.nonce],data:"0x"},
 {...baseLog,logIndex:"0x7",topics:[TRANSFER,addressTopic(settlement.payer),addressTopic(settlement.recipient)],data:"0x"+BigInt(settlement.amount).toString(16).padStart(64,"0")}
]};
function harness({missingReceipt=false}={}){
 const db=new DatabaseSync(":memory:");const counts={verify:0,settle:0,rpc:0,journal:0};
 const sql={exec(query,...args){const rows=db.prepare(query).all(...args);return {toArray:()=>rows,one:()=>rows[0]};}};
 const config={...env};
 const journal=new AegiPaymentJournal({storage:{sql,sync:async()=>{}},waitUntil:()=>{}},config);
 config.AEGI_PAYMENT_JOURNAL={getByName:network=>{assert.equal(network,CHAIN);return {fetch:r=>{counts.journal++;return journal.fetch(r);}}}};
 const original=globalThis.fetch;
 globalThis.fetch=async (url,options)=>{
  const parsed=JSON.parse(options.body), u=new URL(url);
  if(u.hostname==="facilitator.payai.network"&&u.pathname.endsWith("/verify")){counts.verify++;return Response.json({isValid:true});}
  if(u.hostname==="facilitator.payai.network"&&u.pathname.endsWith("/settle")){counts.settle++;return Response.json({success:true,network:CHAIN,payer:wallet,transaction:feeTx});}
  if(!["base-rpc.publicnode.com","mainnet.base.org"].includes(u.hostname))throw Error("unexpected network");
  counts.rpc++;
  const result=parsed.method==="eth_chainId"?"0x2105":parsed.method==="eth_blockNumber"?"0x66":
    parsed.method==="eth_getTransactionReceipt"?(missingReceipt?null:receipt):
    parsed.method==="eth_getBlockByNumber"?(parsed.params[0]==="finalized"?{number:"0x65",hash:h("6")}:parsed.params[0]==="latest"?{number:"0x66",timestamp:"0x"+Math.floor(Date.now()/1000).toString(16)}:{number:"0x64",hash:blockHash}):null;
  return Response.json({jsonrpc:"2.0",id:1,result});
 };
 let nonce=0;
 function proof(path){
   nonce++;
   return btoa(JSON.stringify({x402Version:2,resource:{url:origin+path},
     accepted:{network:CHAIN,asset:USDC,scheme:"exact",amount:"10000",payTo:owner},
     payload:{authorization:{from:wallet,to:owner,value:"10000",nonce:"0x"+nonce.toString(16).padStart(64,"0")},signature:"fixture-not-a-real-signature"}}));
 }
 async function request(path,body,signature,key,method="POST"){
   const headers={"Content-Type":"application/json"};if(signature)headers["PAYMENT-SIGNATURE"]=signature;if(key)headers["Idempotency-Key"]=key;
   return verifyTransfer(new Request(origin+path,{method,headers,...(method==="POST"?{body:JSON.stringify(body)}:{})}),config);
 }
 return {counts,config,proof,request,close(){globalThis.fetch=original;db.close();}};
}
test("pilot disabled by default; independently enabled; no mainnet no offer",()=>{
 assert.equal(pilotEnabled({},TRANSPORT_PATH),false);
 assert.equal(pilotEnabled({...env,AEGI_ENABLE_TRANSPORT_GUARD_PILOT:"0"},TRANSPORT_PATH),false);
 assert.equal(pilotEnabled(env,SETTLEMENT_PATH),true);
 assert.equal(pilotEnabled({...env,AEGI_ENABLE_MAINNET_SETTLEMENT:"0"},SETTLEMENT_PATH),false);
});
test("merchant discovery only advertises enabled pilot paths and matches schemas",async()=>{
 const original={info:{title:"test"},paths:Object.fromEntries(["/validate-json","/verify-transfer"].map(path=>[path,{post:{responses:{"200":{},"402":{}}}}]))};
 const off={...env,AEGI_ENABLE_TRANSPORT_GUARD_PILOT:"0"};
 const doc=merchantOpenApi(original,off);
 assert.equal(doc.paths[TRANSPORT_PATH],undefined);
 assert.deepEqual(doc.paths[SETTLEMENT_PATH].post.requestBody.content["application/json"].schema,pilotOffers[1].input_schema);
 assert.equal(doc.paths[SETTLEMENT_PATH].post["x-payment-info"].price.amount,"0.01");
 const manifest=await (await merchantManifest(new Request(origin+"/.well-known/x402"),off)).json();
 assert.ok(manifest.resources.includes(origin+SETTLEMENT_PATH));assert.ok(!manifest.resources.includes(origin+TRANSPORT_PATH));
 const guide=await merchantGuide(off).text();assert.match(guide,/\/settlement-evidence/);assert.doesNotMatch(guide,/\/transport-guard/);
});
test("HTTP discovery and preflight do not call journal, RPC or facilitator",async()=>{
 const h=harness();try{
   const unsigned=await h.request(TRANSPORT_PATH,transport);assert.equal(unsigned.status,402);
   assert.equal((await unsigned.json()).accepts[0].amount,"10000");
   const get=await h.request(SETTLEMENT_PATH,undefined,null,null,"GET");assert.equal(get.status,402);assert.equal(get.headers.get("AEGI-Discovery-Only"),"true");
   const malformed=await h.request(TRANSPORT_PATH,{incomingVersion:"11"});assert.equal(malformed.status,400);
   const manifest=await x402Manifest(new Request(origin+"/.well-known/x402.json"),h.config);
   assert.equal((await manifest.json()).resources.filter(r=>r.url.endsWith(TRANSPORT_PATH)||r.url.endsWith(SETTLEMENT_PATH)).length,2);
   assert.deepEqual(h.counts,{verify:0,settle:0,rpc:0,journal:0});
 }finally{h.close();}
});
test("paid transport path, same-payment recovery, cross-route replay and disabled recovery",async()=>{
 const h=harness();try{
   const proof=h.proof(TRANSPORT_PATH),key="a".repeat(64);
   const paid=await h.request(TRANSPORT_PATH,transport,proof,key);assert.equal(paid.status,200);
   const body=await paid.json();assert.equal(body.status,"FAIL");assert.equal(body.input_authority,"caller_supplied");assert.equal(body.execution_authorized,false);
   assert.equal(h.counts.settle,1);assert.ok(paid.headers.has("PAYMENT-RESPONSE"));
   const repeat=await h.request(TRANSPORT_PATH,transport,proof,key);assert.equal(repeat.status,200);assert.equal((await repeat.json()).recovered,true);assert.equal(h.counts.settle,1);
   const replay=await h.request(TRANSPORT_PATH,transport,proof,"c".repeat(64));assert.equal(replay.status,409);assert.equal(h.counts.verify,1);assert.equal(h.counts.settle,1);
   const cross=await h.request(SETTLEMENT_PATH,settlement,proof,key);assert.equal(cross.status,409);assert.equal(h.counts.settle,1);
   h.config.AEGI_ENABLE_TRANSPORT_GUARD_PILOT="0";
   const recovery=await h.request(TRANSPORT_PATH,transport,null,key);assert.equal(recovery.status,200);assert.equal((await recovery.json()).recovered,true);
   const fresh=await h.request(TRANSPORT_PATH,transport,h.proof(TRANSPORT_PATH),"b".repeat(64));assert.equal(fresh.status,404);
   assert.equal(h.counts.settle,1);
 }finally{h.close();}
});
test("paid settlement check verifies observed event pair before fee settlement",async()=>{
 const h=harness();try{
   const response=await h.request(SETTLEMENT_PATH,settlement,h.proof(SETTLEMENT_PATH));
   assert.equal(response.status,200);const body=await response.json();
   assert.equal(body.status,"MATCH");assert.equal(body.proof_scope,"receipt_event_pair_only");assert.equal(body.request_linked,false);assert.equal(body.delivery_attested,false);
   assert.equal(h.counts.settle,1);
   const wrong=await h.request(SETTLEMENT_PATH,{...settlement,amount:"10001"},h.proof(SETTLEMENT_PATH));
   assert.equal(wrong.status,200);assert.equal((await wrong.json()).status,"MISMATCH");assert.equal(h.counts.settle,2);
 }finally{h.close();}
});
test("missing RPC receipt fails closed without charging",async()=>{
 const h=harness({missingReceipt:true});try{
  const response=await h.request(SETTLEMENT_PATH,settlement,h.proof(SETTLEMENT_PATH));
  assert.equal(response.status,503);assert.equal(h.counts.settle,0);assert.equal(response.headers.has("PAYMENT-RESPONSE"),false);
 }finally{h.close();}
});
test("resource mismatch blocks before verify and settlement",async()=>{
 const h=harness();try{const r=await h.request(TRANSPORT_PATH,transport,h.proof(SETTLEMENT_PATH));assert.equal(r.status,402);assert.equal(h.counts.verify,0);assert.equal(h.counts.settle,0);}finally{h.close();}
});
test("existing JSON path still gives existing paid verdict in mocked journal",async()=>{
 const h=harness();try{
  const r=await h.request("/validate-json",{records:[{id:"1"}],requiredFields:["id"]},h.proof("/validate-json"));
  assert.equal(r.status,200);assert.equal((await r.json()).status,"PASS");assert.equal(h.counts.settle,1);
 }finally{h.close();}
});
test("finalized pair adapter does not mix RPC sources and fails closed on wrong chain",async()=>{
 const calls=[];
 const out=await evaluatePilot(SETTLEMENT_PATH,settlement,async(url,o)=>{
   const req=JSON.parse(o.body);calls.push([url,req.method]);
   return Response.json({jsonrpc:"2.0",id:1,result:req.method==="eth_chainId"?"0x1":req.method==="eth_getTransactionReceipt"?receipt:{number:"0x65",hash:h("6")}});
 });
 assert.equal(out,null);assert.equal(calls.filter(x=>x[1]==="eth_getBlockByNumber").length,2);
});
