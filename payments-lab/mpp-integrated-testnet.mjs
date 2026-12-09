// One controlled payment to the actual local Worker + Durable Object on Base Sepolia.
// No mainnet keys, real funds, automatic retries or remote HTTP destinations.
import { Mppx, evm } from 'mppx/client';
import { Receipt } from 'mppx';
import {privateKeyToAccount} from 'viem/accounts';
import {createPublicClient,http,parseAbi,parseEventLogs} from 'viem';
import {baseSepolia} from 'viem/chains';
import {randomBytes} from 'node:crypto';
import {existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const url='http://127.0.0.1:8789/validate-json-mpp';
const asset='0x036cbd53842c5426634e7929541ec2318f3dcf7e';
const recipient=process.env.AEGI_MPP_TEST_RECIPIENT;
const key=process.env.AEGI_MPP_TEST_PAYER_KEY;
if(process.env.AEGI_MPP_TESTNET_PAY!=='YES'||!/^0x[0-9a-f]{64}$/i.test(key??'')||
 !/^0x[0-9a-f]{40}$/i.test(recipient??'')||!process.env.LOCALAPPDATA)throw Error('Explicit dedicated testnet configuration required');
const account=privateKeyToAccount(key), same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
if(same(account.address,recipient))throw Error('Use two separate test wallets');
const marker=join(process.env.LOCALAPPDATA,'AEGI','secrets','mpp-integrated-testnet-reservation.json');
if(existsSync(marker))throw Error('Existing reservation; reconcile before any retry');
const chain=createPublicClient({chain:baseSepolia,transport:http('https://base-sepolia-rpc.publicnode.com',{retryCount:0,timeout:10000})});
if(await chain.getChainId()!==84532)throw Error('Wrong RPC chain');
const balance=await chain.readContract({address:asset,abi:parseAbi(['function balanceOf(address) view returns (uint256)']),functionName:'balanceOf',args:[account.address]});
if(balance<1000n)throw Error('Insufficient testnet USDC');
const idem=randomBytes(32).toString('hex');
const headers={'Content-Type':'application/json','Idempotency-Key':idem};
const body=JSON.stringify({records:[{id:'controlled-testnet'}],requiredFields:['id']});
let sent=false;
const client=Mppx.create({polyfill:false,requireHttps:true,maxPaymentRetries:1,
 methods:[evm.charge({account,networks:[84532],currencies:[evm.assets.baseSepolia.USDC],maxAmount:'0.001'})],
 onChallenge:async challenge=>{
  const r=challenge.request;
  if(challenge.method!=='evm'||challenge.intent!=='charge'||r.methodDetails?.chainId!==84532||
     !same(r.recipient,recipient)||!same(r.currency,asset)||r.amount!=='1000')return false;
 },
 fetch:async(input,init)=>{
  const req=new Request(input,init);
  if(req.url!==url||req.method!=='POST'||req.headers.has('PAYMENT-SIGNATURE')||
    req.headers.get('Idempotency-Key')!==idem)throw Error('Unexpected request');
  if(req.headers.has('Authorization')){
    if(sent||!/^Payment\s/i.test(req.headers.get('Authorization')))throw Error('No retry permitted');
    writeFileSync(marker,JSON.stringify({state:'reserved',created:new Date().toISOString()}),{flag:'wx'});
    sent=true;
  }
  return fetch(req,{redirect:'error',signal:AbortSignal.timeout(90000)});
 }});
const response=await client.fetch(url,{method:'POST',headers,body,redirect:'error'});
if(response.status!==200||!sent||!response.headers.has('Payment-Receipt'))throw Error('Payment not confirmed; inspect Worker journal; do not retry if reserved');
const receipt=Receipt.fromResponse(response);
const result=await response.json();
if(receipt.status!=='success'||!/^0x[0-9a-f]{64}$/i.test(receipt.reference??'')||result.status!=='PASS')
 throw Error('Receipt or result invalid; reconcile');
writeFileSync(marker,JSON.stringify({state:'receipt_received',transaction:receipt.reference,verification_id:result.verification_id}));
const tx=await chain.waitForTransactionReceipt({hash:receipt.reference,confirmations:1,timeout:60000,retryCount:0});
const matches=parseEventLogs({abi:parseAbi(['event Transfer(address indexed from,address indexed to,uint256 value)']),logs:tx.logs,eventName:'Transfer'}).filter(e=>same(e.address,asset)&&same(e.args.from,account.address)&&same(e.args.to,recipient)&&e.args.value===1000n);
if(tx.status!=='success'||matches.length!==1)throw Error('Transfer mismatch; reconcile');
console.log('Integrated Worker MPP HTTP 200 / PASS / native receipt / TESTNET transfer 0.001 USDC confirmed');
console.log('https://sepolia.basescan.org/tx/'+receipt.reference);
