import assert from "node:assert/strict";
import {createPrivateKey,createHash,sign} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {GUARD_URL,GUARD_TOOL} from "./hosted-guard.mjs";

// Public deterministic fixture, strictly testnet only. Never a real wallet.
// Restrict network traffic to this one non-production branch preview.
const base="https://feat-three-guard-preflight-pilot-aegi-integrations.malglaivecyril.workers.dev";
const scope="public-testnet-fixture";
const command={scope,operationId:"remote-qualification",network:"eip155:10",asset:"USDC",beneficiary:"test-merchant",amountUnits:"60",maxFeeUnits:"10",action:"pay.invoice",target:"test-invoice"};
const intentDigest="sha256:"+createHash("sha256").update(JSON.stringify(["aegi.command.v1",...Object.values(command)])).digest("hex");
const binding={scope,operationId:command.operationId,intentDigest};
const policy={...binding,network:command.network,asset:command.asset,beneficiary:command.beneficiary,maxTotalUnits:"70",action:command.action,target:command.target};
const state={...binding,network:command.network,asset:command.asset,remainingUnits:"100",operationStatus:"new"};
function envelope(purpose,data,expired=false){
 const seed=createHash("sha256").update("AEGI PUBLIC TESTNET FIXTURE v1 "+purpose).digest();
 const key=createPrivateKey({key:Buffer.concat([Buffer.from("302e020100300506032b657004220420","hex"),seed]),format:"der",type:"pkcs8"});
 const now=Date.now(),keyId="preview-fixture-"+purpose;
 const payload=Buffer.from(JSON.stringify({version:1,audience:GUARD_URL,purpose,scope,issuedAtMs:now-1000,expiresAtMs:expired?now-1:now+30000,data})).toString("base64url");
 return {keyId,payload,signature:sign(null,Buffer.from("AEGI-HOSTED-GUARD-V1."+keyId+"."+payload),key).toString("base64url")};
}
const payment=expired=>({guard:"payment",intent:command,policy:envelope("mandate",policy),state:envelope("budget",state,expired)});
const execution=()=>({guard:"execution",intent:command,policy:envelope("mandate",policy)});
const proofCheck=()=>{const e={...binding,source:"ledger",resultDigest:"sha256:"+"a".repeat(64)};return {guard:"proof",expected:envelope("expectation",e),evidence:envelope("receipt",{...e,status:"confirmed",final:true})}};
const post=(path,body,headers={})=>fetch(base+path,{method:"POST",redirect:"error",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
async function challenge(body){
 const r=await post("/guard-check",body);
 if(r.status!==402)throw Error("preview status "+r.status);
 const terms=JSON.parse(atob(r.headers.get("PAYMENT-REQUIRED")||""));
 // Never continue if any paid terms are on a real network.
 assert.equal(terms.resource.url,base+"/guard-check");
 assert.equal(terms.accepts[0].network,"eip155:84532");
 assert.equal(terms.accepts[0].amount,"1000");
 assert.equal(r.headers.get("PAYMENT-RESPONSE"),null);
 return terms;
}
let terms,reason;
for(let n=0;n<40;n++){
 try{terms=await challenge(payment(false));break}catch(e){reason=e.message;await delay(3000)}
}
if(!terms)throw Error("testnet preview not ready: "+reason);
await challenge(execution());await challenge(proofCheck());
console.log("PASS remote preview: three unsigned testnet challenges, no debit");
const mc=await post("/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:GUARD_TOOL,arguments:payment(false)}});
const result=(await mc.json()).result;
assert.equal(result.isError,true);assert.equal(result.structuredContent.resource.url,"mcp://tool/"+GUARD_TOOL);assert.equal(result.structuredContent.accepts[0].network,"eip155:84532");
console.log("PASS remote native MCP testnet challenge");
// Deliberately invalid authorization, never sign with a wallet. Expired
// authenticated input must fail before any facilitator settlement.
const accepted=terms.accepts[0];
const fake={x402Version:2,resource:{url:terms.resource.url},accepted,payload:{authorization:{from:"0x"+"2".repeat(40),to:accepted.payTo,nonce:"0x"+"3".repeat(64),value:"1000"},signature:"0x00"}};
const expired=await post("/guard-check",payment(true),{"PAYMENT-SIGNATURE":Buffer.from(JSON.stringify(fake)).toString("base64")});
assert.equal(expired.status,422);assert.equal(expired.headers.get("PAYMENT-RESPONSE"),null);
console.log("PASS remote isolated Durable Object rejects expired fixture before settlement; no payment executed");
