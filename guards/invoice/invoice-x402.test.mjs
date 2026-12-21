import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {DatabaseSync} from "node:sqlite";
import {createHash,createHmac} from "node:crypto";
import {INVOICE_PATH, pilotOffer, pilotOffers} from "../experimental/public-pilot.mjs";
import {invoiceExample} from "./invoice-offer.mjs";
import {validateIBAN} from "../iban/iban-integrity.mjs";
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
const input=structuredClone(invoiceExample);input.invoice.iban=input.approvedOrder.approvedIban=input.proposedPayment.iban=iban;
input.invoice.invoiceId=input.proposedPayment.invoiceId="PRIVATE-INVOICE-ID";input.invoice.beneficiaryId=input.approvedOrder.beneficiaryId=input.proposedPayment.beneficiaryId="PRIVATE-BENEFICIARY-ID";
const wrong=structuredClone(input);wrong.proposedPayment.amountMinor="11999";
const privateKey="a".repeat(64);
function harness({reject=false,settlementUnavailable=false}={}){
 const db=new DatabaseSync(":memory:");const sql={exec(q,...args){const rows=db.prepare(q).all(...args);return{toArray:()=>rows,one:()=>rows[0]};}};
 const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_ENABLE_INVOICE_INTEGRITY_PILOT:"1",AEGI_PROD_RECIPIENT:payTo};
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
 function proof(path=INVOICE_PATH,edit=()=>{}){
   const data={x402Version:2,resource:{url:origin+path,description:iban},accepted:{network,asset,scheme:"exact",amount:"10000",payTo,extra:{iban}},
     payload:{authorization:{from:payer,to:payTo,value:"10000",validAfter:"0",validBefore:"9999999999",nonce:"0x"+(++nonce).toString(16).padStart(64,"0"),iban},
     signature:"0x"+"ab".repeat(65),iban},extensions:{iban},iban};
   edit(data);return btoa(JSON.stringify(data));
 }
 async function request(body,signature,key,opts={}){
   const headers={"Content-Type":"application/json"};if(signature)headers["PAYMENT-SIGNATURE"]=signature;if(key)headers["Idempotency-Key"]=key;
   return verifyTransfer(new Request(origin+(opts.path??INVOICE_PATH),{method:opts.method??"POST",headers,...(opts.method==="GET"?{}:{body:opts.raw??JSON.stringify(body)})}),env);
 }
 return{db,env,counts,outbound,logs,proof,request,restart(){journal=new AegiPaymentJournal(ctx,env);},close(){globalThis.fetch=realFetch;console.log=realLog;db.close();}};
}
const privateMarkers=[iban,'PRIVATE-INVOICE-ID','PRIVATE-BENEFICIARY-ID'];
function noPrivate(s){for(const marker of privateMarkers)assert.ok(!s.includes(marker),`privacy marker leaked`);}
async function assertNoPrivate(h,response){noPrivate(await response.clone().text());noPrivate(JSON.stringify([...response.headers]));noPrivate(h.outbound.join('\n'));noPrivate(h.logs.join('\n'));assert.match(response.headers.get('Cache-Control'),/no-store/);}
test('all pilot Bazaar resource descriptions fit the 500-character catalog limit',()=>{
 for(const o of pilotOffers)assert.ok(o.description.length>0&&o.description.length<=500,o.path);
});
test('free discovery and malformed/unsupported/disabled input do not enter journal',async()=>{
 const h=harness();try{
  assert.equal(validateIBAN(iban).valid_structure,true);
  for(const [body,opts] of [[undefined,{method:'GET'}],[{},{}],[input,{}],[wrong,{}]]){const r=await h.request(body,null,null,opts);assert.equal(r.status,402);assert.equal(r.headers.get('PAYMENT-RESPONSE'),null);assert.equal(JSON.parse(atob(r.headers.get('PAYMENT-REQUIRED'))).accepts[0].amount,'10000');await assertNoPrivate(h,r);}
  for(const raw of ['{"invoice":{}}',JSON.stringify(input).replace('"invoiceId":"PRIVATE-INVOICE-ID"','"invoiceId":"PRIVATE-INVOICE-ID","invoice\\u0049d":"DUPLICATE"')]){const r=await h.request(null,null,null,{raw});assert.equal(r.status,400);assert.equal(r.headers.get('PAYMENT-REQUIRED'),null);}
  assert.equal((await h.request(input,null,null,{path:INVOICE_PATH+'?test=1'})).status,400);
  assert.equal((await h.request(input,null,null,{raw:' '.repeat(32769)})).status,413);
  const badType=await verifyTransfer(new Request(origin+INVOICE_PATH,{method:'POST',body:JSON.stringify(input)}),h.env);assert.equal(badType.status,415);
  const unsupported=structuredClone(input);unsupported.invoice.iban=unsupported.approvedOrder.approvedIban=unsupported.proposedPayment.iban='ZZ82 TEST 1234';
  assert.equal((await h.request(unsupported,h.proof())).status,422); // parsed before facilitator, even with proof
  assert.equal(h.counts.verify,0);assert.equal(h.counts.settle,0);assert.equal(h.counts.rpc,0);
  h.env.AEGI_ENABLE_INVOICE_INTEGRITY_PILOT='0';assert.equal((await h.request(input)).status,404);
 }finally{h.close();}
});
test('PASS receipt, HMAC privacy, replay/restart, changed input, cross-asset key and no double debit',async()=>{
 const h=harness();try{
  const proof=h.proof(INVOICE_PATH,p=>{p.payload.privateInvoice=input;p.extensions.privateInvoice=input;});
  const r=await h.request(input,proof,privateKey);assert.equal(r.status,200);await assertNoPrivate(h,r);const v=await r.json();assert.equal(v.status,'PASS');assert.equal(v.execution_authorized,false);
  const receipt=JSON.parse(atob(r.headers.get('PAYMENT-RESPONSE')));assert.deepEqual(receipt,{success:true,network,payer,transaction:tx});
  const row=h.db.prepare('SELECT * FROM calls').get();noPrivate(JSON.stringify(row));assert.ok(!JSON.stringify(row).includes(privateKey));assert.match(row.input,/^\["\/validate-invoice:v1","hmac_sha256:[0-9a-f]{64}"\]$/);
  const secret=h.db.prepare('SELECT secret FROM invoice_commitment_key').get().secret;assert.match(secret,/^[a-f0-9]{64}$/);assert.ok(!h.outbound.join('').includes(secret));assert.ok(!h.logs.join('').includes(secret));
  for(const o of h.outbound.map(JSON.parse).filter(x=>x.paymentPayload)){assert.deepEqual(Object.keys(o.paymentPayload),['x402Version','resource','accepted','payload']);assert.deepEqual(Object.keys(o.paymentPayload.payload),['signature','authorization']);assert.equal(o.paymentPayload.resource.description,pilotOffer(INVOICE_PATH).description);}
  h.restart();const reordered=Object.fromEntries(Object.entries(input).reverse());const replay=await h.request(reordered,proof,privateKey);assert.equal(replay.status,200);assert.equal((await replay.json()).recovered,true);
  assert.equal((await h.request(wrong,proof,privateKey)).status,409);assert.equal((await h.request(input,proof,'c'.repeat(64))).status,409);
  assert.equal((await h.request({records:[{id:'1'}],requiredFields:['id']},proof,privateKey,{path:'/validate-json'})).status,409);
  h.env.AEGI_ENABLE_INVOICE_INTEGRITY_PILOT='0';assert.equal((await h.request(input,null,privateKey)).status,200);assert.equal((await h.request(input,h.proof(),'e'.repeat(64))).status,404);assert.equal(h.counts.verify,1);assert.equal(h.counts.settle,1);
 }finally{h.close();}
});
test('FAIL is conclusive and standard signed-only replay is safe',async()=>{const h=harness();try{const p=h.proof();const paid=await h.request(wrong,p);assert.equal(paid.status,200);await assertNoPrivate(h,paid);assert.equal((await paid.json()).status,'FAIL');const replay=await h.request(wrong,p);assert.equal(replay.status,200);assert.equal((await replay.json()).recovered,true);assert.equal(h.counts.settle,1);}finally{h.close();}});
test('wrong proof, rejected verify, missing key and uncertain settlement do not debit twice',async()=>{const h=harness({reject:true});try{assert.equal((await h.request(input,h.proof('/validate-iban'))).status,402);assert.equal((await h.request(input,h.proof(INVOICE_PATH,p=>p.accepted.amount='1'))).status,402);assert.equal((await h.request(input,h.proof(INVOICE_PATH,p=>p.payload.signature='bad'))).status,402);assert.equal(h.counts.verify,0);assert.equal((await h.request(input,h.proof())).status,402);assert.equal(h.counts.settle,0);}finally{h.close();}
 const l=harness();try{assert.equal((await l.request(input,l.proof(),privateKey)).status,200);l.db.exec('DELETE FROM invoice_commitment_key');l.restart();assert.equal((await l.request(input,null,privateKey)).status,503);assert.equal((await l.request(input,l.proof(),'e'.repeat(64))).status,503);assert.equal(l.counts.settle,1);}finally{l.close();}
 const u=harness({settlementUnavailable:true});try{const p=u.proof();assert.equal((await u.request(input,p,privateKey)).status,409);assert.ok([409,503].includes((await u.request(input,p,privateKey)).status));assert.equal(u.counts.settle,1);}finally{u.close();}
});
test('isolated preview offers unsigned testnet terms only and never journals',async()=>{
 const base='https://abc123-aegi-integrations.malglaivecyril.workers.dev';const env={AEGI_ENABLE_MAINNET_SETTLEMENT:'0',AEGI_ENABLE_INVOICE_PREVIEW_PROBE:'1',AEGI_TEST_RECIPIENT:payTo,AEGI_PAYMENT_JOURNAL:{getByName(){throw Error('journal must not be used')}}};
 const call=(sig=false,body=input)=>verifyTransfer(new Request(base+INVOICE_PATH,{method:'POST',headers:{'Content-Type':'application/json',...(sig?{'PAYMENT-SIGNATURE':'synthetic'}:{})},body:JSON.stringify(body)}),env);
 const r=await call();assert.equal(r.status,402);assert.equal(r.headers.get('AEGI-Discovery-Only'),'true');const terms=JSON.parse(atob(r.headers.get('PAYMENT-REQUIRED')));assert.equal(terms.resource.url,base+INVOICE_PATH);assert.equal(terms.accepts[0].network,'eip155:84532');assert.equal((await call(true)).status,403);assert.equal((await call(false,{bad:true})).status,400);assert.ok(!terms.resource.description.includes(iban));
});
