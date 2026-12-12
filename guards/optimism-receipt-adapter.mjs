import {createPrivateKey, sign, createHash} from "node:crypto";
import {bindCommand} from "./reservation-ledger.mjs";

// Trusted operator-side receipt adapter; read-only RPC. Never accepts an RPC
// endpoint or sender from an untrusted agent. No transaction submission.
// USDC principal only; native gas (ETH) is outside the USDC budget model.
export const OPTIMISM_NETWORK="eip155:10";
export const OPTIMISM_USDC="0x0b2c639c533813f4aa9d7837caf62653d097ff85";
const transferTopic="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const address=x=>typeof x==="string"&&/^0x[0-9a-f]{40}$/.test(x);
const hash=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const token=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(x);
const qty=x=>typeof x==="string"&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(x);
const word=x=>typeof x==="string"&&/^0x[0-9a-f]{64}$/.test(x);
const topic=a=>"0x"+"0".repeat(24)+a.slice(2);
const status=(state,reason)=>({status:state,reason,execution_authorized:false});

// The trusted host must obtain txHash from its own execution record, not from
// the agent. This commits to the exact expected transaction and command.
export function expectedOptimismResult(command,txHash,sender){
  const c=bindCommand(command);
  if(c.network!==OPTIMISM_NETWORK||c.asset!==OPTIMISM_USDC||c.maxFeeUnits!=="0"||
    !address(c.beneficiary)||!address(sender)||!hash(txHash))throw Error("unsupported command");
  return "sha256:"+createHash("sha256").update(JSON.stringify([
    "aegi.op-usdc-result.v1",c.intentDigest,txHash,sender,c.beneficiary,c.amountUnits
  ])).digest("hex");
}
export function createOptimismRpc({endpoint="https://mainnet.optimism.io",fetcher=fetch}={}){
  const u=new URL(endpoint);
  if(u.protocol!=="https:"||u.username||u.password||u.hash)throw Error("trusted HTTPS RPC required");
  // endpoint and fetcher are pinned by the operator at startup.
  const allowed=new Set(["eth_chainId","eth_getTransactionReceipt","eth_getBlockByNumber"]);
  return async(method,params)=>{
    if(!allowed.has(method))throw Error("read-only RPC methods only");
    const r=await fetcher(u.href,{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}),signal:AbortSignal.timeout(10000)});
    if(!r.ok)throw Error("RPC unavailable");
    const body=await r.json();
    if(body?.jsonrpc!=="2.0"||body.id!==1||body.error||!Object.hasOwn(body,"result"))throw Error("invalid RPC response");
    return body.result;
  };
}
export class OptimismReceiptAdapter {
  #rpc;#key;#scope;#keyId;#audience;#sender;#clock;
  constructor({rpc,privateKey,scope,keyId,audience,sender,clock=Date.now}){
    if(typeof rpc!=="function"||!token(scope)||!token(keyId)||!token(audience)||!address(sender)||typeof clock!=="function")
      throw Error("invalid trusted configuration");
    this.#key=createPrivateKey(privateKey);
    if(this.#key.asymmetricKeyType!=="ed25519")throw Error("Ed25519 required");
    this.#rpc=rpc;this.#scope=scope;this.#keyId=keyId;this.#audience=audience;this.#sender=sender;this.#clock=clock;
  }
  async attest(command,txHash){
    try{
      const c=bindCommand(command);
      if(c.scope!==this.#scope)return status("FAIL","scope_mismatch");
      const resultDigest=expectedOptimismResult(command,txHash,this.#sender);
      if(BigInt(c.amountUnits)===0n)return status("FAIL","zero_amount");
      const [chain,receipt,finalized]=await Promise.all([
        this.#rpc("eth_chainId",[]),this.#rpc("eth_getTransactionReceipt",[txHash]),
        this.#rpc("eth_getBlockByNumber",["finalized",false])
      ]);
      if(chain!=="0xa")return status("INCOMPLETE","unexpected_rpc_chain");
      if(!receipt||receipt.transactionHash!==txHash||!hash(receipt.blockHash)||!qty(receipt.blockNumber)||
        !finalized||!qty(finalized.number)||!hash(finalized.hash)||BigInt(receipt.blockNumber)>BigInt(finalized.number))
        return status("INCOMPLETE","not_final_or_unavailable");
      const block=await this.#rpc("eth_getBlockByNumber",[receipt.blockNumber,false]);
      if(!block||block.hash!==receipt.blockHash||block.number!==receipt.blockNumber)
        return status("INCOMPLETE","canonical_block_mismatch");
      if(receipt.status==="0x0")return status("FAIL","transaction_reverted");
      if(receipt.status!=="0x1"||!Array.isArray(receipt.logs))return status("INCOMPLETE","invalid_receipt");
      const outgoing=receipt.logs.filter(l=>l&&l.address===OPTIMISM_USDC&&Array.isArray(l.topics)&&
        l.topics[0]===transferTopic&&l.topics[1]===topic(this.#sender));
      // Require exactly one outgoing USDC event from this sender to avoid
      // ambiguous aggregation or hidden extra principal. Reject malformed logs.
      if(outgoing.length!==1)return status("FAIL","ambiguous_or_missing_usdc_transfer");
      const l=outgoing[0];
      if(l.removed!==false||l.transactionHash!==txHash||l.blockHash!==receipt.blockHash||
        !qty(l.logIndex)||l.topics.length!==3||l.topics[2]!==topic(c.beneficiary)||!word(l.data)||
        BigInt(l.data)!==BigInt(c.amountUnits))return status("FAIL","transfer_mismatch");
      const now=this.#clock();
      if(!Number.isSafeInteger(now)||now<0||now>Number.MAX_SAFE_INTEGER-30000)
        return status("INCOMPLETE","trusted_clock_unavailable");
      const a={version:1,audience:this.#audience,purpose:"receipt",scope:c.scope,operationId:c.operationId,
        intentDigest:c.intentDigest,issuedAtMs:now,expiresAtMs:now+30000,network:c.network,asset:c.asset,
        beneficiary:c.beneficiary,receiptId:"op-usdc:"+txHash+":"+l.logIndex,
        paidUnits:c.amountUnits,actualUnits:c.amountUnits,resultDigest,status:"confirmed",final:true};
      const payload=Buffer.from(JSON.stringify(a)).toString("base64url");
      const signature=sign(null,Buffer.from("AEGI-ASSERTION-V1."+this.#keyId+"."+payload),this.#key).toString("base64url");
      return {...status("PASS","finalized_usdc_transfer_attested"),envelope:{keyId:this.#keyId,payload,signature}};
    }catch{return status("INCOMPLETE","trusted_rpc_or_command_unavailable")}
  }
}
