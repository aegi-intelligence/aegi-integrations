import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {generateKeyPairSync,verify} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {journalProvider,canonicalCdpResource,createCdpJournalTransport} from "../payments-lab/cdp-journal-adapter.mjs";
const original=await readFile(new URL("../x402-worker.mjs",import.meta.url),"utf8");
const source=original.replace('import { DurableObject } from "cloudflare:workers";','class DurableObject {constructor(ctx,env){this.ctx=ctx;this.env=env}}').replace('"./guards/hosted-guard.mjs"',JSON.stringify(new URL("../guards/hosted-guard.mjs",import.meta.url).href)).replace('"./payments-lab/cdp-journal-adapter.mjs"',JSON.stringify(new URL("../payments-lab/cdp-journal-adapter.mjs",import.meta.url).href));
const {AegiPaymentJournal,verifyTransfer}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const jwk=privateKey.export({format:"jwk"});
const secret=Buffer.concat([Buffer.from(jwk.d,"base64url"),Buffer.from(jwk.x,"base64url")]).toString("base64");
const origin="https://aegi-integrations.malglaivecyril.workers.dev",preview="https://a1b2c3d4-aegi-integrations.malglaivecyril.workers.dev";
const network="eip155:8453",asset="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",payTo="0x"+"1".repeat(40),payer="0x"+"2".repeat(40);
const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_PROD_RECIPIENT:payTo,CDP_API_KEY_ID:"synthetic",CDP_API_KEY_SECRET:secret,AEGI_ENABLE_CDP_MAINNET:"1"};
const reqs={network,asset,payTo,amount:"10000",scheme:"exact",maxTimeoutSeconds:60,extra:{name:"USD Coin",version:"2"}};
const batch={records:[{id:"synthetic"}],requiredFields:["id"]};
const hash=x=>"0x"+x.repeat(64);
const proof=(path="/validate-json",nonce="3")=>({x402Version:2,accepted:reqs,resource:{url:origin+path},payload:{authorization:{from:payer,to:payTo,value:"10000",nonce:hash(nonce)},signature:"synthetic-authorization"},extensions:{bazaar:{untrusted:true}}});
const base={network,path:"/validate-json",ingress:"http",requestUrl:origin+"/validate-json"};
test("operator route policy supports both services, leaves PayAI default, and gates other ingress",()=>{
 assert.equal(journalProvider({},base),"existing");
 assert.equal(journalProvider(env,base),"cdp");
 assert.equal(journalProvider(env,{...base,path:"/verify-transfer",requestUrl:origin+"/verify-transfer"}),"cdp");
 assert.equal(journalProvider({...env,AEGI_CDP_ROUTES:"/verify-transfer"},base),"existing");
 assert.equal(journalProvider(env,{...base,ingress:"internal"}),"existing");
 assert.equal(journalProvider({...env,AEGI_ENABLE_CDP_INTERNAL:"1"},{...base,ingress:"internal"}),"cdp");
 const guard={...base,path:"/guard-check",requestUrl:origin+"/guard-check"};
 assert.equal(journalProvider(env,guard),"existing");
 assert.equal(journalProvider({...env,AEGI_ENABLE_CDP_GUARDS:"1",AEGI_CDP_ROUTES:"/guard-check"},guard),"cdp");
 assert.equal(journalProvider(env,{...base,requestUrl:"https://example.test/validate-json"}),"existing");
 assert.equal(journalProvider({...env,AEGI_ENABLE_CDP_TESTNET:"1"},{...base,network:"eip155:84532",requestUrl:preview+"/validate-json"}),"cdp");
 assert.equal(journalProvider({...env,AEGI_ENABLE_CDP_TESTNET:"1"},{...base,network:"eip155:84532"}),"existing");
});
test("canonical metadata is merchant-owned; internal transport never mislabeled as HTTP",()=>{
 const challengeResource={description:"verification"};
 assert.deepEqual(canonicalCdpResource({...base,challengeResource,proofResource:{url:origin+"/validate-json",description:"fake"}}),{url:origin+"/validate-json",description:"verification",mimeType:"application/json"});
 assert.throws(()=>canonicalCdpResource({...base,challengeResource,proofResource:{url:"https://evil.test"}}));
 const internal={...base,ingress:"internal",challengeResource};
 assert.equal(canonicalCdpResource(internal),undefined);
 assert.equal(canonicalCdpResource({...internal,proofResource:{url:"mcp://tool/validate_json_paid"}}).url,"mcp://tool/validate_json_paid");
 assert.throws(()=>canonicalCdpResource({...internal,proofResource:{url:"mcp://tool/verify_usdc_transfer_paid"}}));
 assert.equal(canonicalCdpResource({...internal,proofResource:{url:origin+"/a2a"}}).url,origin+"/a2a");
});
test("JWT operation binding, unchanged accepted terms and proof, canonical Bazaar and no fallback",async()=>{
 const p=proof();const calls=[];
 const t=createCdpJournalTransport(env,{network,path:base.path,requirements:reqs,canonicalResource:{url:origin+base.path},bazaar:{trusted:true}},async(url,o)=>{
  calls.push(url);assert.equal(o.redirect,"manual");
  const [h,b,s]=o.headers.Authorization.slice(7).split(".");
  assert.ok(verify(null,Buffer.from(h+"."+b),publicKey,Buffer.from(s,"base64url")));
  assert.deepEqual(JSON.parse(Buffer.from(b,"base64url")).uris,["POST api.cdp.coinbase.com"+new URL(url).pathname]);
  const data=JSON.parse(o.body);assert.deepEqual(data.paymentPayload.payload,p.payload);assert.deepEqual(data.paymentPayload.accepted,p.accepted);assert.deepEqual(data.paymentPayload.extensions,{bazaar:{trusted:true}});
  if(url.endsWith("/settle"))throw Error("uncertain");
  return Response.json({isValid:true});
 });
 assert.equal((await t.verify(p)).isValid,true);
 await assert.rejects(t.settle(p),/settlement_uncertain/);
 assert.equal(calls.length,2);
 await assert.rejects(t.verify({...p,accepted:{...p.accepted,amount:"1"}}),/terms mismatch/);
 assert.equal(calls.length,2);
});
function journal(config){
 const db=new DatabaseSync(":memory:");let syncs=0;
 const sql={exec(q,...args){const stmt=db.prepare(q);const rows=/^\s*(SELECT|PRAGMA)/i.test(q)||/RETURNING/i.test(q)?stmt.all(...args):(stmt.run(...args),[]);return{toArray:()=>rows,one:()=>rows[0]};}};
 const ctx={storage:{sql,async sync(){syncs++}}};
 const j=new AegiPaymentJournal(ctx,config);
 return {j,db,syncs:()=>syncs,env:{...config,AEGI_PAYMENT_JOURNAL:{getByName(n){assert.equal(n,network);return j;}}}};
}
const request=(p,body=batch,key,headers={})=>new Request(origin+"/validate-json",{method:"POST",headers:{"Content-Type":"application/json","PAYMENT-SIGNATURE":Buffer.from(JSON.stringify(p)).toString("base64"),...(key?{"Idempotency-Key":key}:{}),...headers},body:JSON.stringify(body)});
test("real journal persists provider before settle, same proof recovers; alternate key cannot resettle",async()=>{
 const j=journal(env),old=globalThis.fetch;let settles=0,verifies=0;
 try{
  globalThis.fetch=async(url,o)=>{
   if(url.includes("api.cdp.coinbase.com")){
    if(url.endsWith("/verify")){verifies++;return Response.json({isValid:true})}
    settles++;const row=j.db.prepare("SELECT facilitator_provider,settlement FROM calls").get();
    assert.equal(row.facilitator_provider,"cdp");assert.equal(row.settlement,null);assert.ok(j.syncs()>0);
    return Response.json({success:true,network,transaction:hash("4")});
   }
   assert.equal(JSON.parse(o.body).method,"eth_blockNumber");return Response.json({result:"0x100"});
  };
  const p=proof();
  const first=await verifyTransfer(request(p),j.env);assert.equal(first.status,200);assert.ok(first.headers.get("PAYMENT-RESPONSE"));
  const replay=await verifyTransfer(request(p),j.env);assert.equal(replay.status,200);assert.equal((await replay.json()).recovered,true);
  const alt=await verifyTransfer(request(p,batch,"a".repeat(64)),j.env);assert.equal(alt.status,409);
  assert.equal(settles,1);assert.equal(verifies,2);
 }finally{globalThis.fetch=old;j.db.close();}
});
test("uncertain CDP settlement is not retried on replay even after disabling CDP",async()=>{
 const j=journal(env),old=globalThis.fetch;let settles=0,payai=0;
 try{
  globalThis.fetch=async(url,o)=>{
   if(url.includes("payai")){payai++;throw Error("must not switch")}
   if(url.includes("api.cdp.coinbase.com")){
    if(url.endsWith("/verify"))return Response.json({isValid:true});
    settles++;throw Error("timeout");
   }
   const method=JSON.parse(o.body).method;
   if(method==="eth_blockNumber")return Response.json({result:"0x100"});
   if(method==="eth_getBlockByNumber")return Response.json({result:{number:"0x100"}});
   if(method==="eth_getLogs")return Response.json({result:[]});
   throw Error("unexpected");
  };
  const p=proof();
  assert.equal((await verifyTransfer(request(p),j.env)).status,503);
  j.j.guardEnv={...env,AEGI_ENABLE_CDP_MAINNET:"0"};
  const r=await verifyTransfer(request(p),j.env);assert.equal(r.status,409);assert.equal((await r.json()).status,"settlement_pending_review");
  assert.equal(settles,1);assert.equal(payai,0);assert.equal(j.db.prepare("SELECT facilitator_provider FROM calls").get().facilitator_provider,"cdp");
 }finally{globalThis.fetch=old;j.db.close();}
});
test("old journal rows migrate additively without losing receipt",()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE calls (id TEXT PRIMARY KEY,input TEXT NOT NULL,verdict TEXT NOT NULL,authorization TEXT NOT NULL UNIQUE,pay_to TEXT NOT NULL,first_block TEXT NOT NULL,settlement TEXT);INSERT INTO calls VALUES ('old','[]','{}','nonce','pay','0x1','receipt')");
 const sql={exec(q,...a){const s=db.prepare(q);const rows=/^\s*(PRAGMA|SELECT)/i.test(q)?s.all(...a):(s.run(...a),[]);return{toArray:()=>rows};}};
 new AegiPaymentJournal({storage:{sql}},env);
 const row=db.prepare("SELECT settlement,facilitator_provider FROM calls WHERE id='old'").get();assert.equal(row.settlement,"receipt");assert.equal(row.facilitator_provider,"existing");db.close();
});
test("caller cannot select internal ingress; unsigned discovery does not invoke journal",async()=>{
 let ingress;
 const e={...env,AEGI_PAYMENT_JOURNAL:{getByName(){return{fetch(r){ingress=r.headers.get("x-aegi-ingress");return Response.json({}, {status:402})}}}}};
 await verifyTransfer(request(proof(),batch,undefined,{"x-aegi-ingress":"internal"}),e);assert.equal(ingress,"http");
 const r=await verifyTransfer(new Request(origin+"/validate-json",{method:"POST",body:JSON.stringify(batch)}),{...env,AEGI_PAYMENT_JOURNAL:{getByName(){throw Error("must not invoke")}}});assert.equal(r.status,402);
});

