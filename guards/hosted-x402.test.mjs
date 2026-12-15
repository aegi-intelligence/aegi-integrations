import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {DatabaseSync} from "node:sqlite";
import {generateKeyPairSync,sign,createHash} from "node:crypto";
import {GUARD_URL,GUARD_TOOL,GUARD_MCP_RESOURCE} from "./hosted-guard.mjs";
import {paidToolCall,paidToolDefinitions} from "../payments-lab/mcp-x402-adapter.mjs";

// Exercise the production module's routing and journal with only the platform
// DurableObject base class substituted. The SQLite schema and settlement logic
// are the actual worker code. Network responses are synthetic, no wallet used.
const file=new URL("../x402-worker.mjs",import.meta.url);
const source=(await readFile(file,"utf8"))
 .replace('import { DurableObject } from "cloudflare:workers";','class DurableObject { constructor(ctx,env){this.ctx=ctx;this.env=env;} }')
 .replace('"./guards/hosted-guard.mjs"',JSON.stringify(new URL("./hosted-guard.mjs",import.meta.url).href));
const {verifyTransfer,AegiPaymentJournal}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
const address="0x"+"1".repeat(40),payer="0x"+"2".repeat(40),nonce="0x"+"3".repeat(64),tx="0x"+"4".repeat(64);
const asset="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const scope="pilot",network="eip155:8453";
const command={scope,operationId:"op-1",network,asset:"USDC",beneficiary:"merchant-1",amountUnits:"60",maxFeeUnits:"10",action:"pay.invoice",target:"invoice-1"};
const intentDigest="sha256:"+createHash("sha256").update(JSON.stringify(["aegi.command.v1",...Object.values(command)])).digest("hex");
const keys=["mandate","budget","expectation","receipt"].map(purpose=>({purpose,key:generateKeyPairSync("ed25519")}));
function envelope(purpose,data,expired=false){
 const now=Date.now(),payload=Buffer.from(JSON.stringify({version:1,audience:GUARD_URL,purpose,scope,issuedAtMs:now-100,expiresAtMs:expired?now-1:now+30000,data})).toString("base64url");
 return {keyId:purpose,payload,signature:sign(null,Buffer.from("AEGI-HOSTED-GUARD-V1."+purpose+"."+payload),keys.find(k=>k.purpose===purpose).key.privateKey).toString("base64url")};
}
const binding={scope,operationId:command.operationId,intentDigest};
const policy={...binding,network,asset:"USDC",beneficiary:command.beneficiary,maxTotalUnits:"70",action:command.action,target:command.target};
const state={...binding,network,asset:"USDC",remainingUnits:"100",operationStatus:"new"};
const payment=()=>({guard:"payment",intent:command,policy:envelope("mandate",policy),state:envelope("budget",state)});
const execution=()=>({guard:"execution",intent:command,policy:envelope("mandate",policy)});
const proofCheck=()=>{const e={...binding,source:"ledger",resultDigest:"sha256:"+"a".repeat(64)};return {guard:"proof",expected:envelope("expectation",e),evidence:envelope("receipt",{...e,status:"confirmed",final:true})}};
const proof=()=>({x402Version:2,resource:{url:GUARD_URL},accepted:{network,scheme:"exact",asset,amount:"10000",payTo:address},payload:{authorization:{from:payer,to:address,nonce,value:"10000"}}});
function fixture(t,{settleFails=false,enabled=true,bell=false,bellFails=false,verifyStatus=200,verifyResult={isValid:true}}={}){
 const db=new DatabaseSync(":memory:");const sql={exec(q,...args){if(q.startsWith("CREATE TABLE")){db.exec(q);return {toArray:()=>[]}}const st=db.prepare(q);const rows=st.all(...args);return {toArray:()=>rows,one:()=>rows[0]}}};
 const counts={verify:0,settle:0,rpc:0,bell:0};const notices=[],pending=[];const original=globalThis.fetch;
 globalThis.fetch=async(url,opts)=>{
  if(String(url).startsWith("https://api.telegram.org/")){counts.bell++;notices.push(JSON.parse(opts.body));if(bellFails)throw Error("synthetic delivery error");return Response.json({ok:true});}
  if(String(url).endsWith("/verify")){counts.verify++;return Response.json(verifyResult,{status:verifyStatus});}
  if(String(url).endsWith("/settle")){counts.settle++;return Response.json(settleFails?{success:false}:{success:true,network,transaction:tx});}
  const body=JSON.parse(opts.body);counts.rpc++;
  if(body.method==="eth_blockNumber")return Response.json({result:"0x10"});
  if(body.method==="eth_getBlockByNumber")return Response.json({result:null});
  throw Error("unexpected mock RPC");
 };
 const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_PROD_RECIPIENT:address,AEGI_ENABLE_GUARD_PILOT:enabled?"1":"0",AEGI_GUARD_TRUST_KEYS:JSON.stringify(keys.map(({purpose,key})=>({keyId:purpose,scope,purpose,rawPublicKey:key.publicKey.export({format:"jwk"}).x})))};
 if(bell)Object.assign(env,{TELEGRAM_BOT_TOKEN:"123456:synthetic_test_only",TELEGRAM_CHAT_ID:"1234567890"});
 const journal=new AegiPaymentJournal({storage:{sql,sync:async()=>{}},waitUntil:p=>pending.push(p)},env);
 env.AEGI_PAYMENT_JOURNAL={getByName:()=>journal};
 t.after(()=>{globalThis.fetch=original;db.close()});
 return {env,counts,db,notices,pending};
}
function call(env,body,p=null,path=GUARD_URL,key=null){
 const headers={"Content-Type":"application/json"};
 if(p)headers["PAYMENT-SIGNATURE"]=Buffer.from(JSON.stringify(p)).toString("base64");
 if(key)headers["Idempotency-Key"]=key;
 return verifyTransfer(new Request(path,{method:"POST",headers,body:JSON.stringify(body)}),env);
}
test("disabled guard route returns no challenge and no charge",async t=>{const {env,counts}=fixture(t,{enabled:false});assert.equal((await call(env,payment())).status,404);assert.equal(counts.settle,0)});
test("unsigned request receives 0.01 USDC Base x402 challenge",async t=>{const {env,counts}=fixture(t);const r=await call(env,payment());assert.equal(r.status,402);const terms=JSON.parse(atob(r.headers.get("PAYMENT-REQUIRED")));assert.equal(terms.resource.url,GUARD_URL);assert.equal(terms.accepts[0].amount,"10000");assert.equal(terms.accepts[0].network,network);assert.equal(counts.settle,0)});
for(const [name,body] of [["payment",payment],["execution",execution],["proof",proofCheck]])test(name+" signed check settles once and recovers same result",async t=>{
 const {env,counts,db}=fixture(t);const b=body(),p=proof();
 const first=await call(env,b,p);assert.equal(first.status,200);assert.equal((await first.json()).status,"PASS");assert.ok(first.headers.get("PAYMENT-RESPONSE"));
 const repeat=await call(env,b,p);assert.equal(repeat.status,200);assert.equal((await repeat.json()).recovered,true);assert.equal(counts.settle,1);assert.equal(counts.verify,1);
 const rows=db.prepare("SELECT input,verdict FROM calls").all();assert.equal(rows.length,1);assert.ok(!rows[0].input.includes("merchant-1"));assert.ok(!rows[0].verdict.includes("merchant-1"));
 const conflict=await call(env,{...b,...(name==="payment"?{state:envelope("budget",{...state,remainingUnits:"1"})}:name==="execution"?{intent:{...command,target:"other"}}:{evidence:envelope("receipt",{...binding,source:"ledger",resultDigest:"sha256:"+"b".repeat(64),status:"confirmed",final:true})})},p);
 assert.equal(conflict.status,409);assert.equal(counts.settle,1);
});
test("expired or forged authenticated inputs cannot settle",async t=>{const {env,counts}=fixture(t);const b=payment();b.state=envelope("budget",state,true);assert.equal((await call(env,b,proof())).status,422);assert.equal(counts.settle,0);assert.equal(counts.verify,0)});
test("a valid negative decision is a completed billable check",async t=>{const {env,counts}=fixture(t);const b=payment();b.state=envelope("budget",{...state,remainingUnits:"69"});const r=await call(env,b,proof());assert.equal(r.status,200);assert.equal((await r.json()).status,"FAIL");assert.equal(counts.settle,1)});
test("uncertain settlement never triggers a new debit on retry",async t=>{const {env,counts}=fixture(t,{settleFails:true});const b=payment(),p=proof();assert.equal((await call(env,b,p)).status,409);assert.equal((await call(env,b,p)).status,409);assert.equal(counts.settle,1)});
test("same authorization cannot pay another existing route",async t=>{const {env,counts}=fixture(t);const p=proof();assert.equal((await call(env,payment(),p)).status,200);const r=await call(env,{records:[{id:"1"}],requiredFields:["id"]},p,new URL("/validate-json",GUARD_URL), "a".repeat(64));assert.equal(r.status,409);assert.equal(counts.settle,1)});
test("wrong payment resource never settles",async t=>{const {env,counts}=fixture(t);const p=proof();p.resource.url="https://other.invalid";assert.equal((await call(env,payment(),p)).status,402);assert.equal(counts.settle,0)});

