import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign,createHash} from "node:crypto";
import {evaluateHostedGuard,guardEnabled,GUARD_URL} from "./hosted-guard.mjs";
const now=1000,scope="tenant-1";
const command={scope,operationId:"op-1",network:"eip155:8453",asset:"USDC",beneficiary:"merchant-1",amountUnits:"60",maxFeeUnits:"10",action:"pay.invoice",target:"invoice-1"};
const intentDigest="sha256:"+createHash("sha256").update(JSON.stringify(["aegi.command.v1",...Object.values(command)])).digest("hex");
const keys=["mandate","budget","expectation","receipt"].map(purpose=>({purpose,key:generateKeyPairSync("ed25519")}));
const env={AEGI_ENABLE_GUARD_PILOT:"1",AEGI_GUARD_TRUST_KEYS:JSON.stringify(keys.map(({purpose,key})=>({keyId:purpose,scope,purpose,rawPublicKey:key.publicKey.export({format:"jwk"}).x})))};
const binding={scope,operationId:command.operationId,intentDigest};
function envelope(purpose,data,overrides={}){
 const payload=Buffer.from(JSON.stringify({version:1,audience:GUARD_URL,purpose,scope,issuedAtMs:900,expiresAtMs:1500,data,...overrides})).toString("base64url");
 return {keyId:purpose,payload,signature:sign(null,Buffer.from("AEGI-HOSTED-GUARD-V1."+purpose+"."+payload),keys.find(k=>k.purpose===purpose).key.privateKey).toString("base64url")};
}
const policy={...binding,network:command.network,asset:command.asset,beneficiary:command.beneficiary,maxTotalUnits:"70",action:command.action,target:command.target,expiresAtMs:1500};
const state={...binding,network:command.network,asset:command.asset,remainingUnits:"100",operationStatus:"new",validUntilMs:1500};
const payment=()=>({guard:"payment",intent:command,policy:envelope("mandate",policy),state:envelope("budget",state)});
test("disabled by default",async()=>{assert.equal(guardEnabled({}),false);assert.equal((await evaluateHostedGuard(payment(),{},now)).status,"INCOMPLETE")});
test("authenticated payment check is advisory",async()=>{const r=await evaluateHostedGuard(payment(),env,now);assert.equal(r.status,"PASS");assert.equal(r.execution_authorized,false);assert.equal(r.budget_reserved,false)});
test("budget and mandate limits enforced",async()=>{const b=payment();b.state=envelope("budget",{...state,remainingUnits:"69"});assert.equal((await evaluateHostedGuard(b,env,now)).status,"FAIL")});
test("unsigned, tampered, expired or wrong-purpose assertions fail",async()=>{for(const p of [{...payment(),policy:policy},{...payment(),policy:{...payment().policy,payload:envelope("mandate",{...policy,maxTotalUnits:"999"}).payload}},{...payment(),policy:envelope("mandate",policy,{expiresAtMs:now})},{...payment(),state:envelope("mandate",state)}])assert.notEqual((await evaluateHostedGuard(p,env,now)).status,"PASS")});
test("modified actual command does not match signed policy",async()=>{assert.equal((await evaluateHostedGuard({...payment(),intent:{...command,amountUnits:"59"}},env,now)).status,"FAIL")});
test("execution check matches exact command",async()=>{assert.equal((await evaluateHostedGuard({guard:"execution",intent:command,policy:envelope("mandate",policy)},env,now)).status,"PASS")});
test("proof needs distinct expected and receipt assertions",async()=>{const e={...binding,resultDigest:"sha256:"+"a".repeat(64),source:"operator-ledger"};const p={guard:"proof",expected:envelope("expectation",e),evidence:envelope("receipt",{...e,status:"confirmed",final:true})};assert.equal((await evaluateHostedGuard(p,env,now)).status,"PASS");p.evidence=envelope("receipt",{...e,status:"confirmed",final:false});assert.equal((await evaluateHostedGuard(p,env,now)).status,"INCOMPLETE")});
test("key cannot be reused across purposes",async()=>{const list=JSON.parse(env.AEGI_GUARD_TRUST_KEYS);list[1].rawPublicKey=list[0].rawPublicKey;assert.notEqual((await evaluateHostedGuard(payment(),{...env,AEGI_GUARD_TRUST_KEYS:JSON.stringify(list)},now)).status,"PASS")});

test("public fixture keys and preview flag can never enable a live route",()=>{
 const fixtureKeys=JSON.stringify(JSON.parse(env.AEGI_GUARD_TRUST_KEYS).map(k=>({...k,keyId:"preview-fixture-"+k.keyId,scope:"public-testnet-fixture"})));
 const fixture={...env,AEGI_GUARD_TRUST_KEYS:fixtureKeys,AEGI_GUARD_PREVIEW_ONLY:"1",AEGI_ENABLE_MAINNET_SETTLEMENT:"0"};
 assert.equal(guardEnabled(fixture),true);
 assert.equal(guardEnabled({...fixture,AEGI_ENABLE_MAINNET_SETTLEMENT:"1"}),false);
 assert.equal(guardEnabled({...fixture,AEGI_GUARD_PREVIEW_ONLY:"0"}),false);
 assert.equal(guardEnabled({...fixture,AEGI_ENABLE_MAINNET_SETTLEMENT:undefined}),false);
});