test("Verify Transfer uses the same durable journal and CDP route without changing Optimism evidence or Base price",async()=>{
 const j=journal(env),old=globalThis.fetch;let settles=0;
 const tx=hash("5"),blockHash=hash("6"),recipient="0x"+"7".repeat(40);
 try{
  globalThis.fetch=async(url,o)=>{
   const data=JSON.parse(o.body);
   if(url.includes("api.cdp.coinbase.com")){
    assert.equal(data.paymentPayload.resource.url,origin+"/verify-transfer");
    assert.equal(data.paymentRequirements.amount,"10000");
    assert.equal(data.paymentRequirements.network,network);
    if(url.endsWith("/verify"))return Response.json({isValid:true});
    settles++;assert.equal(j.db.prepare("SELECT facilitator_provider FROM calls").get().facilitator_provider,"cdp");
    return Response.json({success:true,network,transaction:hash("8")});
   }
   if(data.method==="eth_blockNumber")return Response.json({result:"0x100"});
   assert.equal(url,"https://mainnet.optimism.io");
   if(data.method==="eth_chainId")return Response.json({result:"0xa"});
   if(data.method==="eth_getTransactionReceipt")return Response.json({result:{transactionHash:tx,blockHash,blockNumber:"0x10",status:"0x1",logs:[{address:"0x0b2c639c533813f4aa9d7837caf62653d097ff85",topics:["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",hash("9"),"0x"+"0".repeat(24)+recipient.slice(2)],data:"0xf4240",logIndex:"0x0"}]}});
   if(data.method==="eth_getBlockByNumber")return Response.json({result:data.params[0]==="finalized"?{number:"0x20"}:{hash:blockHash}});
   throw Error("unexpected RPC");
  };
  const make=()=>new Request(origin+"/verify-transfer",{method:"POST",headers:{"Content-Type":"application/json","PAYMENT-SIGNATURE":Buffer.from(JSON.stringify(proof("/verify-transfer","a"))).toString("base64")},body:JSON.stringify({transaction:tx,recipient,amount:"1000000"})});
  const first=await verifyTransfer(make(),j.env);assert.equal(first.status,200);assert.equal((await first.json()).status,"confirmed");
  const second=await verifyTransfer(make(),j.env);assert.equal(second.status,200);assert.equal((await second.json()).recovered,true);assert.equal(settles,1);
 }finally{globalThis.fetch=old;j.db.close();}
});
test("concurrent authorization with different request keys can reserve and settle only once",async()=>{
 const j=journal(env),old=globalThis.fetch;let settles=0;
 try{
  globalThis.fetch=async(url,o)=>{
   if(url.includes("api.cdp.coinbase.com")){
    if(url.endsWith("/verify"))return Response.json({isValid:true});
    settles++;return Response.json({success:true,network,transaction:hash("b")});
   }
   assert.equal(JSON.parse(o.body).method,"eth_blockNumber");return Response.json({result:"0x100"});
  };
  const p=proof("/validate-json","c");
  const both=await Promise.all([verifyTransfer(request(p,batch,"d".repeat(64)),j.env),verifyTransfer(request(p,batch,"e".repeat(64)),j.env)]);
  assert.deepEqual(both.map(r=>r.status).sort(),[200,409]);assert.equal(settles,1);
 }finally{globalThis.fetch=old;j.db.close();}
});
test("flags absent preserves existing PayAI transport and does not require CDP secrets",async()=>{
 const config={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_PROD_RECIPIENT:payTo};
 const j=journal(config),old=globalThis.fetch;let settles=0;
 try{
  globalThis.fetch=async(url,o)=>{
   if(url.includes("payai")){
    if(url.endsWith("/verify"))return Response.json({isValid:true});
    settles++;return Response.json({success:true,network,transaction:hash("f")});
   }
   assert.ok(!url.includes("coinbase"));assert.equal(JSON.parse(o.body).method,"eth_blockNumber");return Response.json({result:"0x100"});
  };
  assert.equal((await verifyTransfer(request(proof()),j.env)).status,200);
  assert.equal(settles,1);assert.equal(j.db.prepare("SELECT facilitator_provider FROM calls").get().facilitator_provider,"existing");
 }finally{globalThis.fetch=old;j.db.close();}
});

