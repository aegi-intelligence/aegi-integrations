import test from 'node:test';
import assert from 'node:assert/strict';
import {Mppx,evm} from 'mppx/client';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {nativeMppBridge} from './mpp-journal-bridge.mjs';
const url='https://example.test/validate-json-mpp';
const payer=privateKeyToAccount(generatePrivateKey()), recipient=privateKeyToAccount(generatePrivateKey()).address;
const key='a'.repeat(64), tx='0x'+'b'.repeat(64),body=JSON.stringify({records:[{id:'sample'}],requiredFields:['id']});
const headers={'Content-Type':'application/json','Idempotency-Key':key};
function fixture({decline=false}={}){
 let invocations=0, paid;
 const config={enabled:true,recipient,secretKey:'synthetic-fixture-not-a-production-secret',journal:{async fetch(req){
   invocations++;
   assert.equal(new URL(req.url).pathname,'/validate-json');
   assert.equal(req.headers.get('idempotency-key'),key);
   assert.equal(await req.text(),body);
   const p=JSON.parse(atob(req.headers.get('payment-signature')));
   assert.equal(p.x402Version,2);assert.equal(p.accepted.network,'eip155:8453');
   assert.equal(p.accepted.amount,'10000');assert.equal(p.payload.authorization.from.toLowerCase(),payer.address.toLowerCase());
   if(decline)return Response.json({status:'settlement_pending_review'},{status:409});
   return Response.json({status:'PASS',verification_id:'synthetic'},{headers:{'PAYMENT-RESPONSE':btoa(JSON.stringify({success:true,network:'eip155:8453',payer:payer.address,transaction:tx}))}});
 }}};
 const client=Mppx.create({polyfill:false,maxPaymentRetries:1,methods:[evm.charge({account:payer,networks:[8453],currencies:[evm.assets.base.USDC],maxAmount:'0.01'})],
 fetch:async(input,init)=>{const req=new Request(input,init);assert.equal(req.url,url);if(req.headers.has('authorization'))paid=req.clone();return nativeMppBridge(req,config)}});
 return {config,client,count:()=>invocations,paid:()=>paid};
}
test('native signature converted to exact journal request, no independent settlement',async()=>{
 const f=fixture();const r=await f.client.fetch(url,{method:'POST',headers,body});
 assert.equal(r.status,200);assert.ok(r.headers.has('payment-receipt'));assert.equal(r.headers.has('payment-response'),false);assert.equal((await r.json()).status,'PASS');assert.equal(f.count(),1);
 const signed=f.paid();assert.ok(signed);
 const changed=new Request(url,{method:'POST',headers:signed.headers,body:JSON.stringify({records:[{id:'changed'}],requiredFields:['id']})});
 assert.notEqual((await nativeMppBridge(changed,f.config)).status,200);assert.equal(f.count(),1);
 const otherKey=new Headers(signed.headers);otherKey.set('Idempotency-Key','c'.repeat(64));
 assert.notEqual((await nativeMppBridge(new Request(url,{method:'POST',headers:otherKey,body}),f.config)).status,200);assert.equal(f.count(),1);
});
test('disabled and malformed requests cannot call journal',async()=>{
 const f=fixture();assert.equal((await nativeMppBridge(new Request(url,{method:'POST',headers,body}),{...f.config,enabled:false})).status,503);
 assert.equal((await nativeMppBridge(new Request(url,{method:'POST',headers:{Authorization:'Payment invalid'},body}),f.config)).status,400);
 assert.equal((await nativeMppBridge(new Request(url,{method:'POST',headers:{...headers,'PAYMENT-SIGNATURE':'bad'},body}),f.config)).status,400);assert.equal(f.count(),0);
});
test('uncertain journal result returns reconciliation state, not another 402 offer',async()=>{
 const f=fixture({decline:true});const r=await f.client.fetch(url,{method:'POST',headers,body});
 assert.equal(r.status,409);assert.equal(r.headers.has('www-authenticate'),false);assert.equal(f.count(),1);
});

test('unsigned registry probes return discovery-only SDK challenges without journal access',async()=>{
 const f=fixture();
 for(const probeBody of [undefined,'{}',body]){
  const r=await nativeMppBridge(new Request(url,{method:'POST',body:probeBody}),f.config);
  assert.equal(r.status,402);assert.match(r.headers.get('www-authenticate')??'',/^Payment\s/i);
  assert.equal(r.headers.get('aegi-discovery-only'),'1');assert.equal(r.headers.get('payment-receipt'),null);
 }
 const real=await nativeMppBridge(new Request(url,{method:'POST',headers,body}),f.config);
 assert.equal(real.status,402);assert.equal(real.headers.get('aegi-discovery-only'),null);
 assert.equal((await nativeMppBridge(new Request(url,{method:'POST',headers:{'Idempotency-Key':'invalid'},body}),f.config)).status,400);
 assert.equal((await nativeMppBridge(new Request(url,{method:'POST',headers:{Authorization:'Payment invalid'},body}),f.config)).status,400);
 assert.equal(f.count(),0);
});
