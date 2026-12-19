import { Mppx, evm } from 'mppx/server';

// Candidate bridge: deliberately not exposed by the production Worker yet.
// Never use a separate settlement callback that pays outside AegiPaymentJournal.
const address=/^0x[0-9a-f]{40}$/i, hash=/^0x[0-9a-f]{64}$/i, idempotency=/^[0-9a-f]{64}$/;
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const json=(status,data,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store',...extra}});
const encode=value=>btoa(JSON.stringify(value));
async function digest(text){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
}
async function boundedBody(request){
  const reader=request.body?.getReader();
  if(!reader)throw Error('Missing body');
  const chunks=[];let total=0;
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;
      if(total>4096)throw Error('Oversize');
      chunks.push(value);
    }
  }finally{await reader.cancel().catch(()=>{});}
  const raw=new Uint8Array(total);let offset=0;
  for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.byteLength;}
  const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('Invalid body');
  return raw;
}
export async function nativeMppBridge(request,{enabled,recipient,secretKey,journal,network='eip155:8453',attemptId}){
  if(enabled!==true||!address.test(recipient??'')||/^0x0{40}$/i.test(recipient)||
    typeof secretKey!=='string'||new TextEncoder().encode(secretKey).length<32||
    !journal||typeof journal.fetch!=='function')return json(503,{error:'MPP unavailable'});
  const url=new URL(request.url);
  if(url.pathname!=='/validate-json-mpp'||url.search||request.method!=='POST')return json(405,{error:'POST required'},{Allow:'POST, OPTIONS'});
  if(!['eip155:8453','eip155:84532'].includes(network))return json(503,{error:'Unsupported network'});
  if(request.headers.has('PAYMENT-SIGNATURE')||request.headers.has('X-PAYMENT')||request.headers.has('Payment-Authorization')||
     (request.headers.has('Authorization')&&!/^Payment\s/i.test(request.headers.get('Authorization')))||
     (request.headers.get('Authorization')??'').length>8192)return json(400,{error:'Native MPP only'});
  const key=request.headers.get('Idempotency-Key')??'';
  // Unsigned registry probes may omit headers and body. Issue an SDK-generated
  // discovery-only challenge bound to a throwaway private key and synthetic input.
  // Never disclose the key or route a probe to the actual payment journal.
  if(network==='eip155:8453'&&!request.headers.has('Idempotency-Key')&&!request.headers.has('Authorization')){
    const probeKey=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
    const probe=new Request(request.url,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':probeKey},
      body:JSON.stringify({records:[{id:'discovery-only'}],requiredFields:['id']})});
    const result=await nativeMppBridge(probe,{enabled,recipient,secretKey,network,journal:{fetch:async()=>{throw Error('Discovery cannot settle')}}});
    if(result.status!==402||!/^Payment\s/i.test(result.headers.get('WWW-Authenticate')??'')||result.headers.has('Payment-Receipt'))
      return json(503,{error:'MPP discovery unavailable'});
    const headers=new Headers(result.headers);
    headers.set('AEGI-Discovery-Only','1');
    return new Response(result.body,{status:402,headers});
  }
  if(!idempotency.test(key))return json(400,{error:'Private random 32-byte Idempotency-Key required'});
  let raw;
  try{raw=await boundedBody(request);}catch{return json(400,{error:'Invalid JSON or body size'});}
  const live=network==='eip155:8453';
  // Must match the existing journal configuration exactly. Test mode uses the existing 0.001 price.
  const asset=live?'0x833589fcd6edb6e08f4c7c32d4f71b54bda02913':'0x036cbd53842c5426634e7929541ec2318f3dcf7e';
  const amount=live?'10000':'1000';
  const requirements={scheme:'exact',network,asset,amount,payTo:recipient,maxTimeoutSeconds:60,
    extra:{name:live?'USD Coin':'USDC',version:'2'}};
  let journalReply=null, journalAttempted=false, journalStatus=null;
  const payment=Mppx.create({secretKey,requireHttps:true,methods:[evm.charge({
    currency:live?evm.assets.base.USDC:evm.assets.baseSepolia.USDC,recipient,
    // SDK checks signature and challenge binding before calling this function.
    // The existing journal independently verifies the authorization, validates the
    // service input, reserves the operation and settles via its existing facilitator.
    settle:async ({payload,request:terms})=>{
      if(!equal(terms.currency,asset)||!equal(terms.recipient,recipient)||
         terms.amount!==amount||terms.methodDetails.chainId!==Number(network.split(':')[1])||
         !address.test(payload.from??'')||!equal(payload.to,recipient)||payload.value!==amount||
         !hash.test(payload.nonce??''))throw Error('Payment terms mismatch');
      const proof={x402Version:2,accepted:requirements,payload:{authorization:{
        from:payload.from,to:payload.to,value:payload.value,validAfter:payload.validAfter,
        validBefore:payload.validBefore,nonce:payload.nonce},signature:payload.signature}};
      const internal=new Request(new URL('/validate-json',url.origin),{method:'POST',
        headers:{'Content-Type':'application/json','PAYMENT-SIGNATURE':encode(proof),
          'Idempotency-Key':key,'x-aegi-attempt-id':attemptId??crypto.randomUUID()},body:raw});
      journalAttempted=true;
      const result=await journal.fetch(internal);
      journalStatus=result.status;
      if(result.status!==200)throw Error(result.status===402?'Payment not accepted':'Journal declined or settlement uncertain; do not retry another protocol');
      const encoded=result.headers.get('PAYMENT-RESPONSE');
      if(!encoded)throw Error('Missing journal receipt');
      const settled=JSON.parse(atob(encoded));
      if(settled.success!==true||settled.network!==network||!equal(settled.payer,payload.from)||
         !hash.test(settled.transaction??''))throw Error('Journal receipt mismatch');
      journalReply=result;
      return {reference:settled.transaction};
    }
  })]});
  // Scope binds the private operation key without disclosing it in challenge metadata.
  const scope='AEGI-native-MPP:'+await digest(key);
  const input=new Request(request.url,{method:'POST',headers:request.headers,body:raw});
  try{
    const result=await payment.evm.charge({amount:live?'0.01':'0.001',digest:true,scope,
      description:'AEGI deterministic JSON validation'})(input);
    if(result.status===402){
      if(journalAttempted&&journalStatus!==402)return json(409,{status:'reconciliation_required',reason:'Do not switch payment protocols'});
      if(journalAttempted&&journalStatus===402)return json(402,{status:'payment_not_accepted',settlement_started:false,reason:'Payment authorization not accepted'});
      const headers=new Headers(result.challenge.headers);
      headers.delete('PAYMENT-REQUIRED');
      return new Response(result.challenge.body,{status:result.challenge.status,headers});
    }
    if(!journalReply)return json(503,{status:'indeterminate'});
    const headers=new Headers(journalReply.headers);
    headers.delete('PAYMENT-RESPONSE');
    return result.withReceipt(new Response(journalReply.body,{status:200,headers}));
  }catch{return json(503,{status:'indeterminate',reason:'Do not switch payment protocols until reconciled'});}
}
