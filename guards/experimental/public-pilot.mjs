// Public paid-pilot contract: comparisons only, never authenticated business authority.
// Disabled unless explicitly enabled by an operator after integration qualification.
import { object, digest, uint, address, hash, hex, quantity, sameHex, addressTopic, verdict } from "./common.mjs";
import { INVOICE_PATH,invoiceProperties,invoiceExample,invoiceOutput,invoiceDescription } from "../invoice/invoice-offer.mjs";
import {validInvoiceInput,evaluateInvoiceIntegrity} from "../invoice/invoice-integrity.mjs";
export {INVOICE_PATH,evaluateInvoiceIntegrity};
export {canonicalInvoiceInput,hasDuplicateJsonKeys,invoiceInputLimit} from "../invoice/invoice-offer.mjs";
import { validateIBANRequest } from "../iban/iban-integrity.mjs";
import { CHAIN, USDC, TRANSFER, AUTH_USED } from "./settlement-evidence.mjs";

export const TRANSPORT_PATH="/transport-guard";
export const SETTLEMENT_PATH="/settlement-evidence";
export const IBAN_PATH="/validate-iban";
export const pilotPaths=[TRANSPORT_PATH,SETTLEMENT_PATH,IBAN_PATH,INVOICE_PATH];
const origin="https://aegi-integrations.malglaivecyril.workers.dev";
const uint64=(1n<<64n)-1n;
const exact=(x,fields)=>object(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const seq={type:"string",pattern:"^(0|[1-9][0-9]{0,19})$"};
const dg={type:"string",pattern:"^sha256:[a-f0-9]{64}$"};
const revision={type:"string",minLength:1,maxLength:256};
const tx={type:"string",pattern:"^0x[0-9a-fA-F]{64}$"};
const addr={type:"string",pattern:"^0x[0-9a-fA-F]{40}$"};
const h=c=>"0x"+c.repeat(64), a=c=>"0x"+c.repeat(40), d=c=>"sha256:"+c.repeat(64);
const make=(path,title,description,req,properties,example,output)=>({
  path,title,url:origin+path,method:"POST",protocol:"x402",network:CHAIN,price_usdc:"0.01",
  description,input_schema:{type:"object",additionalProperties:false,required:req,properties},
  input_example:example,output_example:output,payment_authorized:false,execution_authorized:false,
  experimental:true,
  next_step:"Examples are synthetic; use your actual verification criteria. Obtain explicit payment authorization only after a valid unsigned purchase challenge. On uncertain settlement, recover the original request; do not sign a second payment."
});
const transportFields=["incomingVersion","currentVersion","incomingDigest","currentDigest","expectedRevision","currentRevision"];
const settlementFields=["transaction","payer","recipient","amount","nonce"];
export const pilotOffers=[
  make(TRANSPORT_PATH,"AEGI Transport Guard",
    "Advisory comparison of caller-supplied versions of the same complete snapshot scope. Detect stale versions, same-version conflicts and changed target revision. Caller must authenticate all data and enforce atomic conditional write at target. Does not read or lock the CRM or authorize execution. 0.01 USDC on Base per completed check.",
    transportFields,{incomingVersion:seq,currentVersion:seq,incomingDigest:dg,currentDigest:dg,expectedRevision:revision,currentRevision:revision},
    {incomingVersion:"11",currentVersion:"12",incomingDigest:d("1"),currentDigest:d("2"),expectedRevision:"r12",currentRevision:"r12"},
    {status:"FAIL",reason:"stale_snapshot",input_authority:"caller_supplied",execution_authorized:false}),
  make(SETTLEMENT_PATH,"AEGI Settlement Evidence",
    "Read-only Base Mainnet native USDC exact-match receipt check: finalized canonical transaction, adjacent AuthorizationUsed and matching Transfer, expected payer, recipient, nonce and amount. Confirms observed event pair only, not request attribution, delivery, refund entitlement or independent purchase. 0.01 USDC on Base for a conclusive check; missing/unfinalized evidence is not charged.",
    settlementFields,{transaction:tx,payer:addr,recipient:addr,amount:{type:"string",pattern:"^[1-9][0-9]{0,77}$"},nonce:tx},
    {transaction:h("1"),payer:a("2"),recipient:a("3"),amount:"10000",nonce:h("4")},
    {status:"MATCH",reason:"matching_finalized_event_pair",proof_scope:"receipt_event_pair_only",execution_authorized:false}),
  make(IBAN_PATH,"AEGI IBAN Integrity",
    "Private deterministic IBAN/RIB structure verification: country format, length, BBAN character classes and ISO 13616 MOD-97 checksum. No account existence, ownership, beneficiary-name or payment authorization. Only submit an IBAN in the HTTPS JSON body, never in URLs or payment metadata. No raw IBAN is retained, echoed or sent to the payment facilitator. Conclusive checks cost 0.01 USDC on Base; unsupported countries or malformed requests are not charged.",
    ["iban"],{iban:{type:"string",minLength:1,maxLength:64,pattern:"^[A-Za-z0-9 ]+$"}},
    {iban:"FR0000000000000000000000000"},
    {status:"INVALID_STRUCTURE",reason:"noncanonical_check_digits",valid_structure:false,scope:"iban_structure_only",account_existence:"not_checked",account_ownership:"not_checked",execution_authorized:false}),
  make(INVOICE_PATH,"AEGI Invoice Integrity",invoiceDescription,Object.keys(invoiceProperties),invoiceProperties,invoiceExample,invoiceOutput)
];
export const pilotOffer=path=>pilotOffers.find(o=>o.path===path);
export const pilotEnabled=(env,path)=>pilotPaths.includes(path)&&env?.[path===TRANSPORT_PATH?"AEGI_ENABLE_TRANSPORT_GUARD_PILOT":path===SETTLEMENT_PATH?"AEGI_ENABLE_SETTLEMENT_EVIDENCE_PILOT":path===INVOICE_PATH?"AEGI_ENABLE_INVOICE_INTEGRITY_PILOT":"AEGI_ENABLE_IBAN_INTEGRITY_PILOT"]==="1"&&
  env?.AEGI_ENABLE_MAINNET_SETTLEMENT==="1"&&address(env.AEGI_PROD_RECIPIENT);
const rev=x=>typeof x==="string"&&x.length>0&&x.length<=256&&/^[\x21-\x7e]+$/.test(x)&&!x.startsWith("W/");
export function pilotInput(path,b){
  if(path===TRANSPORT_PATH)return exact(b,transportFields)&&uint(b.incomingVersion,uint64)&&uint(b.currentVersion,uint64)&&
    digest(b.incomingDigest)&&digest(b.currentDigest)&&rev(b.expectedRevision)&&rev(b.currentRevision);
  if(path===SETTLEMENT_PATH)return exact(b,settlementFields)&&hash(b.transaction)&&address(b.payer)&&address(b.recipient)&&
    uint(b.amount)&&BigInt(b.amount)>0n&&hash(b.nonce);
  if(path===INVOICE_PATH)return validInvoiceInput(b);
  if(path===IBAN_PATH)return exact(b,["iban"])&&typeof b.iban==="string"&&b.iban.length>=1&&b.iban.length<=64&&/^[A-Za-z0-9 ]+$/.test(b.iban)&&b.iban.trim().length>0;
  return false;
}
export function compareSubmittedVersions(b){
  const v=(status,reason)=>verdict("transport",status,reason,{input_authority:"caller_supplied",
    proof_scope:"version_comparison_same_snapshot_scope",atomic_write_required:true});
  if(!pilotInput(TRANSPORT_PATH,b))return null;
  const n=BigInt(b.incomingVersion),c=BigInt(b.currentVersion);
  if(n<c)return v("FAIL","stale_snapshot");
  if(n===c)return b.incomingDigest===b.currentDigest?v("NOOP","identical_version_and_content"):v("FAIL","same_version_content_conflict");
  if(b.expectedRevision!==b.currentRevision)return v("RECHECK","target_revision_changed");
  return v("PASS","atomic_target_commit_required");
}

// Only fixed, read-only RPC methods and fixed HTTPS provider URLs.
const nodes=["https://base-rpc.publicnode.com","https://mainnet.base.org"];
const methods=new Set(["eth_chainId","eth_getTransactionReceipt","eth_getBlockByNumber"]);
async function rpcRead(fetcher,node,method,params,signal){
  if(!nodes.includes(node)||!methods.has(method))throw Error("unsupported_rpc");
  const r=await fetcher(node,{method:"POST",headers:{"Content-Type":"application/json"},redirect:"manual",signal,
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
  if(!r.ok||r.status>=300&&r.status<400||!r.body)throw Error("rpc_unavailable");
  const reader=r.body.getReader(), chunks=[];let total=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
      if(total>1_048_576){await reader.cancel();throw Error("oversized_rpc_response");}chunks.push(value);}
  }finally{reader.releaseLock();}
  const joined=new Uint8Array(total);let offset=0;
  for(const x of chunks){joined.set(x,offset);offset+=x.length;}
  const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(joined));
  if(!object(data)||data.jsonrpc!=="2.0"||data.id!==1||data.error||!Object.hasOwn(data,"result"))throw Error("invalid_rpc_response");
  return data.result;
}
// Trusted evidence comes from RPC above, criteria from caller. This function
// intentionally does NOT assert historical contract semantics/request linkage.
export function compareFinalizedPair(b,r,finalized,canonical){
  if(!pilotInput(SETTLEMENT_PATH,b)||!object(r)||!object(finalized)||!object(canonical)||
     !hash(r.transactionHash)||!sameHex(r.transactionHash,b.transaction)||!quantity(r.blockNumber)||
     !hash(r.blockHash)||!quantity(finalized.number)||!quantity(canonical.number)||
     BigInt(r.blockNumber)>BigInt(finalized.number)||BigInt(r.blockNumber)!==BigInt(canonical.number)||
     !sameHex(canonical.hash,r.blockHash)||!["0x0","0x1"].includes(r.status))return null;
  const v=(status,reason,fields={})=>verdict("settlement_evidence",status,reason,{
    proof_scope:"receipt_event_pair_only",network:CHAIN,asset:USDC,transaction:r.transactionHash.toLowerCase(),
    block_number:BigInt(r.blockNumber).toString(),request_linked:false,delivery_attested:false,...fields});
  if(r.status==="0x0")return v("MISMATCH","transaction_reverted");
  if(!Array.isArray(r.logs)||r.logs.length>2048)return null;
  const indexed=new Map(), authorizations=[];
  for(const l of r.logs){
    if(!object(l)||!quantity(l.logIndex)||!address(l.address)||!sameHex(l.blockHash,r.blockHash)||
       !sameHex(l.transactionHash,r.transactionHash)||l.removed===true||
       !Array.isArray(l.topics)||l.topics.length>4||!l.topics.every(t=>hash(t)))return null;
    const i=BigInt(l.logIndex);if(indexed.has(i))return null;indexed.set(i,l);
    if(sameHex(l.address,USDC)&&l.topics.length===3&&sameHex(l.topics[0],AUTH_USED)&&
       sameHex(l.topics[1],addressTopic(b.payer))&&sameHex(l.topics[2],b.nonce)){
      if(l.data!=="0x")return null;authorizations.push(i);
    }
  }
  if(authorizations.length>1)return null;
  if(!authorizations.length)return v("MISMATCH","authorization_event_not_found");
  const t=indexed.get(authorizations[0]+1n);
  if(!t||!sameHex(t.address,USDC)||t.topics.length!==3||!sameHex(t.topics[0],TRANSFER)||
      !sameHex(t.topics[1],addressTopic(b.payer))||!sameHex(t.topics[2],addressTopic(b.recipient)))
    return v("MISMATCH","adjacent_matching_transfer_not_found");
  if(!hex(t.data,32))return null;
  if(BigInt(t.data)!==BigInt(b.amount))return v("MISMATCH","amount_mismatch");
  return v("MATCH","matching_finalized_event_pair",{transfer_log_index:BigInt(t.logIndex).toString(),amount_units:b.amount});
}
export async function evaluatePilot(path,b,fetcher=(...args)=>fetch(...args)){
  if(!pilotInput(path,b))return null;
  if(path===TRANSPORT_PATH)return compareSubmittedVersions(b);
  if(path===IBAN_PATH){const result=validateIBANRequest(b);return result.status==="INDETERMINATE"?null:result;}
  if(path===INVOICE_PATH){const result=evaluateInvoiceIntegrity(b);return ["PASS","FAIL"].includes(result.status)?result:null;}
  for(const node of nodes){
    try{
      const signal=AbortSignal.timeout(6000);
      const [chain,r,final]=await Promise.all([
        rpcRead(fetcher,node,"eth_chainId",[],signal),
        rpcRead(fetcher,node,"eth_getTransactionReceipt",[b.transaction],signal),
        rpcRead(fetcher,node,"eth_getBlockByNumber",["finalized",false],signal)
      ]);
      if(chain!=="0x2105"||!object(r)||!quantity(r.blockNumber)||!object(final)||
         !quantity(final.number)||BigInt(r.blockNumber)>BigInt(final.number))continue;
      const block=await rpcRead(fetcher,node,"eth_getBlockByNumber",[r.blockNumber,false],signal);
      const result=compareFinalizedPair(b,r,final,block);if(result)return result;
    }catch{/* No conclusive evidence; no paid settlement. Do not mix RPC sources. */}
  }
  return null;
}

