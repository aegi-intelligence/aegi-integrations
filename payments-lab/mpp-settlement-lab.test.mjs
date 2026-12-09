import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {createSettlementLab,payNativeOnce,TEST_URL,TEST_NETWORK} from './mpp-settlement-lab.mjs';
function fixture({uncertain=false}={}) {
  const payer=privateKeyToAccount(generatePrivateKey()), recipient=privateKeyToAccount(generatePrivateKey()).address;
  const db=new DatabaseSync(':memory:');
  const calls=[];
  const tx='0x'+'1'.repeat(64);
  const config={recipient,payer:payer.address,secretKey:'offline-qualification-fixture-not-a-production-secret',db,
    upstream:async req=>{
      calls.push(new URL(req.url).pathname);
      if(req.url.endsWith('/verify'))return Response.json({isValid:true,payer:payer.address});
      if(uncertain)throw Error('connection lost');
      return Response.json({success:true,network:TEST_NETWORK,transaction:tx,payer:payer.address});
    }};
  return {payer,db,calls,tx,config,lab:createSettlementLab(config)};
}
test('real native SDK signature and simulated facilitator settlement, then replay blocked',async()=>{
  const f=fixture();
  try{
    const {response,paidRequest}=await payNativeOnce(f.lab,f.payer);
    assert.equal(response.status,200);
    assert.ok(response.headers.get('payment-receipt'));
    assert.equal(response.headers.get('payment-response'),null);
    assert.match(paidRequest.headers.get('authorization'),/^Payment\s/i);
    assert.deepEqual(f.calls,['/verify','/settle']);
    assert.equal((await response.json()).transaction,f.tx);
    assert.equal(f.lab.status().state,'reported_success');
    const restarted=createSettlementLab(f.config);
    assert.equal((await restarted.handle(paidRequest)).status,409);
    assert.deepEqual(f.calls,['/verify','/settle']);
  }finally{f.db.close()}
});
test('unsigned discovery and invalid x402 credential never reach facilitator',async()=>{
  const f=fixture();
  try{
    const r=await f.lab.handle(new Request(TEST_URL));
    assert.equal(r.status,402);assert.match(r.headers.get('www-authenticate')??'',/Payment\s/i);
    assert.equal(r.headers.get('payment-required'),null);
    assert.equal((await f.lab.handle(new Request(TEST_URL,{headers:{'PAYMENT-SIGNATURE':'invalid'}}))).status,400);
    assert.deepEqual(f.calls,[]);
  }finally{f.db.close()}
});
test('uncertain settlement reserved permanently and never retried',async()=>{
  const f=fixture({uncertain:true});
  try{
    try{const r=await payNativeOnce(f.lab,f.payer);assert.notEqual(r.response.status,200)}catch{}
    assert.equal(f.lab.status()?.state,'indeterminate');
    const restarted=createSettlementLab(f.config);
    assert.equal((await restarted.handle(new Request(TEST_URL))).status,409);
    assert.deepEqual(f.calls,['/verify','/settle']);
  }finally{f.db.close()}
});
