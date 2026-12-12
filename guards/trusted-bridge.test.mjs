import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ReservationLedger,bindCommand} from "./reservation-ledger.mjs";
import {TrustedGuardBridge} from "./trusted-bridge.mjs";
const now=1000, audience="local-pilot", resultDigest="sha256:"+"b".repeat(64);
const command={scope:"tenant-1",operationId:"op-1",network:"eip155:8453",asset:"USDC",beneficiary:"merchant-1",amountUnits:"60",maxFeeUnits:"10",action:"pay.invoice",target:"invoice-1"};
const i=bindCommand(command);
const pair=()=>generateKeyPairSync("ed25519");
const mandate=pair(),receipt=pair(),unknown=pair();
const config=(scope,purpose,keyId,k)=>({scope,purpose,keyId,publicKey:k.publicKey.export({type:"spki",format:"pem"})});
const keys=[config(i.scope,"mandate","m1",mandate),config(i.scope,"receipt","r1",receipt)];
function envelope(a,k,keyId){
 const payload=Buffer.from(JSON.stringify(a)).toString("base64url");
 return {keyId,payload,signature:sign(null,Buffer.from("AEGI-ASSERTION-V1."+keyId+"."+payload),k.privateKey).toString("base64url")};
}
const base=purpose=>({version:1,audience,purpose,scope:i.scope,operationId:i.operationId,intentDigest:i.intentDigest,issuedAtMs:900,expiresAtMs:1500});
const m=(changes={},k=mandate,keyId="m1")=>envelope({...base("mandate"),network:i.network,asset:i.asset,beneficiary:i.beneficiary,action:i.action,target:i.target,maxTotalUnits:"70",...changes},k,keyId);
const r=(changes={},k=receipt,keyId="r1")=>envelope({...base("receipt"),network:i.network,asset:i.asset,beneficiary:i.beneficiary,receiptId:"provider:base:receipt-1",paidUnits:"60",actualUnits:"65",resultDigest,status:"confirmed",final:true,...changes},k,keyId);
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),"aegi-bridge-")),ledger=new ReservationLedger(join(dir,"ledger.sqlite"));
 t.after(()=>{ledger.close();rmSync(dir,{recursive:true,force:true})});
 ledger.initializeBudget(i.scope,i.network,i.asset,"100");
 return {ledger,bridge:new TrustedGuardBridge({ledger,keys,audience,clock:()=>now})};
}
const prepare=b=>{assert.equal(b.reserve(command,m()).status,"PASS");assert.equal(b.claim(command,m()).status,"PASS")};
test("authenticated reserve and claim then final receipt",t=>{const {bridge:b,ledger:l}=fixture(t);prepare(b);const s=b.reconcile(command,resultDigest,r());assert.equal(s.status,"PASS");assert.equal(s.execution_authorized,false);assert.equal(l.budget(i.scope,i.network,i.asset).remaining,"35")});
test("unsigned, forged, unknown or wrong-purpose mandate rejected",t=>{const {bridge:b}=fixture(t);for(const x of [null,m({},unknown),m({},unknown,"unknown"),m({},receipt,"r1")])assert.notEqual(b.reserve(command,x).status,"PASS")});
test("payload modification rejected",t=>{const {bridge:b}=fixture(t);const e=m();e.payload=m({maxTotalUnits:"999"}).payload;assert.notEqual(b.reserve(command,e).status,"PASS")});
test("expired, future or overly long assertions rejected",t=>{const {bridge:b}=fixture(t);for(const x of [{expiresAtMs:now},{issuedAtMs:now+1},{expiresAtMs:90000}])assert.notEqual(b.reserve(command,m(x)).status,"PASS")});
test("audience and scope binding",t=>{const {bridge:b}=fixture(t);for(const x of [{audience:"other"},{scope:"tenant-2"},{operationId:"other"}])assert.notEqual(b.reserve(command,m(x)).status,"PASS")});
test("signed mandate cannot approve wrong beneficiary or amount",t=>{const {bridge:b}=fixture(t);for(const x of [{beneficiary:"other"},{maxTotalUnits:"69"}])assert.equal(b.reserve(command,m(x)).status,"FAIL")});
test("canonical intent cannot be changed after signature",t=>{const {bridge:b}=fixture(t);assert.notEqual(b.reserve({...command,amountUnits:"59"},m()).status,"PASS")});
test("mandate replay cannot reserve or claim twice",t=>{const {bridge:b}=fixture(t);prepare(b);assert.equal(b.reserve(command,m()).status,"FAIL");assert.equal(b.claim(command,m()).status,"FAIL")});
test("unsigned or wrong-purpose receipt retains budget",t=>{const {bridge:b,ledger:l}=fixture(t);prepare(b);for(const x of [null,r({},unknown),r({},mandate,"m1")])assert.notEqual(b.reconcile(command,resultDigest,x).status,"PASS");assert.equal(l.budget(i.scope,i.network,i.asset).remaining,"30")});
test("receipt must match exact amount, beneficiary, chain and fees",t=>{const {bridge:b}=fixture(t);prepare(b);for(const x of [{paidUnits:"1"},{actualUnits:"59"},{actualUnits:"71"},{beneficiary:"other"},{network:"eip155:1"},{asset:"ETH"}])assert.equal(b.reconcile(command,resultDigest,r(x)).status,"FAIL")});
test("pending proof and wrong digest cannot settle",t=>{const {bridge:b}=fixture(t);prepare(b);for(const x of [{final:false},{status:"pending"},{resultDigest:"sha256:"+"c".repeat(64)}])assert.notEqual(b.reconcile(command,resultDigest,r(x)).status,"PASS")});
test("final receipt replay rejected",t=>{const {bridge:b}=fixture(t);prepare(b);assert.equal(b.reconcile(command,resultDigest,r()).status,"PASS");assert.equal(b.reconcile(command,resultDigest,r()).status,"FAIL")});
test("key separation enforced",t=>{const {ledger}=fixture(t);assert.throws(()=>new TrustedGuardBridge({ledger,audience,keys:[keys[0],config(i.scope,"receipt","r1",mandate)]}))});