test("MCP pilot hidden when disabled and shares x402 journal when enabled",async t=>{
 const {env,counts}=fixture(t);const defs=paidToolDefinitions({input_schema:{}},{input_schema:{}},true,false);
 assert.equal(defs.some(x=>x.name===GUARD_TOOL),false);
 assert.equal(paidToolDefinitions({input_schema:{}},{input_schema:{}},true,true).some(x=>x.name===GUARD_TOOL),true);
 const req=new Request(new URL("/mcp",GUARD_URL),{method:"POST"}),args=payment();
 const invoke=(meta,config=env)=>paidToolCall({req,env:config,name:GUARD_TOOL,args,meta,verifyTransfer});
 const disabled=await invoke({}, {...env,AEGI_ENABLE_GUARD_PILOT:"0"});assert.equal(disabled.isError,true);
 const challenge=await invoke({});assert.equal(challenge.structuredContent.resource.url,GUARD_MCP_RESOURCE);
 const p=proof();p.resource.url=GUARD_MCP_RESOURCE;
 const paid=await invoke({"x402/payment":p});assert.equal(paid.structuredContent.status,"PASS");assert.equal(paid._meta["x402/payment-response"].success,true);
 const again=await invoke({"x402/payment":p});assert.equal(again.structuredContent.recovered,true);assert.equal(counts.settle,1);
});

