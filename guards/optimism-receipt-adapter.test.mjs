import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {OptimismReceiptAdapter,createOptimismRpc,expectedOptimismResult,OPTIMISM_USDC} from "./optimism-receipt-adapter.mjs";
import {ReservationLedger,bindCommand} from "./reservation-ledger.mjs";
import {TrustedGuardBridge} from "./trusted-bridge.mjs";
const now=1000,scope="tenant-1",audience="pilot";
const sender="0x"+"1".repeat(40),beneficiary="0x"+"2".repeat(40),txHash="0x"+"a".repeat(64),blockHash="0x"+"b".repeat(64);
const cmd={scope,operationId:"op-1",network:"eip155:10",asset:OPTIMISM_USDC,beneficiary,amountUnits:"60",maxFeeUnits:"0",action:"pay.invoice",target:"invoice-1"};
const topic=a=>"0x"+"0".repeat(24)+a.slice(2);
const log={address:OPTIMISM_USDC,topics:["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",topic(sender),topic(beneficiary)],data:"0x"+"3c".padStart(64,"0"),removed:false,transactionHash:txHash,blockHash,logIndex:"0x1"};
const receipt={transactionHash:txHash,blockHash,blockNumber:"0x10",status:"0x1",logs:[log]};
const key=generateKeyPairSync("ed25519");
function rpc(overrides={}){
 return async(method,params)=>{
  if(method==="eth_chainId")return overrides.chain??"0xa";
  if(method==="eth_getTransactionReceipt")return Object.hasOwn(overrides,"receipt")?overrides.receipt:receipt;
  if(params[0]==="finalized")return {number:overrides.finalized??"0x20",hash:blockHash};
  return {number:"0x10",hash:overrides.blockHash??blockHash};
 };
}
const adapter=(overrides={})=>new OptimismReceiptAdapter({rpc:rpc(overrides),privateKey:key.privateKey.export({type:"pkcs8",format:"pem"}),scope,keyId:"r1",audience,sender,clock:()=>now});
test("attest matching finalized transfer",async()=>{const r=await adapter().attest(cmd,txHash);assert.equal(r.status,"PASS");assert.equal(r.execution_authorized,false);assert.equal(r.envelope.keyId,"r1")});
test("wrong chain, missing receipt, not final, reorg or reverted",async()=>{for(const x of [{chain:"0x1"},{receipt:null},{finalized:"0xf"},{blockHash:"0x"+"c".repeat(64)},{receipt:{...receipt,status:"0x0"}}])assert.notEqual((await adapter(x).attest(cmd,txHash)).status,"PASS")});
test("wrong asset event, sender, beneficiary, amount, removed or duplicate",async()=>{for(const logs of [[{...log,address:"0x"+"3".repeat(40)}],[{...log,topics:[log.topics[0],topic(beneficiary),topic(beneficiary)]}],[{...log,topics:[log.topics[0],topic(sender),topic(sender)]}],[{...log,data:"0x"+"1".padStart(64,"0")}],[{...log,removed:true}],[log,{...log,logIndex:"0x2"}]])assert.notEqual((await adapter({receipt:{...receipt,logs}}).attest(cmd,txHash)).status,"PASS")});
test("unsupported chain, asset, fee, scope or invalid transaction",async()=>{for(const c of [{...cmd,network:"eip155:8453"},{...cmd,asset:"USDC"},{...cmd,maxFeeUnits:"1"},{...cmd,scope:"other"}])assert.notEqual((await adapter().attest(c,txHash)).status,"PASS");assert.notEqual((await adapter().attest(cmd,"wrong")).status,"PASS")});
test("RPC adapter uses only read methods",async()=>{let calls=0;const r=createOptimismRpc({fetcher:async(url,opts)=>{calls++;assert.equal(opts.redirect,"error");return Response.json({jsonrpc:"2.0",id:1,result:"0xa"})}});assert.equal(await r("eth_chainId",[]),"0xa");await assert.rejects(r("eth_sendRawTransaction",["0x"]));assert.equal(calls,1);assert.throws(()=>createOptimismRpc({endpoint:"http://example.test"}))});
test("end-to-end signed mandate, reserve, claim, RPC evidence, reconcile",async t=>{
 const dir=mkdtempSync(join(tmpdir(),"aegi-op-"));const ledger=new ReservationLedger(join(dir,"db.sqlite"));t.after(()=>{ledger.close();rmSync(dir,{recursive:true,force:true})});
 ledger.initializeBudget(scope,cmd.network,cmd.asset,"100");const m=generateKeyPairSync("ed25519");
 const keys=[{scope,purpose:"mandate",keyId:"m1",publicKey:m.publicKey.export({type:"spki",format:"pem"})},{scope,purpose:"receipt",keyId:"r1",publicKey:key.publicKey.export({type:"spki",format:"pem"})}];
 const b=new TrustedGuardBridge({ledger,keys,audience,clock:()=>now}),i=bindCommand(cmd);
 const payload=Buffer.from(JSON.stringify({...i,version:1,audience,purpose:"mandate",issuedAtMs:900,expiresAtMs:1500,maxTotalUnits:"60"})).toString("base64url");
 const envelope={keyId:"m1",payload,signature:sign(null,Buffer.from("AEGI-ASSERTION-V1.m1."+payload),m.privateKey).toString("base64url")};
 assert.equal(b.reserve(cmd,envelope).status,"PASS");assert.equal(b.claim(cmd,envelope).status,"PASS");
 const r=await adapter().attest(cmd,txHash),expected=expectedOptimismResult(cmd,txHash,sender);
 assert.equal(b.reconcile(cmd,expected,r.envelope).status,"PASS");
 assert.equal(ledger.budget(scope,cmd.network,cmd.asset).remaining,"40");
 assert.equal(b.reconcile(cmd,expected,r.envelope).status,"FAIL");
});
