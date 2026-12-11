// Read-only Base USDC reconciliation. No signing, settlement or worker mutations.
export const BASE_CHAIN_ID = 8453n;
export const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const AEGI = "0x79484317f84e0cfe4fa1ae403078459c38a82a8b";
export const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const AUTH = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
export const PRICE = 10000n;
export const REFERENCE = "0x2885509aef6d4cc4f30660454e6e856f096874937da204d4d54a3e150897628a";
const hash = x => typeof x === "string" && /^0x[0-9a-f]{64}$/i.test(x);
const address = x => typeof x === "string" && /^0x[0-9a-f]{40}$/i.test(x);
const eq = (a,b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const qty = x => {
  if(typeof x !== "string" || !/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x)) throw Error("invalid RPC quantity");
  return BigInt(x);
};
const hex = n => "0x" + n.toString(16);
const addrTopic = a => "0x"+a.slice(2).toLowerCase().padStart(64,"0");
const fromTopic = t => /^0x0{24}[0-9a-f]{40}$/i.test(t ?? "") ? "0x"+t.slice(-40).toLowerCase() : null;
const isLog = (l,topic) => l && l.removed !== true && eq(l.address, USDC) &&
  Array.isArray(l.topics) && l.topics.length===3 && eq(l.topics[0],topic);
