// Run locally with a dedicated funded Base Sepolia test wallet only.
// No live funds, no wallet secrets sent anywhere; no auto-retry of settlement.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {homedir} from "node:os";
import {generatePrivateKey,privateKeyToAccount} from "viem/accounts";
import {createPublicClient,http,parseAbi,bytesToHex} from "viem";
import {baseSepolia,optimism} from "viem/chains";
import {randomBytes} from "node:crypto";
const walletFile=resolve(homedir(),".aegi-cdp-testnet-key");
const mode=process.argv[2];
if(mode==="init"){
 try{writeFileSync(walletFile,generatePrivateKey(),{mode:0o600,flag:"wx"})}catch(e){if(e.code!=="EEXIST")throw e}
 const wallet=privateKeyToAccount(readFileSync(walletFile,"utf8").trim());
 console.log("Base Sepolia test wallet (public address only):",wallet.address);
 console.log("Fund with testnet USDC only at https://faucet.circle.com/ or https://portal.cdp.coinbase.com/products/faucet");
 process.exit(0);
}
if(mode==="reconcile"){
 const kind=process.argv[3]??"transfer";assert.ok(["json","transfer"].includes(kind));
 const file=resolve(homedir(),".aegi-cdp-testnet-recovery-"+kind+".json");
 const r=JSON.parse(readFileSync(file,"utf8"));
 const p=JSON.parse(Buffer.from(r.headers["PAYMENT-SIGNATURE"],"base64"));
 const a=p.payload.authorization;
 assert.equal(p.accepted.network,"eip155:84532");
 assert.equal(p.accepted.asset.toLowerCase(),"0x036cbd53842c5426634e7929541ec2318f3dcf7e");
 const c=createPublicClient({chain:baseSepolia,transport:http("https://base-sepolia-rpc.publicnode.com")});
 assert.equal(await c.getChainId(),84532);
 const b=await c.getBlock({blockTag:"finalized"});
 const expired=b.timestamp>BigInt(a.validBefore);
 const used=await c.readContract({address:p.accepted.asset,abi:parseAbi(["function authorizationState(address,bytes32) view returns (bool)"]),functionName:"authorizationState",args:[a.from,a.nonce],blockNumber:b.number});
 console.log(JSON.stringify({expired,used,network:"eip155:84532",real_payment:false}));
 process.exit(expired&&!used?0:1);
}
assert.equal(mode,"run","Use init, reconcile [json|transfer], then run <exact-preview-origin> [json|transfer]");
const origin=new URL(process.argv[3]??"");
assert.match(origin.origin,/^https:\/\/[a-f0-9]{8}-aegi-integrations\.malglaivecyril\.workers\.dev$/);
assert.equal(origin.pathname,"/");assert.equal(origin.search,"");assert.equal(origin.hash,"");assert.equal(origin.username,"");assert.equal(origin.password,"");
const kind=process.argv[4]??"json";assert.ok(["json","transfer"].includes(kind));
const path=kind==="json"?"/validate-json":"/verify-transfer";
const asset="0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const recipient="0x79484317f84e0cfe4fa1ae403078459c38a82a8b";
const network="eip155:84532";
const wallet=privateKeyToAccount(readFileSync(walletFile,"utf8").trim());
const base=createPublicClient({chain:baseSepolia,transport:http("https://base-sepolia-rpc.publicnode.com")});
assert.equal(await base.getChainId(),84532);
const balance=await base.readContract({address:asset,abi:parseAbi(["function balanceOf(address) view returns (uint256)"]),functionName:"balanceOf",args:[wallet.address]});
assert.ok(balance>=1000n,"Fund the dedicated wallet with free testnet USDC first");
let input={records:[{id:"cdp-testnet-fixture"}],requiredFields:["id"]};
if(kind==="transfer"){
 const op=createPublicClient({chain:optimism,transport:http("https://mainnet.optimism.io")});
 const end=(await op.getBlock({blockTag:"finalized"})).number;
 const logs=await op.getLogs({address:"0x0b2c639c533813f4aa9d7837caf62653d097ff85",event:parseAbi(["event Transfer(address indexed from,address indexed to,uint256 value)"])[0],fromBlock:end-200n,toBlock:end});
 const log=logs.findLast(l=>l.args.value>0n&&l.transactionHash&&l.args.to);
 assert.ok(log,"No finalized transfer fixture; no payment signed");
 const receipt=await op.getTransactionReceipt({hash:log.transactionHash});
 const matching=receipt.logs.filter(l=>l.address.toLowerCase()==="0x0b2c639c533813f4aa9d7837caf62653d097ff85"&&l.topics[0]===log.topics[0]&&l.topics[2]===log.topics[2]&&l.data===log.data);
 assert.equal(matching.length,1,"Ambiguous fixture; no payment signed");
 input={transaction:log.transactionHash,recipient:log.args.to,amount:log.args.value.toString()};
}
const call=(headers={})=>fetch(origin.origin+path,{method:"POST",headers:{"Content-Type":"application/json","User-Agent":"AEGI-controlled-cdp-testnet/1.0",...headers},body:JSON.stringify(input),redirect:"error",signal:AbortSignal.timeout(90000)});
const pre=await call();assert.equal(pre.status,402);assert.equal(pre.headers.get("PAYMENT-RESPONSE"),null);
const terms=JSON.parse(Buffer.from(pre.headers.get("PAYMENT-REQUIRED"),"base64").toString("utf8"));
assert.equal(terms.resource.url,origin.origin+path);assert.equal(terms.x402Version,2);
assert.equal(terms.accepts.length,1);
const a=terms.accepts[0];
assert.equal(a.network,network);assert.equal(a.asset.toLowerCase(),asset);assert.equal(a.amount,"1000");assert.equal(a.scheme,"exact");assert.equal(a.payTo.toLowerCase(),recipient);
assert.equal(a.extra.name,"USDC");assert.equal(a.extra.version,"2");
const now=BigInt(Math.floor(Date.now()/1000));
const auth={from:wallet.address,to:a.payTo,value:1000n,validAfter:now-5n,validBefore:now+60n,nonce:bytesToHex(randomBytes(32))};
const signature=await wallet.signTypedData({domain:{name:a.extra.name,version:a.extra.version,chainId:84532,verifyingContract:asset},types:{TransferWithAuthorization:[{name:"from",type:"address"},{name:"to",type:"address"},{name:"value",type:"uint256"},{name:"validAfter",type:"uint256"},{name:"validBefore",type:"uint256"},{name:"nonce",type:"bytes32"}]},primaryType:"TransferWithAuthorization",message:auth});
const authorization=Object.fromEntries(Object.entries(auth).map(([k,v])=>[k,typeof v==="bigint"?v.toString():v]));
const proof={x402Version:2,resource:terms.resource,accepted:a,payload:{signature,authorization}};
const key=randomBytes(32).toString("hex");
const headers={"PAYMENT-SIGNATURE":Buffer.from(JSON.stringify(proof)).toString("base64"),"Idempotency-Key":key};
// Save the exact recovery request locally before sending. Never log the proof or key.
const recoveryFile=resolve(homedir(),".aegi-cdp-testnet-recovery-"+kind+".json");
writeFileSync(recoveryFile,JSON.stringify({url:origin.origin+path,input,headers}),{mode:0o600,flag:"wx"});
console.log("Sending one signed testnet request; if uncertain, reconcile the saved request. Never make a new payment.");
const paid=await call(headers);
if(paid.status!==200){
 let diagnostic;try{const d=await paid.json();const allowed=["facilitator_verify_unavailable","optimism_rpc_transport","optimism_rpc_rate_limited","optimism_rpc_http","optimism_rpc_invalid_response","optimism_rpc_invalid_evidence","optimism_chain_mismatch","transfer evidence unavailable","payment_chain_block_unavailable"];if(allowed.includes(d.reason))diagnostic=d.reason;}catch{}
 console.log(JSON.stringify({status:"test_not_completed",http_status:paid.status,diagnostic:diagnostic??"unclassified",retry_with_new_payment:false}));
 process.exit(1);
}
const raw=paid.headers.get("PAYMENT-RESPONSE");assert.ok(raw);
const receipt=JSON.parse(Buffer.from(raw,"base64").toString("utf8"));
assert.equal(receipt.success,true);assert.equal(receipt.network,network);assert.match(receipt.transaction,/^0x[0-9a-f]{64}$/i);
const result=await paid.json();assert.equal(result.status,kind==="json"?"PASS":"confirmed");
const replay=await call(headers);assert.equal(replay.status,200);assert.equal(replay.headers.get("PAYMENT-RESPONSE"),raw);assert.equal((await replay.json()).recovered,true);
const onchain=await base.waitForTransactionReceipt({hash:receipt.transaction,timeout:60000});
assert.equal(onchain.status,"success");
console.log(JSON.stringify({status:"testnet_settlement_and_replay_passed",service:path,network,amount_test_usdc:"0.001",transaction:receipt.transaction,real_payment:false}));