test("Optimism read-only failover uses a complete second snapshot after rate limit; exactly one settlement",async()=>{
 const j=journal(env),old=globalThis.fetch;let settles=0;const fallbackMethods=[];
 const tx=hash("5"),blockHash=hash("6"),recipient="0x"+"7".repeat(40);
 try{
  globalThis.fetch=async(url,o)=>{
   const data=JSON.parse(o.body);
   if(url.includes("api.cdp.coinbase.com")){
    if(url.endsWith("/verify"))return Response.json({isValid:true});
    settles++;return Response.json({success:true,network,transaction:hash("8")});
   }
   if(data.method==="eth_blockNumber")return Response.json({result:"0x100"});
   if(url==="https://mainnet.optimism.io")return new Response("",{status:429});
   assert.equal(url,"https://optimism-rpc.publicnode.com");fallbackMethods.push(data.method);
   if(data.method==="eth_chainId")return Response.json({result:"0xa"});
   if(data.method==="eth_getTransactionReceipt")return Response.json({result:{transactionHash:tx,blockHash,blockNumber:"0x10",status:"0x1",logs:[{address:"0x0b2c639c533813f4aa9d7837caf62653d097ff85",topics:["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",hash("9"),"0x"+"0".repeat(24)+recipient.slice(2)],data:"0xf4240",logIndex:"0x0"}]}});
   if(data.method==="eth_getBlockByNumber")return Response.json({result:data.params[0]==="finalized"?{number:"0x20"}:{hash:blockHash}});
   throw Error("unexpected RPC");
  };
  const make=()=>new Request(origin+"/verify-transfer",{method:"POST",headers:{"Content-Type":"application/json","PAYMENT-SIGNATURE":Buffer.from(JSON.stringify(proof("/verify-transfer","a"))).toString("base64")},body:JSON.stringify({transaction:tx,recipient,amount:"1000000"})});
  const first=await verifyTransfer(make(),j.env);assert.equal(first.status,200);assert.equal((await first.json()).status,"confirmed");
  assert.deepEqual(fallbackMethods.sort(),["eth_chainId","eth_getBlockByNumber","eth_getBlockByNumber","eth_getTransactionReceipt"].sort());
  assert.equal((await verifyTransfer(make(),j.env)).status,200);assert.equal(settles,1);
 }finally{globalThis.fetch=old;j.db.close();}
});
test("Optimism read-only failover uses third provider after rate limit and receipt HTTP error; exactly one settlement",async()=>{
 const j=journal(env),old=globalThis.fetch;let settles=0;const fallbackMethods=[];
 const tx=hash("5"),blockHash=hash("6"),recipient="0x"+"7".repeat(40);
 try{
  globalThis.fetch=async(url,o)=>{
   const data=JSON.parse(o.body);
   if(url.includes("api.cdp.coinbase.com")){
    if(url.endsWith("/verify"))return Response.json({isValid:true});
    settles++;return Response.json({success:true,network,transaction:hash("8")});
   }
   if(data.method==="eth_blockNumber")return Response.json({result:"0x100"});
   if(url==="https://mainnet.optimism.io")return new Response("",{status:429});
   if(url==="https://optimism-rpc.publicnode.com"){if(data.method==="eth_getTransactionReceipt")return new Response("",{status:400});return Response.json({result:data.method==="eth_chainId"?"0xa":{number:"0x20"}});}
   assert.equal(url,"https://optimism.drpc.org/");fallbackMethods.push(data.method);
   if(data.method==="eth_chainId")return Response.json({result:"0xa"});
   if(data.method==="eth_getTransactionReceipt")return Response.json({result:{transactionHash:tx,blockHash,blockNumber:"0x10",status:"0x1",logs:[{address:"0x0b2c639c533813f4aa9d7837caf62653d097ff85",topics:["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",hash("9"),"0x"+"0".repeat(24)+recipient.slice(2)],data:"0xf4240",logIndex:"0x0"}]}});
   if(data.method==="eth_getBlockByNumber")return Response.json({result:data.params[0]==="finalized"?{number:"0x20"}:{hash:blockHash}});
   throw Error("unexpected RPC");
  };
  const make=()=>new Request(origin+"/verify-transfer",{method:"POST",headers:{"Content-Type":"application/json","PAYMENT-SIGNATURE":Buffer.from(JSON.stringify(proof("/verify-transfer","a"))).toString("base64")},body:JSON.stringify({transaction:tx,recipient,amount:"1000000"})});
  const first=await verifyTransfer(make(),j.env);assert.equal(first.status,200);assert.equal((await first.json()).status,"confirmed");
  assert.deepEqual(fallbackMethods.sort(),["eth_chainId","eth_getBlockByNumber","eth_getBlockByNumber","eth_getTransactionReceipt"].sort());
  assert.equal((await verifyTransfer(make(),j.env)).status,200);assert.equal(settles,1);
 }finally{globalThis.fetch=old;j.db.close();}
});
test("Both evidence providers unavailable means no reservation, no settle, safe failure reason",async()=>{
 const j=journal(env),old=globalThis.fetch;
 try{
  globalThis.fetch=async(url,o)=>{
   if(url.endsWith("/verify"))return Response.json({isValid:true});
   if(url.endsWith("/settle"))throw Error("must not settle");
   return new Response("private upstream error",{status:429});
  };
  const r=await verifyTransfer(new Request(origin+"/verify-transfer",{method:"POST",headers:{"Content-Type":"application/json","PAYMENT-SIGNATURE":Buffer.from(JSON.stringify(proof("/verify-transfer","a"))).toString("base64")},body:JSON.stringify({transaction:hash("5"),recipient:"0x"+"7".repeat(40),amount:"1000000"})}),j.env);
  assert.equal(r.status,503);assert.deepEqual(await r.json(),{status:"indeterminate",reason:"optimism_rpc_rate_limited",settlement_started:false});
  assert.equal(j.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n,0);
 }finally{globalThis.fetch=old;j.db.close();}
});
test("CDP verification unavailable is explicitly before settlement",async()=>{
 const j=journal(env),old=globalThis.fetch;let calls=0;
 try{
  globalThis.fetch=async(url)=>{calls++;assert.ok(url.endsWith("/verify"));return new Response("private error",{status:503});};
  const r=await verifyTransfer(request(proof()),j.env);
  assert.equal(r.status,503);assert.deepEqual(await r.json(),{status:"indeterminate",reason:"facilitator_verify_unavailable",settlement_started:false});
  assert.equal(calls,1);assert.equal(j.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n,0);
 }finally{globalThis.fetch=old;j.db.close();}
});

