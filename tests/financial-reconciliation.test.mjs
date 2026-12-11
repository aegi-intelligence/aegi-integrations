import test from "node:test";
import assert from "node:assert/strict";
import {AEGI,USDC,TRANSFER,AUTH,REFERENCE,receiptTransfers,reconcile,inspectTransaction,scanTransfers,makeRpc} from "../payments-lab/financial-reconciliation.mjs";
const payer="0x171d8021b98c53DCbB3c9C30CBbBeb1b01850fCA".toLowerCase();
const nonce="0x68a531281624b951c071b25d66c83532252f2606e437b362dc15cccd00193851";
const topic=a=>"0x"+a.slice(2).padStart(64,"0");
const number="0x"+(67647783).toString(16);
// Reconstructed from the user's BaseScan screenshots; block hash is a synthetic fixture.
const blockHash="0x"+"ab".repeat(32);
const meta={address:USDC,transactionHash:REFERENCE,blockHash,blockNumber:number,removed:false};
const auth={...meta,logIndex:"0x39",topics:[AUTH,topic(payer),nonce],data:"0x"};
const transfer={...meta,logIndex:"0x3a",topics:[TRANSFER,topic(payer),topic(AEGI)],data:"0x"+(10000).toString(16).padStart(64,"0")};
const receipt={transactionHash:REFERENCE,blockHash,blockNumber:number,status:"0x1",logs:[auth,transfer]};
const entry={id:"synthetic-journal-reference",payer,nonce,recipient:AEGI,amount_base_units:"10000",transaction_hash:REFERENCE};
function rpc(overrides={}){
 return async(m,p)=>{if(Object.hasOwn(overrides,m))return overrides[m];
 switch(m){case "eth_chainId":return "0x2105";case "eth_getBlockByNumber":return {number,hash:blockHash};case "eth_getTransactionReceipt":return receipt;case "eth_getLogs":return [transfer];default:throw Error("unexpected method");}};
}
test("reference events decode exact 0.01 USDC and nonce",()=>{
 const [r]=receiptTransfers(receipt);assert.equal(r.amount_usdc,"0.010000");assert.equal(r.nonce,nonce);assert.equal(r.log_index,"58");assert.equal(r.classification,"x402_price_candidate");
});
test("duplicate overlapping observations count once, journal required for matched amount",()=>{
 const r=receiptTransfers(receipt);const x=reconcile([...r,...r],[entry]);assert.equal(x.transfer_count,1);assert.equal(x.journal_matched_usdc,"0.010000");assert.equal(x.journal_without_match.length,0);
 assert.equal(reconcile(r).journal_matched_usdc,"0.000000");
});
test("wrong recipient/token and removed transfers excluded; failed receipts rejected",()=>{
 for(const t of [{...transfer,address:payer},{...transfer,removed:true},{...transfer,topics:[TRANSFER,topic(payer),topic(payer)]}])assert.deepEqual(receiptTransfers({...receipt,logs:[auth,t]}),[]);
 assert.throws(()=>receiptTransfers({...receipt,status:"0x0"}));
});
test("missing nonce or conflicting journal evidence cannot imply a match",()=>{
 const r=receiptTransfers({...receipt,logs:[transfer]});assert.equal(r[0].nonce,null);assert.equal(reconcile(r,[entry]).journal_matched_usdc,"0.000000");
 const valid=receiptTransfers(receipt);for(const j of [[{...entry,amount_base_units:"9999"}],[entry,{...entry,id:"duplicate"}],[{...entry,transaction_hash:"0x"+"f".repeat(64)}]])assert.equal(reconcile(valid,j).journal_matched_usdc,"0.000000");
});
test("RPC checks network, finality and canonical receipt",async()=>{
 assert.equal((await inspectTransaction(rpc(),REFERENCE)).length,1);
 await assert.rejects(inspectTransaction(rpc({eth_chainId:"0x1"}),REFERENCE),/wrong chain/);
 await assert.rejects(inspectTransaction(rpc({eth_getBlockByNumber:{number:"0x1",hash:blockHash}}),REFERENCE),/not finalized/);
 await assert.rejects(inspectTransaction(rpc({eth_getBlockByNumber:{number,hash:"0x"+"cd".repeat(32)}}),REFERENCE),/not canonical/);
});
test("bounded scan cross-checks receipt and deduplicates logs",async()=>{
 const options={fromBlock:67647783,toBlock:67647783};
 assert.equal((await scanTransfers(rpc({eth_getLogs:[transfer,transfer]}),options)).length,1);
 await assert.rejects(scanTransfers(rpc(),{fromBlock:0,toBlock:10000}),/scan window/);
 await assert.rejects(scanTransfers(rpc({eth_getLogs:[{...transfer,data:"0x"+"1".repeat(64)}]}),options),/mismatch/);
});
test("RPC transport cannot send transactions",async()=>{
 const r=makeRpc("https://example.test",()=>assert.fail("no network call permitted"));
 await assert.rejects(r("eth_sendRawTransaction",["0x"]),/read-only/);
});