test("BELL sends one private notification only after a new recorded mainnet settlement",async t=>{
 const {env,counts,db,notices,pending}=fixture(t,{bell:true});
 const b=payment(),p=proof();
 assert.equal((await call(env,b)).status,402);assert.equal(counts.bell,0);
 assert.equal((await call(env,b,p)).status,200);await Promise.all(pending);
 assert.ok(db.prepare("SELECT settlement FROM calls").get().settlement);assert.equal(counts.bell,1);
 assert.equal(notices[0].chat_id,"1234567890");assert.match(notices[0].text,/0\.01 USDC/);assert.match(notices[0].text,/Hosted Guard/);
 assert.equal((await call(env,b,p)).status,200);await Promise.all(pending);assert.equal(counts.bell,1);assert.equal(counts.settle,1);
});
test("BELL failure does not alter payment result or cause another charge",async t=>{
 const {env,counts,pending}=fixture(t,{bell:true,bellFails:true});const b=payment(),p=proof();
 const res=await call(env,b,p);assert.equal(res.status,200);assert.ok(res.headers.get("PAYMENT-RESPONSE"));await Promise.all(pending);assert.equal(counts.bell,1);
 assert.equal((await call(env,b,p)).status,200);assert.equal(counts.settle,1);assert.equal(counts.bell,1);
});
test("uncertain settlement never triggers BELL",async t=>{
 const {env,counts,pending}=fixture(t,{bell:true,settleFails:true});assert.equal((await call(env,payment(),proof())).status,409);await Promise.all(pending);assert.equal(counts.bell,0);
});

