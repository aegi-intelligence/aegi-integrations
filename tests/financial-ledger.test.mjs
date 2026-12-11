import test from "node:test";
import assert from "node:assert/strict";
import {readFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {privateFinancialExport} from "../payments-lab/private-financial-export.mjs";
import {advanceLedger,fetchJournal,runLedger} from "../payments-lab/financial-ledger.mjs";
import {AEGI,REFERENCE} from "../payments-lab/financial-reconciliation.mjs";
const original=await readFile(new URL("../x402-worker.mjs",import.meta.url),"utf8");
const {AegiPaymentJournal}=await import("data:text/javascript;base64,"+Buffer.from(original.replace('import { DurableObject } from "cloudflare:workers";','class DurableObject {}')).toString("base64"));
const token="a".repeat(64), payer="0x"+"1".repeat(40),nonce="0x"+"2".repeat(64);
const entry={id:"3".repeat(64),payer,nonce,recipient:AEGI,amount_base_units:"10000",transaction_hash:REFERENCE};
const t={key:"8453:"+REFERENCE+":58",transaction_hash:REFERENCE,block_number:"100",log_index:"58",payer,recipient:AEGI,nonce,amount_base_units:"10000",amount_usdc:"0.010000"};
const emptyPage={network:"eip155:8453",recipient:AEGI,ceiling:0,next_after:null,rows:[]};
test("financial export disabled without dedicated secret and refuses invalid auth before RPC",async()=>{
 let calls=0;
 const env={AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_FINANCIAL_EXPORT_TOKEN:token,AEGI_PAYMENT_JOURNAL:{getByName(name){assert.equal(name,"eip155:8453");return {financialPage(a,c){calls++;assert.equal(a,0);assert.equal(c,null);return emptyPage;}}}}};
 const req=(auth,method="GET",q="")=>new Request("https://example.test/private/financial-export"+q,{method,headers:auth?{Authorization:"Bearer "+auth}:{}});
 assert.equal((await privateFinancialExport(req(token),{...env,AEGI_FINANCIAL_EXPORT_TOKEN:undefined})).status,404);
 assert.equal((await privateFinancialExport(req("b".repeat(64)),env)).status,401);
 assert.equal((await privateFinancialExport(req(token,"POST"),env)).status,405);
 assert.equal((await privateFinancialExport(req(token,"GET","?after=1"),env)).status,400);
 assert.equal(calls,0);
 const r=await privateFinancialExport(req(token),env);assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"private, no-store");assert.equal(r.headers.has("Access-Control-Allow-Origin"),false);assert.equal(calls,1);
});
test("real SQLite query exports minimal rows and stable bounded cursor",()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE calls(id TEXT PRIMARY KEY,input TEXT NOT NULL,verdict TEXT NOT NULL,authorization TEXT NOT NULL UNIQUE,pay_to TEXT NOT NULL,first_block TEXT NOT NULL,settlement TEXT)");
 const insert=db.prepare("INSERT INTO calls VALUES(?,?,?,?,?,?,?)");
 for(let i=1;i<=101;i++)insert.run(i.toString(16).padStart(64,"0"),"private-input","private-verdict",payer+":"+"0x"+i.toString(16).padStart(64,"0"),AEGI,"0x64",i===1?btoa(JSON.stringify({success:true,network:"eip155:8453",transaction:REFERENCE})):null);
 const obj={payment:{network:"eip155:8453",payTo:AEGI,amount:"10000"},sql:{exec(q,...args){const st=db.prepare(q);return {one:()=>st.get(...args),toArray:()=>st.all(...args)}}}};
 const p=AegiPaymentJournal.prototype.financialPage.call(obj);
 assert.equal(p.rows.length,100);assert.equal(p.ceiling,101);assert.equal(p.next_after,100);
 assert.equal(p.rows[0].transaction_hash,REFERENCE);assert.equal(p.rows[1].settlement_state,"pending");
 assert.ok(!JSON.stringify(p).includes("private-input"));assert.ok(!JSON.stringify(p).includes("private-verdict"));
 insert.run("f".repeat(64),"private","private",payer+":"+"0x"+"f".repeat(64),AEGI,"0x64",null);
 const last=AegiPaymentJournal.prototype.financialPage.call(obj,100,p.ceiling);assert.equal(last.rows.length,1);assert.equal(last.next_after,null);
 db.close();
});
test("ledger advances only through contiguous windows and matches previously observed receipts",()=>{
 const a=advanceLedger(null,100,100,[t],[]);assert.equal(a.next_block,"101");assert.equal(a.summary.unmatched_received_usdc,"0.010000");
 const b=advanceLedger(a,101,110,[],[entry]);assert.equal(b.summary.journal_matched_usdc,"0.010000");assert.equal(b.summary.transfer_count,1);
 assert.throws(()=>advanceLedger(b,112,113,[],[]),/cursor mismatch/);
});
test("journal pagination refuses malformed or shifted snapshots",async()=>{
 assert.deepEqual(await fetchJournal(token,async()=>Response.json(emptyPage)),[]);
 await assert.rejects(fetchJournal(token,async()=>Response.json({...emptyPage,network:"eip155:1"})),/invalid journal page/);
 await assert.rejects(fetchJournal(token,async()=>Response.json({...emptyPage,next_after:1})),/invalid next cursor/);
});
test("failed RPC or journal cannot overwrite existing checkpoint",async()=>{
 const folder=await mkdtemp(join(tmpdir(),"aegi-ledger-"));const file=join(folder,"ledger.json");
 const hash="0x"+"a".repeat(64);
 const rpc=async(method)=>method==="eth_chainId"?"0x2105":method==="eth_getBlockByNumber"?{number:"0x64",hash}:method==="eth_getLogs"?[]:null;
 try{
  const args={file,rpc,token,fetcher:async()=>Response.json(emptyPage)};
  const result=await runLedger({...args,initialBlock:"100"});assert.equal(result.next_block,"101");
  const old=await readFile(file,"utf8");
  await assert.rejects(runLedger({...args,fetcher:async()=>new Response(null,{status:503})}),/private journal HTTP/);
  assert.equal(await readFile(file,"utf8"),old);
 }finally{await rm(folder,{recursive:true,force:true});}
});