const sameTx = (l,r) => eq(l.transactionHash,r.transactionHash) && eq(l.blockHash,r.blockHash) && qty(l.blockNumber)===qty(r.blockNumber);
export function formatUsdc(n) {
  const x = BigInt(n);
  return (x/1000000n).toString()+"."+(x%1000000n).toString().padStart(6,"0");
}
// A transfer is counted by chain + transaction hash + log index, never by log volume.
// A nonce is attached only for an unambiguous consecutive Circle event pair.
export function receiptTransfers(receipt, recipient=AEGI) {
  if(!address(recipient)) throw Error("invalid recipient");
  if(!receipt || receipt.status!=="0x1" || !hash(receipt.transactionHash) || !hash(receipt.blockHash) || !Array.isArray(receipt.logs))
    throw Error("receipt unavailable or unsuccessful");
  const seen=new Set(), result=[];
  for(const l of receipt.logs) {
    if(!isLog(l,TRANSFER) || !eq(l.topics[2],addrTopic(recipient))) continue;
    if(!sameTx(l,receipt) || !hash(l.data)) throw Error("invalid transfer evidence");
    const payer=fromTopic(l.topics[1]);
    if(!payer) throw Error("invalid payer topic");
    const units=BigInt(l.data);
    if(units===0n) continue;
    const index=qty(l.logIndex);
    const key="8453:"+receipt.transactionHash.toLowerCase()+":"+index.toString();
    if(seen.has(key)) throw Error("duplicate receipt log");
    seen.add(key);
    const authorization=receipt.logs.filter(a=>isLog(a,AUTH) && sameTx(a,receipt) &&
      eq(a.topics[1],addrTopic(payer)) && hash(a.topics[2]) && a.data==="0x" && qty(a.logIndex)+1n===index);
    const nonce=authorization.length===1 ? authorization[0].topics[2].toLowerCase() : null;
    result.push({key,transaction_hash:receipt.transactionHash.toLowerCase(),block_number:qty(receipt.blockNumber).toString(),block_hash:receipt.blockHash.toLowerCase(),
      timestamp:receipt.block_timestamp??null,log_index:index.toString(),payer,recipient:recipient.toLowerCase(),nonce,amount_base_units:units.toString(),
      amount_usdc:formatUsdc(units),classification:nonce && units===PRICE ? "x402_price_candidate" : "unattributed_transfer"});
  }
  return result;
}
const allowedMethods = new Set(["eth_chainId","eth_getBlockByNumber","eth_getTransactionReceipt","eth_getLogs"]);
export function makeRpc(url="https://mainnet.base.org", fetcher=fetch) {
  if(new URL(url).protocol!=="https:") throw Error("HTTPS RPC required");
  let id=0;
  return async(method,params=[])=>{
    if(!allowedMethods.has(method)) throw Error("read-only RPC only");
    const requestId=++id;
    const response=await fetcher(url,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({jsonrpc:"2.0",id:requestId,method,params}),redirect:"error",signal:AbortSignal.timeout(20000)});
    if(!response.ok) throw Error("RPC HTTP failure");
    const body=await response.json();
    if(body.id!==requestId || body.error || !Object.hasOwn(body,"result")) throw Error("RPC result unavailable");
    return body.result;
  };
}
async function anchor(rpc) {
  if(qty(await rpc("eth_chainId"))!==BASE_CHAIN_ID) throw Error("wrong chain");
  const finalized=await rpc("eth_getBlockByNumber",["finalized",false]);
  if(!finalized || !hash(finalized.hash)) throw Error("finalized block unavailable");
  return qty(finalized.number);
}
async function checkedReceipt(rpc,tx,finalized) {
  if(!hash(tx)) throw Error("invalid transaction hash");
  const r=await rpc("eth_getTransactionReceipt",[tx]);
  if(!r || !eq(r.transactionHash,tx) || qty(r.blockNumber)>finalized) throw Error("receipt not finalized");
  const block=await rpc("eth_getBlockByNumber",[r.blockNumber,false]);
  if(!block || qty(block.number)!==qty(r.blockNumber) || !eq(block.hash,r.blockHash)) throw Error("receipt not canonical");
  const seconds=block.timestamp==null?null:qty(block.timestamp);
  if(seconds!==null&&seconds>8640000000000n)throw Error("invalid block timestamp");
  return {...r,block_timestamp:seconds===null?null:new Date(Number(seconds)*1000).toISOString()};
}
export async function inspectTransaction(rpc,tx,recipient=AEGI) {
  const finalized=await anchor(rpc);
  return receiptTransfers(await checkedReceipt(rpc,tx,finalized),recipient);
}
// Explicit bounded historical scan. No silent partial results or automatic cursor advance.
// The caller may persist the returned rows keyed by key; overlapping scans must be deduplicated.
export async function scanTransfers(rpc,{fromBlock,toBlock,recipient=AEGI}={}) {
  if(!address(recipient)) throw Error("invalid recipient");
  const start=BigInt(fromBlock),end=BigInt(toBlock);
  if(start<0n || end<start || end-start>=10000n) throw Error("invalid scan window (max 10000 blocks)");
  const finalized=await anchor(rpc);
  if(end>finalized) throw Error("scan window is not finalized");
  const receipts=new Map(), rows=new Map();
  for(let b=start;b<=end;b+=500n) {
    const last=b+499n<end?b+499n:end;
    const logs=await rpc("eth_getLogs",[{address:USDC,fromBlock:hex(b),toBlock:hex(last),topics:[TRANSFER,null,addrTopic(recipient)]}]);
    if(!Array.isArray(logs)) throw Error("invalid RPC logs");
    for(const l of logs) {
      if(!isLog(l,TRANSFER)||!hash(l.transactionHash)||!eq(l.topics[2],addrTopic(recipient))||!hash(l.data)
        ||qty(l.blockNumber)<b||qty(l.blockNumber)>last) throw Error("invalid scan log");
      if(BigInt(l.data)===0n) continue;
      const tx=l.transactionHash.toLowerCase();
      if(!receipts.has(tx)) receipts.set(tx,receiptTransfers(await checkedReceipt(rpc,tx,finalized),recipient));
      const key="8453:"+tx+":"+qty(l.logIndex).toString();
      const row=receipts.get(tx).find(r=>r.key===key && r.block_number===qty(l.blockNumber).toString() && eq(r.block_hash,l.blockHash) &&
        r.amount_base_units===BigInt(l.data).toString() && eq(r.payer,fromTopic(l.topics[1])));
      if(!row) throw Error("scan / receipt mismatch");
      rows.set(key,row);
    }
  }
  return [...rows.values()];
}
// Journal input is an operator-provided minimal export, never a public endpoint.
// Require a one-to-one match on authorization, amount, recipient and any declared transaction.
export function reconcile(transfers,journal=[]) {
  const rows=new Map();
  for(const t of transfers) {
    const old=rows.get(t.key);
    if(old && JSON.stringify(old)!==JSON.stringify(t)) throw Error("conflicting duplicate transfer");
    rows.set(t.key,t);
  }
  const authKey=x=>x.nonce && address(x.payer) && hash(x.nonce) ? x.payer.toLowerCase()+":"+x.nonce.toLowerCase() : null;
  const counts=new Map(), journalIds=new Set();
  for(const j of journal) {
    if(!j || typeof j.id!=="string" || !authKey(j) || !address(j.recipient) || !/^[1-9][0-9]*$/.test(j.amount_base_units??"") ||
      (j.transaction_hash!=null && !hash(j.transaction_hash))) throw Error("invalid journal export");
    if(journalIds.has(j.id)) throw Error("duplicate journal id");
    journalIds.add(j.id);
    const k=authKey(j); counts.set(k,(counts.get(k)??0)+1);
  }
  const transferCounts=new Map();
  for(const t of rows.values()){const k=authKey(t);if(k)transferCounts.set(k,(transferCounts.get(k)??0)+1);}
  let gross=0n,matched=0n; const matchedIds=new Set(), results=[];
  for(const t of rows.values()) {
    const units=BigInt(t.amount_base_units);gross+=units;
    const k=authKey(t);
    const candidates=k ? journal.filter(j=>authKey(j)===k) : [];
    const j=candidates.length===1?candidates[0]:null;
    const ok=j && counts.get(k)===1 && transferCounts.get(k)===1 && eq(j.recipient,t.recipient) &&
      j.amount_base_units===t.amount_base_units && (!j.transaction_hash||eq(j.transaction_hash,t.transaction_hash));
    if(ok){matched+=units;matchedIds.add(j.id);}
    results.push({...t,journal_id:ok?j.id:null,reconciliation:ok?"matched":candidates.length?"mismatch_or_ambiguous":"unmatched"});
  }
  return {transfer_count:rows.size,gross_received_usdc:formatUsdc(gross),journal_matched_usdc:formatUsdc(matched),
    unmatched_received_usdc:formatUsdc(gross-matched),transfers:results,
    journal_without_match:journal.filter(j=>!matchedIds.has(j.id)).map(j=>j.id)};
}
