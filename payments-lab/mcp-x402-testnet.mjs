// One explicitly authorized 0.001 test-USDC payment through native MCP.
// No mainnet keys, real funds, automatic payment retries, or remote merchant.
import {privateKeyToAccount} from "viem/accounts";
import {createPublicClient,http,parseAbi,parseEventLogs} from "viem";
import {baseSepolia} from "viem/chains";
import {randomBytes} from "node:crypto";
import {existsSync,writeFileSync} from "node:fs";
import {join} from "node:path";
const url="http://127.0.0.1:8789/mcp";
const asset="0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const recipient=process.env.AEGI_MPP_TEST_RECIPIENT;
const key=process.env.AEGI_MPP_TEST_PAYER_KEY;
const same=(a,b)=>typeof a==="string"&&typeof b==="string"&&a.toLowerCase()===b.toLowerCase();
if(process.env.AEGI_MCP_TESTNET_PAY!=="YES"||!/^0x[0-9a-f]{64}$/i.test(key??"")||!/^0x[0-9a-f]{40}$/i.test(recipient??"")||!process.env.LOCALAPPDATA)throw Error("Dedicated testnet configuration and explicit approval required");
const account=privateKeyToAccount(key);
if(same(account.address,recipient))throw Error("Separate payer and merchant required");
const marker=join(process.env.LOCALAPPDATA,"AEGI","secrets","mcp-x402-testnet-reservation.json");
if(existsSync(marker))throw Error("Previous reservation exists; reconcile before retrying");
const chain=createPublicClient({chain:baseSepolia,transport:http("https://base-sepolia-rpc.publicnode.com",{retryCount:0,timeout:10000})});
if(await chain.getChainId()!==84532)throw Error("Unexpected RPC chain");
const balance=await chain.readContract({address:asset,abi:parseAbi(["function balanceOf(address) view returns (uint256)"]),functionName:"balanceOf",args:[account.address]});
if(balance<1000n)throw Error("Insufficient testnet USDC");
let id=0;
async function call(method,params){
 const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json","User-Agent":"AEGI-controlled-mcp-testnet/1.0"},body:JSON.stringify({jsonrpc:"2.0",id:++id,method,params}),redirect:"error",signal:AbortSignal.timeout(90000)});
 if(response.status!==200)throw Error("Unexpected MCP transport status "+response.status);
 const payload=await response.json();
 if(payload.error||!payload.result||payload.id!==id)throw Error("MCP protocol error");
 return payload.result;
}
const init=await call("initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"aegi-controlled-mcp-testnet",version:"1.0"}});
if(init.protocolVersion!=="2025-11-25")throw Error("Unexpected protocol");
const tool="validate_json_paid";
const list=await call("tools/list",{});
if(!list.tools?.some(t=>t.name===tool))throw Error("Paid tool unavailable");
const args={records:[{id:"controlled-mcp-testnet"}],requiredFields:["id"]};
const challenge=await call("tools/call",{name:tool,arguments:args});
const terms=challenge.structuredContent;
const r=terms?.accepts?.[0];
if(challenge.isError!==true||terms.x402Version!==2||terms.resource?.url!=="mcp://tool/"+tool||terms.accepts.length!==1||
 r.scheme!=="exact"||r.network!=="eip155:84532"||r.amount!=="1000"||!same(r.asset,asset)||!same(r.payTo,recipient)||r.extra?.name!=="USDC"||r.extra?.version!=="2"||r.maxTimeoutSeconds!==60)throw Error("Challenge differs from explicit testnet budget");
const now=Math.floor(Date.now()/1000);
const authorization={from:account.address,to:recipient,value:"1000",validAfter:String(now-60),validBefore:String(now+60),nonce:"0x"+randomBytes(32).toString("hex")};
const signature=await account.signTypedData({domain:{name:"USDC",version:"2",chainId:84532,verifyingContract:asset},primaryType:"TransferWithAuthorization",types:{TransferWithAuthorization:[{name:"from",type:"address"},{name:"to",type:"address"},{name:"value",type:"uint256"},{name:"validAfter",type:"uint256"},{name:"validBefore",type:"uint256"},{name:"nonce",type:"bytes32"}]},message:{...authorization,value:1000n,validAfter:BigInt(authorization.validAfter),validBefore:BigInt(authorization.validBefore)}});
const proof={x402Version:2,resource:terms.resource,accepted:r,payload:{authorization,signature}};
writeFileSync(marker,JSON.stringify({state:"reserved",created:new Date().toISOString(),nonce:authorization.nonce}),{flag:"wx"});
// Exactly one signed call. Never create a new authorization after an uncertain result.
const result=await call("tools/call",{name:tool,arguments:args,_meta:{"x402/payment":proof}});
const receipt=result._meta?.["x402/payment-response"];
if(result.isError||result.structuredContent?.status!=="PASS"||receipt?.success!==true||receipt.network!=="eip155:84532"||!same(receipt.payer,account.address)||!/^0x[0-9a-f]{64}$/i.test(receipt.transaction??""))throw Error("Payment not confirmed; reconcile reservation; do not retry");
writeFileSync(marker,JSON.stringify({state:"receipt_received",transaction:receipt.transaction,verification_id:result.structuredContent.verification_id}));
const tx=await chain.waitForTransactionReceipt({hash:receipt.transaction,confirmations:1,timeout:60000,retryCount:0});
const matches=parseEventLogs({abi:parseAbi(["event Transfer(address indexed from,address indexed to,uint256 value)"]),logs:tx.logs,eventName:"Transfer"}).filter(e=>same(e.address,asset)&&same(e.args.from,account.address)&&same(e.args.to,recipient)&&e.args.value===1000n);
if(tx.status!=="success"||matches.length!==1)throw Error("Blockchain transfer mismatch; reconcile reservation");
writeFileSync(marker,JSON.stringify({state:"confirmed",transaction:receipt.transaction}));
console.log("MCP native x402 PASS / receipt / TESTNET 0.001 USDC confirmed");
console.log("https://sepolia.basescan.org/tx/"+receipt.transaction);
