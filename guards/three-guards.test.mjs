import test from "node:test";
import assert from "node:assert/strict";
import {paymentGuard,executionGuard,proofGuard,allPassed} from "./three-guards.mjs";
const now = 1000;
const b={scope:"tenant-1",operationId:"order-1",intentDigest:"sha256:"+"a".repeat(64)};
const i={...b,network:"eip155:8453",asset:"USDC",beneficiary:"merchant-1",amountUnits:"1000000",maxFeeUnits:"10000"};
const p={...b,network:i.network,asset:i.asset,beneficiary:i.beneficiary,maxTotalUnits:"1010000",expiresAtMs:2000};
const s={...b,network:i.network,asset:i.asset,remainingUnits:"1010000",validUntilMs:1500,operationStatus:"new"};
const e={...b,action:"pay.invoice",target:"invoice-1"};
const ep={...e,expiresAtMs:2000};
const expected={...b,source:"trusted-ledger",resultDigest:"sha256:"+"b".repeat(64)};
const evidence={...expected,status:"confirmed",final:true};
for (const [name,args,status] of [
 ["exact limit passes",[i,p,s,now],"PASS"],
 ["fee included in limit",[i,{...p,maxTotalUnits:"1000000"},s,now],"FAIL"],
 ["budget exceeded",[i,p,{...s,remainingUnits:"1009999"},now],"FAIL"],
 ["beneficiary mismatch",[{...i,beneficiary:"other"},p,s,now],"FAIL"],
 ["asset mismatch",[{...i,asset:"other"},p,s,now],"FAIL"],
 ["network mismatch",[{...i,network:"eip155:1"},p,s,now],"FAIL"],
 ["cross-tenant state",[i,p,{...s,scope:"other"},now],"FAIL"],
 ["wrong operation",[i,p,{...s,operationId:"other"},now],"FAIL"],
 ["changed digest",[{...i,intentDigest:"sha256:"+"c".repeat(64)},p,s,now],"FAIL"],
 ["expired mandate",[i,{...p,expiresAtMs:now},s,now],"FAIL"],
 ["stale budget",[i,p,{...s,validUntilMs:now},now],"INCOMPLETE"],
 ["missing state",[i,p,null,now],"INCOMPLETE"],
 ["already paid",[i,p,{...s,operationStatus:"paid"},now],"FAIL"],
 ["reserved",[i,p,{...s,operationStatus:"reserved"},now],"FAIL"],
 ["uncertain",[i,p,{...s,operationStatus:"uncertain"},now],"FAIL"],
 ["numeric amount rejected",[{...i,amountUnits:1},p,s,now],"INCOMPLETE"],
 ["fraction rejected",[{...i,amountUnits:"1.1"},p,s,now],"INCOMPLETE"],
 ["leading zeros rejected",[{...i,amountUnits:"01"},p,s,now],"INCOMPLETE"],
 ["negative rejected",[{...i,amountUnits:"-1"},p,s,now],"INCOMPLETE"],
 ["zero blocked",[{...i,amountUnits:"0"},p,s,now],"FAIL"],
 ["wrong budget asset",[i,p,{...s,asset:"ETH"},now],"INCOMPLETE"]
]) test("payment: "+name,()=>{const r=paymentGuard(...args);assert.equal(r.status,status);assert.equal(r.execution_authorized,false)});
for (const [name,args,status] of [
 ["approved exact command",[e,ep,now],"PASS"],
 ["action mismatch",[{...e,action:"delete"},ep,now],"FAIL"],
 ["target mismatch",[{...e,target:"invoice-2"},ep,now],"FAIL"],
 ["digest mismatch",[{...e,intentDigest:"sha256:"+"d".repeat(64)},ep,now],"FAIL"],
 ["expired",[e,ep,2000],"FAIL"],
 ["missing policy",[e,null,now],"INCOMPLETE"]
]) test("execution: "+name,()=>{const r=executionGuard(...args);assert.equal(r.status,status);assert.equal(r.execution_authorized,false)});
for (const [name,args,status] of [
 ["final evidence",[expected,evidence],"PASS"],
 ["wrong source",[expected,{...evidence,source:"other"}],"FAIL"],
 ["wrong result",[expected,{...evidence,resultDigest:"sha256:"+"e".repeat(64)}],"FAIL"],
 ["not final",[expected,{...evidence,final:false}],"INCOMPLETE"],
 ["pending",[expected,{...evidence,status:"pending"}],"INCOMPLETE"],
 ["failed",[expected,{...evidence,status:"failed"}],"FAIL"],
 ["no evidence",[expected,null],"INCOMPLETE"],
 ["cross scope",[expected,{...evidence,scope:"other"}],"FAIL"]
]) test("proof: "+name,()=>{const r=proofGuard(...args);assert.equal(r.status,status);assert.equal(r.execution_authorized,false)});
test("composition is advisory and fails closed",()=>{
 const a=paymentGuard(i,p,s,now), b=executionGuard(e,ep,now), c=proofGuard(expected,evidence);
 assert.equal(allPassed(a,b,c),true);
 assert.equal(allPassed(a,proofGuard(expected,null)),false);
 assert.equal(allPassed(),false);
 assert.equal(allPassed({status:"PASS"}),false);
});
