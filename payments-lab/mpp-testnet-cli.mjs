// Explicit single testnet purchase, never a production route.
import {DatabaseSync} from 'node:sqlite';
import {privateKeyToAccount} from 'viem/accounts';
import {createPublicClient,http,parseAbi,parseEventLogs} from 'viem';
import {baseSepolia} from 'viem/chains';
import {join} from 'node:path';
import {createSettlementLab,payNativeOnce,TEST_ASSET} from './mpp-settlement-lab.mjs';

const mode=process.argv[2];
if(!['pay','reconcile'].includes(mode)) throw Error('Use pay or reconcile');
if(!process.env.LOCALAPPDATA)throw Error('Windows local test directory required');
const secretKey=process.env.MPP_SECRET_KEY;
const key=process.env.AEGI_MPP_TEST_PAYER_KEY;
const recipient=process.env.AEGI_MPP_TEST_RECIPIENT;
if(!/^0x[0-9a-f]{64}$/i.test(key??''))throw Error('Dedicated testnet payer missing');
const payer=privateKeyToAccount(key);
const db=new DatabaseSync(join(process.env.LOCALAPPDATA,'AEGI','secrets','mpp-settlement-testnet.sqlite'));
const client=createPublicClient({chain:baseSepolia,transport:http('https://base-sepolia-rpc.publicnode.com',{retryCount:0,timeout:10000})});
try{
  if(await client.getChainId()!==84532)throw Error('Unexpected RPC chain');
  const lab=createSettlementLab({recipient,payer:payer.address,secretKey,db,upstream:request=>fetch(request,{redirect:'error',signal:AbortSignal.timeout(25000)})});
  if(mode==='pay'){
    if(process.env.AEGI_MPP_TESTNET_PAY!=='YES')throw Error('Explicit testnet authorization required');
    if(lab.status())throw Error('Existing reservation; reconcile instead');
    const balance=await client.readContract({address:TEST_ASSET,abi:parseAbi(['function balanceOf(address) view returns (uint256)']),functionName:'balanceOf',args:[payer.address]});
    if(balance<10000n)throw Error('Fund the dedicated payer with testnet USDC first');
    const {response}=await payNativeOnce(lab,payer);
    if(response.status!==200||!response.headers.has('payment-receipt'))throw Error('Native MPP response not confirmed; inspect reservation before retrying');
    console.log('MPP HTTP 200 / native receipt present');
  }
  const status=lab.status();
  if(status?.state!=='reported_success'||!status.tx)throw Error('No confirmed facilitator transaction; manual reconciliation required');
  const receipt=await client.waitForTransactionReceipt({hash:status.tx,confirmations:1,timeout:60000,retryCount:0});
  const events=parseEventLogs({abi:parseAbi(['event Transfer(address indexed from,address indexed to,uint256 value)']),logs:receipt.logs,eventName:'Transfer'});
  const matches=events.filter(e=>e.address.toLowerCase()===TEST_ASSET.toLowerCase()&&e.args.from.toLowerCase()===payer.address.toLowerCase()&&e.args.to.toLowerCase()===recipient.toLowerCase()&&e.args.value===10000n);
  if(receipt.status!=='success'||matches.length!==1)throw Error('On-chain transfer mismatch; do not retry');
  console.log('BASE SEPOLIA TESTNET transfer confirmed: 0.01 test USDC');
  console.log('Transaction: '+status.tx);
  console.log('https://sepolia.basescan.org/tx/'+status.tx);
} finally { db.close(); }