test("testnet journal diagnostic uses read-only methods, no payment or reservation; mainnet denied",async()=>{
 const cfg={...env,AEGI_ENABLE_MAINNET_SETTLEMENT:"0",AEGI_ENABLE_CDP_TESTNET:"1",AEGI_TEST_RECIPIENT:payTo};
 const j=journal(cfg),main=journal(env),old=globalThis.fetch;
 try{
  globalThis.fetch=async(url,o)=>{
   const d=JSON.parse(o.body);assert.ok(["eth_chainId","eth_getBlockByNumber"].includes(d.method));assert.ok(!o.headers.Authorization);
   assert.equal(o.redirect,"manual");
   if(url.includes("publicnode"))return new Response(null,{status:307,headers:{Location:"https://private-redirect.invalid/private-redirect-details"}});
   return Response.json({result:d.method==="eth_chainId"?"0xa":{number:"0x20"}});
  };
  const make=()=>new Request("https://journal.invalid/__internal/optimism-probe");
  const denied=await main.j.fetch(make());assert.equal(denied.status,404);
  const r=await j.j.fetch(make());assert.equal(r.status,200);const d=await r.json();assert.equal(d.payment_executed,false);assert.equal(d.checks[0].chain_ok,true);assert.equal(d.checks[1].methods[0].transport_detail,"redirect");assert.ok(!JSON.stringify(d).includes("private-redirect"));assert.equal(j.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n,0);
 }finally{globalThis.fetch=old;j.db.close();main.db.close();}
});

