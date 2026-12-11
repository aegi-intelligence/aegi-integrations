import {readFile} from "node:fs/promises";
import {makeRpc,inspectTransaction,scanTransfers,reconcile,REFERENCE} from "./financial-reconciliation.mjs";
const args=process.argv.slice(2);
const rpc=makeRpc(process.env.AEGI_BASE_READ_RPC || "https://mainnet.base.org");
try {
 let rows, journalPath;
 if(args[0]==="reference" && args.length<=2) {
  rows=await inspectTransaction(rpc,REFERENCE);journalPath=args[1];
  if(rows.length!==1 || rows[0].amount_base_units!=="10000" || rows[0].log_index!=="58" ||
     rows[0].payer!=="0x171d8021b98c53DCbB3c9C30CBbBeb1b01850fCA".toLowerCase() ||
     rows[0].nonce!=="0x68a531281624b951c071b25d66c83532252f2606e437b362dc15cccd00193851")
   throw Error("reference evidence mismatch");
 } else if(args[0]==="scan" && [3,4].includes(args.length) && args.slice(1,3).every(v=>/^\d+$/.test(v))){
  rows=await scanTransfers(rpc,{fromBlock:args[1],toBlock:args[2]});journalPath=args[3];
 } else throw Error("usage: reference [journal.json] or scan FROM_BLOCK TO_BLOCK [journal.json]");
 const journal=journalPath?JSON.parse(await readFile(journalPath,"utf8")):[];
 if(!Array.isArray(journal))throw Error("journal must be an array");
 console.log(JSON.stringify({network:"eip155:8453",read_only:true,journal_supplied:!!journalPath,...reconcile(rows,journal)},null,2));
} catch(e) {console.error("Reconciliation incomplete; no total is authoritative:",e.message);process.exitCode=1;}
