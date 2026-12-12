import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {generateKeyPairSync,sign,createHash} from "node:crypto";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {GUARD_URL,GUARD_TOOL} from "./hosted-guard.mjs";

// Real workerd via local Wrangler; no real wallets, payment authorizations,
// external settlements, or production secrets. All trust keys are ephemeral.
const base="http://127.0.0.1:8791";
const scope="qualification-tenant";
const purposes=["mandate","budget","expectation","receipt"];
const keys=purposes.map(purpose=>({purpose,key:generateKeyPairSync("ed25519")}));
const trust=JSON.stringify(keys.map(({purpose,key})=>({keyId:purpose,scope,purpose,rawPublicKey:key.publicKey.export({format:"jwk"}).x})));
const addr="0x"+"1".repeat(40);
const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"0",AEGI_ENABLE_MPP:"0",AEGI_ENABLE_MPP_MAINNET:"0",AEGI_ENABLE_MCP_X402:"1",AEGI_TEST_RECIPIENT:addr,AEGI_PROD_RECIPIENT:"0x"+"0".repeat(40)};
const command={scope,operationId:"qualification-1",network:"eip155:10",asset:"USDC",beneficiary:"merchant-1",amountUnits:"60",maxFeeUnits:"10",action:"pay.invoice",target:"invoice-1"};
const intentDigest="sha256:"+createHash("sha256").update(JSON.stringify(["aegi.command.v1",...Object.values(command)])).digest("hex");
const binding={scope,operationId:command.operationId,intentDigest};
const policy={...binding,network:command.network,asset:command.asset,beneficiary:command.beneficiary,maxTotalUnits:"70",action:command.action,target:command.target};
const state={...binding,network:command.network,asset:command.asset,remainingUnits:"100",operationStatus:"new"};
function envelope(purpose,data,expired=false){
 const now=Date.now();
 const payload=Buffer.from(JSON.stringify({version:1,audience:GUARD_URL,purpose,scope,issuedAtMs:now-1000,expiresAtMs:expired?now-1:now+30000,data})).toString("base64url");
 return {keyId:purpose,payload,signature:sign(null,Buffer.from("AEGI-HOSTED-GUARD-V1."+purpose+"."+payload),keys.find(k=>k.purpose===purpose).key.privateKey).toString("base64url")};
}
const payment=expired=>({guard:"payment",intent:command,policy:envelope("mandate",policy),state:envelope("budget",state,expired)});
const execution=()=>({guard:"execution",intent:command,policy:envelope("mandate",policy)});
const proofCheck=()=>{const e={...binding,source:"ledger",resultDigest:"sha256:"+"a".repeat(64)};return {guard:"proof",expected:envelope("expectation",e),evidence:envelope("receipt",{...e,status:"confirmed",final:true})}};
const post=(path,body,headers={})=>fetch(base+path,{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
const mcp=async(method,params)=>{const r=await post("/mcp",{jsonrpc:"2.0",id:1,method,params});assert.equal(r.status,200);return (await r.json()).result};
const dir=await mkdtemp(join(tmpdir(),"aegi-real-worker-"));
let child;
let log="";
async function stop(){
 if(!child)return;
 const p=child;child=null;
 if(p.exitCode===null){p.kill("SIGTERM");await Promise.race([new Promise(resolve=>p.once("exit",resolve)),delay(3000)]);if(p.exitCode===null)p.kill("SIGKILL")}
}
async function start(enabled){
 await stop();log="";
 // Direct executable, no npx child process and no remote deployment.
 // Keys are public only. No private material in Wrangler config.
 const vars={...env,AEGI_ENABLE_GUARD_PILOT:enabled?"1":"0",AEGI_GUARD_TRUST_KEYS:trust};
 child=spawn(process.execPath,["node_modules/wrangler/bin/wrangler.js","dev","--local","--ip","127.0.0.1","--port","8791","--persist-to",join(dir,enabled?"enabled":"disabled"),...Object.entries(vars).flatMap(([k,v])=>["--var",k+":"+v])],{stdio:["ignore","pipe","pipe"],env:{...process.env,WRANGLER_SEND_METRICS:"false"}});
 child.stdout.on("data",b=>{log=(log+b).slice(-20000)});child.stderr.on("data",b=>{log=(log+b).slice(-20000)});
 for(let n=0;n<45;n++){if(child.exitCode!==null)break;try{const r=await fetch(base+"/health",{signal:AbortSignal.timeout(500)});if(r.ok)return}catch{}await delay(400)}
 throw Error("local worker did not start: "+log.slice(-3000));
}
try{
 await start(false);
 assert.equal((await post("/guard-check",payment(false))).status,404);
 assert.equal((await mcp("tools/list",{})).tools.some(t=>t.name===GUARD_TOOL),false);
 console.log("PASS disabled HTTP and MCP capability not exposed");
 await start(true);
 const cases=[payment(false),execution(),proofCheck()];
 let terms;
 for(const body of cases){
  const r=await post("/guard-check",body);assert.equal(r.status,402);terms=JSON.parse(atob(r.headers.get("PAYMENT-REQUIRED")));assert.equal(terms.resource.url,base+"/guard-check");assert.equal(terms.accepts[0].network,"eip155:84532");assert.equal(terms.accepts[0].amount,"1000");assert.equal(r.headers.get("PAYMENT-RESPONSE"),null);
 }
 console.log("PASS three HTTP testnet challenges: 0.001 test USDC, no debit");
 assert.equal((await mcp("tools/list",{})).tools.some(t=>t.name===GUARD_TOOL),true);
 const challenge=await mcp("tools/call",{name:GUARD_TOOL,arguments:payment(false)});
 assert.equal(challenge.isError,true);assert.equal(challenge.structuredContent.resource.url,"mcp://tool/"+GUARD_TOOL);
 console.log("PASS native MCP testnet challenge");
 // Deliberately invalid EIP-3009 authorization, never sign with a wallet.
 // An expired or forged guard assertion must fail before facilitator contact.
 const fake={x402Version:2,resource:{url:base+"/guard-check"},accepted:terms.accepts[0],payload:{authorization:{from:"0x"+"2".repeat(40),to:addr,nonce:"0x"+"3".repeat(64),value:"1000"},signature:"0x00"}};
 const headers={"PAYMENT-SIGNATURE":Buffer.from(JSON.stringify(fake)).toString("base64")};
 const expired=await post("/guard-check",payment(true),headers);assert.equal(expired.status,422);assert.equal(expired.headers.get("PAYMENT-RESPONSE"),null);
 const tampered=payment(false);tampered.state.payload=envelope("budget",{...state,remainingUnits:"999"}).payload;
 const forged=await post("/guard-check",tampered,headers);assert.equal(forged.status,422);assert.equal(forged.headers.get("PAYMENT-RESPONSE"),null);
 const malformed=await post("/guard-check",{guard:"payment"},headers);assert.equal(malformed.status,400);
 assert.ok(!log.includes("facilitator_verify_started"));assert.ok(!log.includes("settlement_started"));
 console.log("PASS expired, tampered and malformed inputs rejected in actual Durable Object before settlement");
 for(const [path,body] of [["/validate-json",{records:[{id:"one"}],requiredFields:["id"]}],["/verify-transfer",{transaction:"0x"+"a".repeat(64),recipient:addr,amount:"1"}]]){
  const r=await post(path,body);assert.equal(r.status,402);assert.equal(r.headers.get("PAYMENT-RESPONSE"),null);
 }
 console.log("PASS existing x402 routes remain available; no payment executed");
}finally{await stop();await rm(dir,{recursive:true,force:true})}