test("Mainnet CDP cap counts reservations even when settlement is uncertain; subsequent fresh calls use legacy provider",async()=>{
 const j=journal({...env,AEGI_CDP_ROUTES:"/validate-json",AEGI_CDP_MAINNET_ATTEMPT_CAP:"1"}),old=globalThis.fetch;
 let cdpSettles=0,legacySettles=0;
 try{
  globalThis.fetch=async(url,o)=>{
   if(url.includes("api.cdp.coinbase.com")){
    if(url.endsWith("/verify"))return Response.json({isValid:true});
    cdpSettles++;throw Error("uncertain");
   }
   if(url.includes("payai")){
    if(url.endsWith("/verify"))return Response.json({isValid:true});
    legacySettles++;return Response.json({success:true,network,transaction:hash("f")});
   }
   assert.equal(JSON.parse(o.body).method,"eth_blockNumber");return Response.json({result:"0x100"});
  };
  assert.equal((await verifyTransfer(request(proof("/validate-json","c")),j.env)).status,503);
  assert.equal((await verifyTransfer(request(proof("/validate-json","d")),j.env)).status,200);
  assert.equal(cdpSettles,1);assert.equal(legacySettles,1);
 }finally{globalThis.fetch=old;j.db.close();}
});
test("Concurrent different authorizations cannot exceed CDP cap",async()=>{
 const j=journal({...env,AEGI_CDP_MAINNET_ATTEMPT_CAP:"1"}),old=globalThis.fetch;let cdpSettles=0,legacySettles=0;
 try{
  globalThis.fetch=async(url,o)=>{
   if(url.includes("api.cdp.coinbase.com")){
    if(url.endsWith("/verify"))return Response.json({isValid:true});
    cdpSettles++;return Response.json({success:true,network,transaction:hash("f")});
   }
   if(url.includes("payai")){
    if(url.endsWith("/verify"))return Response.json({isValid:true});
    legacySettles++;return Response.json({success:true,network,transaction:hash("b")});
   }
   assert.equal(JSON.parse(o.body).method,"eth_blockNumber");return Response.json({result:"0x100"});
  };
  const both=await Promise.all([verifyTransfer(request(proof("/validate-json","c")),j.env),verifyTransfer(request(proof("/validate-json","d")),j.env)]);
  assert.ok(both.every(r=>[200,503].includes(r.status)));assert.equal(cdpSettles,1);assert.ok(legacySettles<=1);
  assert.equal(j.db.prepare("SELECT COUNT(*) AS n FROM calls WHERE facilitator_provider='cdp'").get().n,1);
 }finally{globalThis.fetch=old;j.db.close();}
});

