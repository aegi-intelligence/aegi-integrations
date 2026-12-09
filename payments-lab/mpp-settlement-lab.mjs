import { Mppx as Server, evm as serverEvm } from 'mppx/server';
import { Mppx as Client, evm as clientEvm } from 'mppx/client';

export const TEST_URL = 'http://127.0.0.1:8788/lab/mpp-settlement';
export const TEST_NETWORK = 'eip155:84532';
export const TEST_ASSET = '0x036cbd53842c5426634e7929541ec2318f3dcf7e';
const FACILITATOR = 'https://facilitator.payai.network';
const ADDRESS = /^0x[0-9a-f]{40}$/i, HASH = /^0x[0-9a-f]{64}$/i;
const same = (a,b) => typeof a==='string' && typeof b==='string' && a.toLowerCase()===b.toLowerCase();

export function createSettlementLab({recipient,payer,secretKey,db,upstream}) {
  if(!ADDRESS.test(recipient??'')||!ADDRESS.test(payer??'')||same(recipient,payer)||
     /^0x0{40}$/i.test(recipient)||/^0x0{40}$/i.test(payer)||
     typeof secretKey!=='string'||new TextEncoder().encode(secretKey).length<32||
     !db||typeof upstream!=='function') throw Error('Dedicated testnet configuration required');
  // One fixed synthetic purchase per database, including after process restart.
  // Never delete a reservation to retry an uncertain settlement.
  db.exec("CREATE TABLE IF NOT EXISTS mpp_lab (operation TEXT PRIMARY KEY, authorization TEXT UNIQUE NOT NULL, state TEXT NOT NULL, tx TEXT)");
  const row=()=>db.prepare("SELECT state, tx FROM mpp_lab WHERE operation='synthetic-purchase-v1'").get()??null;
  async function facilitatorFetch(input,init) {
    const req=new Request(input,init);
    if(req.method!=='POST'||![FACILITATOR+'/verify',FACILITATOR+'/settle'].includes(req.url))
      throw Error('Unexpected facilitator request');
    const data=await req.clone().json(), r=data.paymentRequirements, p=data.paymentPayload, a=p?.payload?.authorization;
    if(data.x402Version!==2||p?.x402Version!==2||r?.scheme!=='exact'||
      r.network!==TEST_NETWORK||!same(r.asset,TEST_ASSET)||!same(r.payTo,recipient)||r.amount!=='10000'||
      p.accepted?.network!==TEST_NETWORK||p.accepted?.scheme!=='exact'||!same(p.accepted?.asset,TEST_ASSET)||
      !same(p.accepted?.payTo,recipient)||p.accepted?.amount!=='10000'||
      !same(a?.from,payer)||!same(a?.to,recipient)||a?.value!=='10000'||!HASH.test(a?.nonce??''))
      throw Error('Testnet terms mismatch');
    if(row()) throw Error('Test operation already reserved; reconcile instead');
    const settling=req.url.endsWith('/settle');
    if(settling) {
      const reserved=db.prepare("INSERT OR IGNORE INTO mpp_lab(operation,authorization,state) VALUES('synthetic-purchase-v1',?,'reserved')").run(a.from.toLowerCase()+':'+a.nonce.toLowerCase());
      if(Number(reserved.changes)!==1) throw Error('Duplicate settlement blocked');
    }
    try {
      const response=await upstream(req);
      if(!response.ok) throw Error('Facilitator unavailable or rejected');
      const body=await response.json();
      if(settling) {
        if(body.success!==true||body.network!==TEST_NETWORK||!HASH.test(body.transaction??'')||
           (body.payer!==undefined&&!same(body.payer,payer))) throw Error('Unconfirmed settlement');
        db.prepare("UPDATE mpp_lab SET state='reported_success',tx=? WHERE operation='synthetic-purchase-v1'").run(body.transaction);
      } else if(body.isValid!==true||(body.payer!==undefined&&!same(body.payer,payer))) {
        throw Error('Verification rejected');
      }
      return Response.json(body);
    } catch {
      if(settling) db.prepare("UPDATE mpp_lab SET state='indeterminate' WHERE operation='synthetic-purchase-v1' AND state='reserved'").run();
      throw Error('Testnet verification or settlement unavailable; do not retry an uncertain settlement');
    }
  }
  const mpp=Server.create({secretKey,requireHttps:true,methods:[serverEvm.charge({
    currency:serverEvm.assets.baseSepolia.USDC,recipient,
    x402:{facilitator:FACILITATOR,fetch:facilitatorFetch,maxTimeoutSeconds:60}
  })]});
  const charge=mpp.evm.charge({amount:'0.01',description:'AEGI synthetic TESTNET payment only',scope:'GET /lab/mpp-settlement'});
  async function handle(request){
    if(request.url!==TEST_URL||request.method!=='GET'||request.headers.has('PAYMENT-SIGNATURE')||
       request.headers.has('X-PAYMENT')||request.headers.has('Payment-Authorization')||
       (request.headers.has('Authorization')&&!/^Payment\s/i.test(request.headers.get('Authorization'))))
      return Response.json({error:'native MPP test only'},{status:400});
    if(row())return Response.json({status:'reconciliation_required'},{status:409});
    const result=await charge(request);
    if(result.status===402){
      const h=new Headers(result.challenge.headers);
      // The SDK can offer both protocols; this lab must prove native MPP, not x402 client compatibility.
      h.delete('PAYMENT-REQUIRED');
      return new Response(result.challenge.body,{status:result.challenge.status,headers:h});
    }
    if(row()?.state!=='reported_success')return Response.json({status:'indeterminate'},{status:503});
    return result.withReceipt(Response.json({status:'TESTNET_ONLY',transaction:row().tx}));
  }
  return {handle,status:row};
}

export async function payNativeOnce(lab,account) {
  let paidRequest=null;
  const client=Client.create({polyfill:false,requireHttps:true,maxPaymentRetries:1,
    methods:[clientEvm.charge({account,networks:[84532],currencies:[clientEvm.assets.baseSepolia.USDC],maxAmount:'0.01'})],
    fetch:async(input,init)=>{
      const req=new Request(input,init);
      if(req.url!==TEST_URL||req.method!=='GET')throw Error('Unexpected destination');
      if(req.headers.has('PAYMENT-SIGNATURE'))throw Error('x402 fallback forbidden');
      if(req.headers.has('Authorization')){
        if(paidRequest||!/^Payment\s/i.test(req.headers.get('Authorization')))throw Error('Unexpected payment retry');
        paidRequest=req.clone();
      }
      return lab.handle(req);
    }
  });
  const response=await client.fetch(TEST_URL,{method:'GET',redirect:'error'});
  return {response,paidRequest};
}
