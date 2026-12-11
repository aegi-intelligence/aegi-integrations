import {readFile,writeFile,rename,mkdir,rmdir,stat} from "node:fs/promises";
import {resolve,dirname} from "node:path";
import {randomUUID} from "node:crypto";
import {makeRpc,scanTransfers,reconcile,AEGI} from "./financial-reconciliation.mjs";
const endpoint="https://aegi-integrations.malglaivecyril.workers.dev/private/financial-export";
export async function fetchJournal(token,fetcher=fetch){
 if(!/^[0-9a-f]{64}$/.test(token??""))throw Error("financial export token unavailable");
 let after=0,ceiling=null;const rows=[];
 for(let page=0;page<1000;page++){
  const url=new URL(endpoint);url.searchParams.set("after",String(after));
  if(ceiling!==null)url.searchParams.set("ceiling",String(ceiling));
  const res=await fetcher(url,{headers:{Authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error("private journal HTTP "+res.status);
  const x=await res.json();
  if(x.network!=="eip155:8453"||x.recipient!==AEGI||!Number.isSafeInteger(x.ceiling)||x.ceiling<after||
    (ceiling!==null&&ceiling!==x.ceiling)||!Array.isArray(x.rows)||x.rows.length>100)throw Error("invalid journal page");
  ceiling=x.ceiling;rows.push(...x.rows);
  if(x.next_after===null)return rows;
  if(!Number.isSafeInteger(x.next_after)||x.next_after<=after||x.next_after>ceiling||x.rows.length!==100)throw Error("invalid next cursor");
  after=x.next_after;
 }
 throw Error("journal page limit reached");
}
export function advanceLedger(previous,start,end,rows,journal){
 const s=BigInt(start),e=BigInt(end);
 if(s<0n||e<s||e-s>=10000n)throw Error("invalid ledger window");
 if(previous&&(previous.version!==1||previous.network!=="eip155:8453"||previous.recipient!==AEGI||
   BigInt(previous.next_block)!==s||!Array.isArray(previous.transfers)))throw Error("ledger cursor mismatch");
 for(const r of rows)if(BigInt(r.block_number)<s||BigInt(r.block_number)>e||r.recipient!==AEGI)throw Error("transfer outside ledger window");
 const result=reconcile([...(previous?.transfers??[]),...rows],journal);
 // Journal entries outside scanned history may be pending or merely outside coverage.
 const state={version:1,network:"eip155:8453",recipient:AEGI,first_block:previous?.first_block??s.toString(),
   next_block:(e+1n).toString(),transfers:result.transfers.map(({journal_id,reconciliation,...t})=>t),
   reconciliation_by_key:Object.fromEntries(result.transfers.map(t=>[t.key,t.reconciliation])),
   summary:{transfer_count:result.transfer_count,gross_received_usdc:result.gross_received_usdc,
   journal_matched_usdc:result.journal_matched_usdc,unmatched_received_usdc:result.unmatched_received_usdc,
   journal_without_match_count:result.journal_without_match.length},updated_at:new Date().toISOString()};
 return state;
}
export async function runLedger({file,initialBlock,rpc,token,fetcher=fetch}){
 const path=resolve(file),lock=path+".lock";
 // Keep this file outside any checkout or synced folder. No secrets are written.
 await mkdir(lock,{mode:0o700});
 let temp;
 try{
  let previous=null;
  try{
   const info=await stat(path);if(!info.isFile()||info.size>64*1024*1024)throw Error("invalid ledger file");
   previous=JSON.parse(await readFile(path,"utf8"));
  }catch(e){if(e.code!=="ENOENT")throw e;}
  if(previous&&initialBlock!=null)throw Error("existing ledger: omit initial block");
  if(!previous&&initialBlock==null)throw Error("initial block required for new ledger");
  const start=BigInt(previous?.next_block??initialBlock);
  if(start<0n)throw Error("negative cursor");
  if(BigInt(await rpc("eth_chainId"))!==8453n)throw Error("wrong chain");
  const finalized=await rpc("eth_getBlockByNumber",["finalized",false]);
  if(!finalized||!/^0x[0-9a-f]+$/i.test(finalized.number??""))throw Error("finalized block unavailable");
  const last=BigInt(finalized.number);
  if(start>last+1n)throw Error("ledger ahead of finalized chain");
  const journal=await fetchJournal(token,fetcher);
  let state;
  if(start===last+1n){
   if(!previous)throw Error("initial block is not finalized");
   const result=reconcile(previous.transfers,journal);
   state={...previous,reconciliation_by_key:Object.fromEntries(result.transfers.map(t=>[t.key,t.reconciliation])),summary:{transfer_count:result.transfer_count,gross_received_usdc:result.gross_received_usdc,
     journal_matched_usdc:result.journal_matched_usdc,unmatched_received_usdc:result.unmatched_received_usdc,
     journal_without_match_count:result.journal_without_match.length},updated_at:new Date().toISOString()};
  }else{
   const end=start+9999n<last?start+9999n:last;
   const rows=await scanTransfers(rpc,{fromBlock:start,toBlock:end});
   state=advanceLedger(previous,start,end,rows,journal);
  }
  temp=path+"."+randomUUID()+".tmp";
  await writeFile(temp,JSON.stringify(state,null,2),{mode:0o600,flag:"wx"});
  await rename(temp,path);temp=null;
  return {first_block:state.first_block,next_block:state.next_block,finalized_block:last.toString(),caught_up:BigInt(state.next_block)>last,...state.summary};
 }finally{
  if(temp){const {unlink}=await import("node:fs/promises");await unlink(temp).catch(()=>{});}
  await rmdir(lock);
 }
}