const direct=new URL("/validate-json",GUARD_URL);
const directBatch={records:[{id:"synthetic"}],requiredFields:["id"]};
test("invalid direct input never invokes verification, settlement or journal reservation",async t=>{
 const {env,counts,db}=fixture(t,{bell:true});
 const p=proof();p.resource.url=direct.href;
 for(const [body,signature,key,code] of [
   [{},p,null,"records_array_required"],
   [{records:[{id:"x"}]},p,null,"required_fields_array_required"],
   [{...directBatch,strictMode:false},p,null,"unsupported_top_level_field"],
   [{},null,"a".repeat(64),"records_array_required"]
 ]){
   const r=await call(env,body,signature,direct,key);assert.equal(r.status,400);
   assert.equal(r.headers.get("PAYMENT-REQUIRED"),null);assert.equal(r.headers.get("PAYMENT-RESPONSE"),null);
   assert.equal((await r.json()).input_error,code);
 }
 assert.deepEqual(counts,{verify:0,settle:0,rpc:0,bell:0});
 assert.equal(db.prepare("SELECT count(*) AS n FROM calls").get().n,0);
});
test("valid direct batch issues terms then settles and recovers exactly once with unchanged price",async t=>{
 const {env,counts}=fixture(t);const p=proof();p.resource.url=direct.href;
 const challenge=await call(env,directBatch,null,direct);assert.equal(challenge.status,402);
 assert.equal(JSON.parse(atob(challenge.headers.get("PAYMENT-REQUIRED"))).accepts[0].amount,"10000");
 assert.equal(counts.verify,0);assert.equal(counts.settle,0);
 const result=await call(env,directBatch,p,direct);assert.equal(result.status,200);assert.equal((await result.json()).status,"PASS");
 const replay=await call(env,directBatch,p,direct);assert.equal(replay.status,200);assert.equal((await replay.json()).recovered,true);
 assert.equal(counts.verify,1);assert.equal(counts.settle,1);
});

for(const [httpStatus,reason] of [[200,"invalid_exact_evm_payload_authorization_valid_before"],[400,"invalid_exact_evm_payload_signature"],[402,"insufficient_funds"],[422,"invalid_payment_requirements"]])test("facilitator rejection "+httpStatus+" returns safe corrective challenge and never settles",async t=>{
 const {env,counts,db}=fixture(t,{bell:true,verifyStatus:httpStatus,verifyResult:{isValid:false,invalidReason:reason,invalidMessage:"private-upstream-detail"}});
 const p=proof();p.resource.url=direct.href;
 const response=await call(env,directBatch,p,direct);assert.equal(response.status,402);
 const body=await response.json();assert.equal(body.error,reason);assert.deepEqual(JSON.parse(atob(response.headers.get("PAYMENT-REQUIRED"))),body);
 assert.equal(body.accepts[0].amount,"10000");assert.ok(!JSON.stringify(body).includes("private-upstream-detail"));
 assert.equal(response.headers.get("PAYMENT-RESPONSE"),null);assert.deepEqual(counts,{verify:1,settle:0,rpc:0,bell:0});assert.equal(db.prepare("SELECT count(*) AS n FROM calls").get().n,0);
});
test("unknown facilitator reason and provider message never leak",async t=>{
 const {env,counts}=fixture(t,{verifyResult:{isValid:false,invalidReason:"private-upstream-data",invalidMessage:"private-upstream-data"}});
 const p=proof();p.resource.url=direct.href;const r=await call(env,directBatch,p,direct);
 assert.equal(r.status,402);assert.equal((await r.json()).error,"Payment not accepted");assert.ok(!atob(r.headers.get("PAYMENT-REQUIRED")).includes("private-upstream-data"));assert.equal(counts.settle,0);
});
for(const [status,result] of [[400,{isValid:true}],[401,{isValid:false,invalidReason:"insufficient_funds"}],[429,{isValid:false,invalidReason:"insufficient_funds"}],[503,{isValid:false}],[200,{}]])test("unavailable or contradictory facilitator response "+status+" fails closed",async t=>{
 const {env,counts,db}=fixture(t,{verifyStatus:status,verifyResult:result});const p=proof();p.resource.url=direct.href;
 const r=await call(env,directBatch,p,direct);assert.equal(r.status,503);assert.equal(r.headers.get("PAYMENT-REQUIRED"),null);assert.equal(r.headers.get("PAYMENT-RESPONSE"),null);
 assert.deepEqual(counts,{verify:1,settle:0,rpc:0,bell:0});assert.equal(db.prepare("SELECT count(*) AS n FROM calls").get().n,0);
});