test("Base native USDC evidence: canonical finalized receipt, old replay semantics, no chain substitution",async()=>{
 const j=journal(env),old=globalThis.fetch;let settles=0,verifies=0,phase="ok",rpcReads=0;
 const tx=hash("5"),blockHash=hash("6"),recipient="0x"+"7".repeat(40);
 try{
  globalThis.fetch=async(url,o)=>{
   const data=JSON.parse(o.body);
   if(url.includes("api.cdp.coinbase.com")){
    assert.equal(data.paymentRequirements.network,network);
    assert.equal(data.paymentRequirements.amount,"10000");
    if(url.endsWith("/verify")){verifies++;return Response.json({isValid:true});}
    settles++;return Response.json({success:true,network,transaction:hash("8")});
   }
   if(data.method==="eth_blockNumber")return Response.json({result:"0x100"});
   rpcReads++;assert.ok(["https://base-rpc.publicnode.com","https://mainnet.base.org"].includes(url));
   if(data.method==="eth_chainId")return Response.json({result:phase==="wrong_chain"?"0xa":"0x2105"});
   if(data.method==="eth_getTransactionReceipt")return Response.json({result:{transactionHash:tx,blockHash,blockNumber:"0x10",status:"0x1",logs:[{address:phase==="wrong_asset"?"0x0b2c639c533813f4aa9d7837caf62653d097ff85":asset,topics:["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",hash("9"),"0x"+"0".repeat(24)+recipient.slice(2)],data:"0xf4240",logIndex:"0x0"}]}});
   if(data.method==="eth_getBlockByNumber")return Response.json({result:data.params[0]==="finalized"?{number:phase==="unfinalized"?"0x0f":"0x20"}:{hash:phase==="reorg"?hash("f"):blockHash}});
   throw Error("unexpected RPC");
  };
  const make=(nonce="a",evidenceNetwork="eip155:8453",signed=true)=>new Request(origin+"/verify-transfer",{method:"POST",headers:{"Content-Type":"application/json",...(signed?{"PAYMENT-SIGNATURE":Buffer.from(JSON.stringify(proof("/verify-transfer",nonce))).toString("base64")}:{})},body:JSON.stringify({transaction:tx,recipient,amount:"1000000",network:evidenceNetwork})});
  const first=await verifyTransfer(make(),j.env);assert.equal(first.status,200);const result=await first.json();assert.equal(result.status,"confirmed");assert.equal(result.verified_network,"eip155:8453");
  const second=await verifyTransfer(make(),j.env);assert.equal(second.status,200);assert.equal((await second.json()).recovered,true);assert.equal(settles,1);
  const conflict=await verifyTransfer(make("a","eip155:10"),j.env);assert.equal(conflict.status,409);assert.equal(settles,1);assert.equal(verifies,1);
  const rpcBefore=rpcReads;
  const unsupported=await verifyTransfer(make("b","eip155:1",false),j.env);assert.equal(unsupported.status,400);assert.equal((await unsupported.json()).input_error,"unsupported_evidence_network");
  const invalidSigned=await verifyTransfer(make("b","eip155:1"),j.env);assert.equal(invalidSigned.status,400);
  assert.equal(rpcReads,rpcBefore);assert.equal(verifies,1);
  for(const [scenario,nonce] of [["unfinalized","b"],["reorg","c"],["wrong_chain","d"]]){
   phase=scenario;const r=await verifyTransfer(make(nonce),j.env);assert.equal(r.status,503,scenario);assert.equal((await r.json()).settlement_started,false);assert.equal(settles,1);assert.equal(j.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n,1);
  }
  phase="wrong_asset";const mismatch=await verifyTransfer(make("e"),j.env);assert.equal(mismatch.status,200);assert.equal((await mismatch.json()).status,"mismatch");assert.equal(settles,2);
 }finally{globalThis.fetch=old;j.db.close();}
});
