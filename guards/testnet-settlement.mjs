import assert from "node:assert/strict";
import {createPrivateKey,createHash,sign,randomBytes} from "node:crypto";
import {writeFileSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {GUARD_URL} from "./hosted-guard.mjs";
import {privateKeyToAccount} from "viem/accounts";
import {createPublicClient,http,parseAbi} from "viem";
import {baseSepolia} from "viem/chains";

// ONLY Base Sepolia, never Mainnet. One explicit payment authorization.
// No automatic signing retries. The payer supplies a test-only signer locally.
const url="https://feat-three-guard-preflight-pilot-aegi-integrations.malglaivecyril.workers.dev/guard-check";
const network="eip155:84532",asset="0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const recipient="0x79484317f84e0cfe4fa1ae403078459c38a82a8b",amount="1000";
const scope="public-testnet-fixture";
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/i.test(x);
function checkTerms(t){
 assert.equal(t.x402Version,2);assert.equal(t.resource.url,url);
 assert.equal(t.accepts.length,1);const a=t.accepts[0];
 assert.equal(a.scheme,"exact");assert.equal(a.network,network);
 assert.equal(a.asset.toLowerCase(),asset);assert.equal(a.payTo.toLowerCase(),recipient);
 assert.equal(a.amount,amount);assert.equal(a.extra.name,"USDC");assert.equal(a.extra.version,"2");
 assert.ok(Number.isInteger(a.maxTimeoutSeconds)&&a.maxTimeoutSeconds>0&&a.maxTimeoutSeconds<=60);
 return a;
}
function body(){
 const command={scope,operationId:"test-"+randomBytes(12).toString("hex"),network:"eip155:10",asset:"USDC",beneficiary:"test-merchant",amountUnits:"60",maxFeeUnits:"10",action:"pay.invoice",target:"test-invoice"};
 const intentDigest="sha256:"+createHash("sha256").update(JSON.stringify(["aegi.command.v1",...Object.values(command)])).digest("hex");
 const b={scope,operationId:command.operationId,intentDigest},now=Date.now();
 function envelope(purpose,data){
  const seed=createHash("sha256").update("AEGI PUBLIC TESTNET FIXTURE v1 "+purpose).digest();
  const key=createPrivateKey({key:Buffer.concat([Buffer.from("302e020100300506032b657004220420","hex"),seed]),format:"der",type:"pkcs8"});
  const keyId="preview-fixture-"+purpose;
  const payload=Buffer.from(JSON.stringify({version:1,audience:GUARD_URL,purpose,scope,issuedAtMs:now-1000,expiresAtMs:now+59000,data})).toString("base64url");
  return {keyId,payload,signature:sign(null,Buffer.from("AEGI-HOSTED-GUARD-V1."+keyId+"."+payload),key).toString("base64url")};
 }
 return {guard:"payment",intent:command,policy:envelope("mandate",{...b,network:command.network,asset:command.asset,beneficiary:command.beneficiary,maxTotalUnits:"70",action:command.action,target:command.target}),state:envelope("budget",{...b,network:command.network,asset:command.asset,remainingUnits:"100",operationStatus:"new"})};
}
const post=(raw,headers={})=>fetch(url,{method:"POST",redirect:"error",headers:{"Content-Type":"application/json",...headers},body:raw,signal:AbortSignal.timeout(90000)});
const rpc=createPublicClient({chain:baseSepolia,transport:http("https://base-sepolia-rpc.publicnode.com",{retryCount:0,timeout:10000})});
const [mode,file]=process.argv.slice(2);
if(!["--inspect","--pay-once","--recover"].includes(mode)||mode!=="--inspect"&&!file)throw Error("Usage: node guards/testnet-settlement.mjs --inspect | --pay-once NEW_PRIVATE_FILE | --recover PRIVATE_FILE");
async function report(r,attempt){
 if(r.status!==200){console.log("No completed result. HTTP "+r.status+". Reconcile this attempt; do not sign another payment.");process.exitCode=2;return}
 const verdict=await r.json(),receipt=JSON.parse(Buffer.from(r.headers.get("PAYMENT-RESPONSE")??"","base64").toString("utf8"));
 assert.equal(receipt.success,true);assert.equal(receipt.network,network);assert.ok(hash(receipt.transaction));assert.ok(["PASS","FAIL"].includes(verdict.status));assert.equal(verdict.execution_authorized,false);
 const tx=receipt.transaction;
 console.log(JSON.stringify({testnet:true,status:verdict.status,transaction:tx,recovered:verdict.recovered===true,verification_id:verdict.verification_id}));
 if(attempt.transaction)assert.equal(tx.toLowerCase(),attempt.transaction.toLowerCase());
 try{
  assert.equal(await rpc.getChainId(),84532);
  const rec=await rpc.getTransactionReceipt({hash:tx});
  assert.equal(rec.status,"success");
  const logs=rec.logs.filter(l=>l.address.toLowerCase()===asset&&l.topics[0]==="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"&&l.topics.length===3&&l.topics[1].slice(-40).toLowerCase()===attempt.payer.slice(2).toLowerCase()&&l.topics[2].slice(-40).toLowerCase()===recipient.slice(2)&&BigInt(l.data)===1000n);
  assert.equal(logs.length,1);
  const used=rec.logs.filter(l=>l.address.toLowerCase()===asset&&l.topics[0]==="0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5"&&l.topics.length===3&&l.topics[1].slice(-40).toLowerCase()===attempt.payer.slice(2).toLowerCase()&&l.topics[2].toLowerCase()===attempt.nonce.toLowerCase());
  assert.equal(used.length,1);
  const finalized=await rpc.getBlock({blockTag:"finalized"});
  assert.ok(finalized.number>=rec.blockNumber);
  assert.equal((await rpc.getBlock({blockNumber:rec.blockNumber})).hash,rec.blockHash);
  console.log("Testnet transfer confirmed in finalized canonical block.");
 }catch{console.log("Receipt reported by facilitator; independent finality not yet established. Reconcile before another payment.");process.exitCode=3}
}
if(mode==="--recover"){
 const a=JSON.parse(readFileSync(resolve(file),"utf8"));
 if(a.url!==url||!/^([0-9a-f]{64})$/.test(a.recoveryKey)||typeof a.raw!=="string"||!hash(a.nonce)||!/^0x[0-9a-f]{40}$/i.test(a.payer))throw Error("Invalid recovery record");
 // Recovery has no payment signature and cannot initiate new settlement.
 await report(await post(a.raw,{"Idempotency-Key":a.recoveryKey}),a);
}else{
 const initial=JSON.stringify(body()),challenge=await post(initial);
 assert.equal(challenge.status,402);const terms=JSON.parse(Buffer.from(challenge.headers.get("PAYMENT-REQUIRED")??"","base64").toString("utf8"));
 const accepted=checkTerms(terms);
 console.log("Verified quote: 0.001 test USDC, Base Sepolia only, pinned recipient.");
 if(mode==="--pay-once"){
  const key=process.env.AEGI_TESTNET_PRIVATE_KEY;
  if(!hash(key)||process.env.AEGI_CONFIRM_TESTNET_PAYMENT!=="YES")throw Error("Use a dedicated test-only wallet locally and explicitly confirm. Never share a key in chat.");
  const account=privateKeyToAccount(key);
  assert.equal(await rpc.getChainId(),84532);
  const balance=await rpc.readContract({address:asset,abi:parseAbi(["function balanceOf(address) view returns (uint256)"]),functionName:"balanceOf",args:[account.address]});
  assert.ok(balance>=1000n,"Test wallet is not funded");
  const raw=JSON.stringify(body()),now=Math.floor(Date.now()/1000);
  const authorization={from:account.address,to:accepted.payTo,value:amount,validAfter:String(now-5),validBefore:String(now+Math.min(accepted.maxTimeoutSeconds,60)),nonce:"0x"+randomBytes(32).toString("hex")};
  const signature=await account.signTypedData({domain:{name:"USDC",version:"2",chainId:84532,verifyingContract:asset},types:{TransferWithAuthorization:[{name:"from",type:"address"},{name:"to",type:"address"},{name:"value",type:"uint256"},{name:"validAfter",type:"uint256"},{name:"validBefore",type:"uint256"},{name:"nonce",type:"bytes32"}]},primaryType:"TransferWithAuthorization",message:{...authorization,value:1000n,validAfter:BigInt(authorization.validAfter),validBefore:BigInt(authorization.validBefore)}});
  const proof={x402Version:2,resource:terms.resource,accepted,payload:{authorization,signature}};
  const recoveryKey=randomBytes(32).toString("hex");
  // Exclusive file creation before transmission: no overwrite or blind retry.
  const attempt={url,raw,recoveryKey,nonce:authorization.nonce,payer:account.address};
  writeFileSync(resolve(file),JSON.stringify(attempt),{flag:"wx",mode:0o600});
  try{await report(await post(raw,{"Idempotency-Key":recoveryKey,"PAYMENT-SIGNATURE":Buffer.from(JSON.stringify(proof)).toString("base64")}),attempt)}
  catch{console.log("Outcome uncertain. Retain recovery file and use --recover only; do not create a new authorization.");process.exitCode=2}
 }
}
