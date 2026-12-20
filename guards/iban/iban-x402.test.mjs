import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {DatabaseSync} from "node:sqlite";
import {createHash,createHmac} from "node:crypto";
import {IBAN_PATH, pilotOffer} from "../experimental/public-pilot.mjs";
import {validateIBAN} from "./iban-integrity.mjs";
registerHooks({resolve(specifier,context,nextResolve){
 if(specifier==="cloudflare:workers")return {url:"data:text/javascript,export class DurableObject%7Bconstructor(ctx,env)%7Bthis.ctx=ctx;this.env=env%7D%7D",shortCircuit:true};
 return nextResolve(specifier,context);
}});
const {verifyTransfer,AegiPaymentJournal,x402Manifest}=await import("../../x402-worker.mjs");
const origin="https://aegi-integrations.malglaivecyril.workers.dev";
const network="eip155:8453",asset="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",payTo="0x"+"9".repeat(40),payer="0x"+"8".repeat(40),tx="0x"+"7".repeat(64);
// Artificial BBAN (all zeros), generated independently with BigInt.
const bban="0".repeat(23);
const check=String(98n-BigInt(bban+"152700")%97n).padStart(2,"0");
const iban="FR"+check+bban;
const input={iban},wrong={iban:"FR00"+bban};
const privateKey="a".repeat(64);
function harness({reject=false,settlementUnavailable=false}={}){
 const db=new DatabaseSync(":memory:");const sql={exec(q,...args){const rows=db.prepare(q).all(...args);return{toArray:()=>rows,one:()=>rows[0]};}};
 const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_ENABLE_IBAN_INTEGRITY_PILOT:"1",AEGI_PROD_RECIPIENT:payTo};
 const ctx={storage:{sql,sync:async()=>{}},waitUntil:()=>{}};
 let journal=new AegiPaymentJournal(ctx,env);let nonce=0;
 const counts={verify:0,settle:0,rpc:0,journal:0},outbound=[],logs=[];
 const realFetch=globalThis.fetch,realLog=console.log;
 console.log=(...args)=>{logs.push(args.join(" "));};
 env.AEGI_PAYMENT_JOURNAL={getByName:n=>{assert.equal(n,network);return{fetch:r=>{counts.journal++;return journal.fetch(r);}}}};
 globalThis.fetch=async (url,options)=>{
   const u=new URL(url), data=JSON.parse(options.body);outbound.push(options.body);
   if(u.hostname==="facilitator.payai.network"&&u.pathname.endsWith("/verify")){counts.verify++;return Response.json({isValid:!reject});}
   if(u.hostname==="facilitator.payai.network"&&u.pathname.endsWith("/settle")){counts.settle++;return Response.json(settlementUnavailable?{success:false}:{success:true,network,payer,transaction:tx,untrusted_extra:"dropped"});}
   assert.equal(u.hostname,"base-rpc.publicnode.com");counts.rpc++;
   const nowHex="0x"+Math.floor(Date.now()/1000).toString(16);
   return Response.json({jsonrpc:"2.0",id:1,result:data.method==="eth_chainId"?"0x2105":data.method==="eth_blockNumber"?"0x66":data.method==="eth_getBlockByNumber"&&data.params?.[0]==="latest"?{number:"0x66",timestamp:nowHex}:null});
 };
 function proof(path=IBAN_PATH,edit=()=>{}){
   const data={x402Version:2,resource:{url:origin+path,description:iban},accepted:{network,asset,scheme:"exact",amount:"10000",payTo,extra:{iban}},
     payload:{authorization:{from:payer,to:payTo,value:"10000",validAfter:"0",validBefore:"9999999999",nonce:"0x"+(++nonce).toString(16).padStart(64,"0"),iban},
     signature:"0x"+"ab".repeat(65),iban},extensions:{iban},iban};
   edit(data);return btoa(JSON.stringify(data));
 }
 async function request(body,signature,key,opts={}){
   const headers={"Content-Type":"application/json"};if(signature)headers["PAYMENT-SIGNATURE"]=signature;if(key)headers["Idempotency-Key"]=key;
   return verifyTransfer(new Request(origin+(opts.path??IBAN_PATH),{method:opts.method??"POST",headers,...(opts.method==="GET"?{}:{body:opts.raw??JSON.stringify(body)})}),env);
 }
 return{db,env,counts,outbound,logs,proof,request,restart(){journal=new AegiPaymentJournal(ctx,env);},close(){globalThis.fetch=realFetch;console.log=realLog;db.close();}};
}
async function assertNoPrivate(h,response){
 const data=await response.clone().text(), headers=JSON.stringify([...response.headers]);
 assert.ok(!data.includes(iban));assert.ok(!headers.includes(iban));
 assert.match(response.headers.get("Cache-Control"),/no-store/);
 assert.ok(!h.outbound.join("\n").includes(iban));assert.ok(!h.logs.join("\n").includes(iban));
}
test("unsigned, discovery, malformed, unsupported and disabled are never billed",async()=>{
 const h=harness();try{
   assert.equal(validateIBAN(iban).valid_structure,true);
   const get=await h.request(undefined,null,null,{method:"GET"});assert.equal(get.status,402);assert.equal(get.headers.get("AEGI-Discovery-Only"),"true");
   const empty=await h.request({});assert.equal(empty.status,402);assert.equal(empty.headers.get("AEGI-Discovery-Only"),"true");
   const preflight=await h.request(input);assert.equal(preflight.status,402);assert.equal(preflight.headers.get("AEGI-Discovery-Only"),null);
   const terms=JSON.parse(atob(preflight.headers.get("PAYMENT-REQUIRED")));assert.equal(terms.resource.url,origin+IBAN_PATH);assert.equal(terms.accepts[0].amount,"10000");await assertNoPrivate(h,preflight);
   for(const body of [{iban:123},{iban:""},{iban:"  "},{iban:"A\u200bB"},{...input,name:"extra"},{bad:true}])
      assert.equal((await h.request(body)).status,400);
   assert.equal((await h.request(input,null,null,{raw:JSON.stringify(input).replace("}",',"iban":"FR00"}')})).status,400);
   assert.equal((await h.request(input,null,null,{raw:" ".repeat(513)})).status,413);
   assert.equal((await h.request(input,null,null,{path:IBAN_PATH+"?ignored=1"})).status,400);
   assert.equal((await h.request({iban:"ZZ12123456789"})).status,422);
   assert.equal((await h.request(wrong)).status,402);
   assert.equal((await h.request(input,null,"bad-key")).status,400);
   assert.deepEqual(h.counts,{verify:0,settle:0,rpc:0,journal:0});
   h.env.AEGI_ENABLE_IBAN_INTEGRITY_PILOT="0";
   assert.equal((await h.request(input)).status,404);
 }finally{h.close();}
});
test("paid result, strict proof projection, keyed commitment, restart and retry no second charge",async()=>{
 const h=harness();try{
   const proof=h.proof();
   const r=await h.request(input,proof,privateKey);assert.equal(r.status,200);await assertNoPrivate(h,r);
   const v=await r.json();assert.equal(v.status,"VALID_STRUCTURE");assert.equal(v.account_ownership,"not_checked");assert.equal(v.execution_authorized,false);
   const receipt=JSON.parse(atob(r.headers.get("PAYMENT-RESPONSE")));assert.deepEqual(receipt,{success:true,network,payer,transaction:tx});
   const row=h.db.prepare("SELECT * FROM calls").get();assert.ok(!JSON.stringify(row).includes(iban));assert.ok(!JSON.stringify(row).includes(privateKey));
   const k=h.db.prepare("SELECT secret FROM iban_commitment_key").get().secret;
   assert.match(k,/^[a-f0-9]{64}$/);assert.notEqual(k,privateKey);
   const mac=createHmac("sha256",Buffer.from(k,"hex")).update(JSON.stringify(["aegi-iban-input-v1",row.id,iban])).digest("hex");
   assert.deepEqual(JSON.parse(row.input),[IBAN_PATH+":v1","hmac_sha256:"+mac]);
   assert.notEqual(mac,createHash("sha256").update(row.id+":"+JSON.stringify(input)).digest("hex"));
   assert.ok(!h.outbound.join("").includes("untrusted_extra"));assert.ok(!h.outbound.join("").includes(k));assert.ok(!h.logs.join("").includes(k));
   for(const o of h.outbound.map(JSON.parse).filter(x=>x.paymentPayload)){
      assert.deepEqual(Object.keys(o.paymentPayload),["x402Version","resource","accepted","payload"]);
      assert.deepEqual(Object.keys(o.paymentPayload.payload),["signature","authorization"]);
      assert.equal(o.paymentPayload.resource.description,pilotOffer(IBAN_PATH).description);
   }
   h.restart();
   const replay=await h.request(input,proof,privateKey);assert.equal(replay.status,200);assert.equal((await replay.json()).recovered,true);
   assert.equal((await h.request(wrong,proof,privateKey)).status,409);
   assert.equal((await h.request(input,proof,"c".repeat(64))).status,409);
   assert.equal((await h.request({records:[{id:"1"}],requiredFields:["id"]},proof,privateKey,{path:"/validate-json"})).status,409);
   h.env.AEGI_ENABLE_IBAN_INTEGRITY_PILOT="0";
   const recovered=await h.request(input,null,privateKey);assert.equal(recovered.status,200);await assertNoPrivate(h,recovered);
   assert.equal((await h.request(input,h.proof(),"e".repeat(64))).status,404);
   assert.equal(h.counts.verify,1);assert.equal(h.counts.settle,1);
 }finally{h.close();}
});
test("standard signed-only x402 client, negative structural verdict, unchanged retry",async()=>{
 const h=harness();try{
   const proof=h.proof();const paid=await h.request(wrong,proof);assert.equal(paid.status,200);
   const v=await paid.json();assert.equal(v.status,"INVALID_STRUCTURE");assert.equal(v.valid_structure,false);
   const repeat=await h.request(wrong,proof);assert.equal(repeat.status,200);assert.equal((await repeat.json()).recovered,true);
   assert.equal(h.counts.settle,1);
 }finally{h.close();}
});
test("proof rejects wrong network/resource/sig, unsupported input and facilitator refuses",async()=>{
 const h=harness({reject:true});try{
   assert.equal((await h.request(input,h.proof("/settlement-evidence"))).status,402);
   assert.equal((await h.request(input,h.proof(IBAN_PATH,p=>p.accepted.amount="1"))).status,402);
   assert.equal((await h.request(input,h.proof(IBAN_PATH,p=>p.payload.signature="xx"))).status,402);
   assert.equal((await h.request({iban:"ZZ12123456789"},h.proof())).status,422);
   assert.equal(h.counts.verify,0);
   assert.equal((await h.request(input,h.proof())).status,402);
   assert.equal(h.counts.verify,1);assert.equal(h.counts.settle,0);
   assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n,0);
 }finally{h.close();}
});
test("missing secret fails closed after restart; uncertain settlement is never blindly repeated",async()=>{
 const h=harness();try{
   assert.equal((await h.request(input,h.proof(),privateKey)).status,200);
   h.db.exec("DELETE FROM iban_commitment_key");h.restart();
   const r=await h.request(input,null,privateKey);assert.equal(r.status,503);
   assert.equal((await h.request(input,h.proof(),"e".repeat(64))).status,503);assert.equal(h.counts.settle,1);
 }finally{h.close();}
 const u=harness({settlementUnavailable:true});try{
   const proof=u.proof();assert.equal((await u.request(input,proof,privateKey)).status,409);
   const retry=await u.request(input,proof,privateKey);assert.ok([409,503].includes(retry.status));assert.equal(u.counts.settle,1);
 }finally{u.close();}
});
