import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {runBuyer} from "./buyer-lab.mjs";
import {sandboxTransaction} from "./paid-json-validation.mjs";

// Fictional URL, addresses and signatures. No network, private keys or real wallet.
const network="eip155:84532",asset="0x"+"2".repeat(40),recipient="0x"+"3".repeat(40),payer="0x"+"4".repeat(40);
const url="https://seller.invalid/validation";
const capability="required_field_validation";
const approved={id:"aegi-test-fixture",url,capabilities:[capability],unitPrice:1000};
function fixture({records=[{id:"a"},{id:"b"}],budget=5000,offers=[approved],fault=""}={}){
 let available=budget,authorizations=0,settlements=0,requests=0;
 const journalRows=new Map(),ledger=new Map(),authorized=new Map();
 const policy={mode:"simulation_only",network,asset,maxUnits:budget,providers:{[approved.id]:{url,recipient}}};
 const wallet={mode:"simulation_only",availableUnits:()=>available,
  async authorize({quote,resource,units}){
   assert.ok(units<=available);available-=units;authorizations++;
   const nonce="0x"+String(authorizations).padStart(64,"0");
   const proof={x402Version:2,resource,accepted:quote,payload:{signature:"MOCK_NOT_CRYPTOGRAPHIC_"+authorizations,authorization:{from:payer,to:recipient,value:String(units),nonce}}};
   authorized.set(nonce,JSON.stringify(proof));return proof;
  },
  async verifyReceipt(receipt,proof){
   const entry=ledger.get(receipt.transaction);
   return entry?.proof===JSON.stringify(proof)&&entry?.amount===receipt.amount&&entry?.network===receipt.network;
  }
 };
 const deps={mode:"sandbox",network,asset,payTo:recipient,resource:url,
  digest:async s=>createHash("sha256").update(s).digest("hex"),
  journal:{async get(id){return journalRows.get(id)},async reserve(id,row){if(journalRows.has(id))return false;journalRows.set(id,row);return true},async complete(id,receipt){journalRows.set(id,{...journalRows.get(id),state:"settled",receipt})}},
  async verify(proof){return {isValid:authorized.get(proof.payload.authorization.nonce)===JSON.stringify(proof)}},
  async settle(proof,req){settlements++;const transaction="0x"+String(settlements).padStart(64,"0");ledger.set(transaction,{proof:JSON.stringify(proof),amount:req.amount,network});return {success:true,network,transaction,payer}},
  async confirm(receipt){return fault!=="pending"&&ledger.has(receipt.transaction)}
 };
 const transport={mode:"simulation_only",async request(target,input,proof){
  assert.equal(target,url);requests++;
  const response=await sandboxTransaction(input,proof,deps);
  if(!proof&&fault==="price")response.body.accepts[0].amount="999999";
  if(!proof&&fault==="network")response.body.accepts[0].network="eip155:8453";
  if(!proof&&fault==="recipient")response.body.accepts[0].payTo="0x"+"5".repeat(40);
  if(proof&&fault==="fake_receipt")response.body.receipt.transaction="0x"+"9".repeat(64);
  if(proof&&fault==="lost_response")throw Error("simulated transport failure");
  return response;
 }};
 return {args:{mission:{capability,records,requiredFields:["id"]},catalog:{search:async key=>key===capability?offers:[]},transport,wallet,policy},stats:()=>({available,authorizations,settlements,requests})};
}
const cases=[
 ["valid batch",{}, "COMPLETE","PASS",1,1],
 ["duplicate batch",{records:[{id:"a"},{id:"a"}]},"COMPLETE","FAIL",1,1],
 ["insufficient budget",{budget:1000},"BLOCKED","no_approved_affordable_provider",0,0],
 ["unapproved supplier",{offers:[{...approved,id:"unknown",unitPrice:1}]},"BLOCKED","no_approved_affordable_provider",0,0],
 ["wrong amount",{fault:"price"},"BLOCKED","quote_rejected",0,0],
 ["wrong network",{fault:"network"},"BLOCKED","quote_rejected",0,0],
 ["wrong recipient",{fault:"recipient"},"BLOCKED","quote_rejected",0,0],
 ["unconfirmed settlement",{fault:"pending"},"BLOCKED","payment_not_confirmed_reservation_retained",1,1],
 ["fake receipt",{fault:"fake_receipt"},"BLOCKED","receipt_not_verified_reservation_retained",1,1],
 ["lost response",{fault:"lost_response"},"BLOCKED","payment_state_unknown_reservation_retained",1,1],
 ["choose approved supplier despite cheaper unknown",{offers:[{...approved,id:"unknown",unitPrice:1},approved]},"COMPLETE","PASS",1,1]
];
for(const [name,opts,status,outcome,auth,settle] of cases){
 const f=fixture(opts),result=await runBuyer(f.args);
 assert.equal(result.status,status,name);assert.equal(result.verdict??result.reason,outcome,name);
 assert.equal(f.stats().authorizations,auth,name);assert.equal(f.stats().settlements,settle,name);
 if(auth)assert.equal(f.stats().available,(opts.budget??5000)-2000,name);
 console.log("PASS:",name,JSON.stringify({result,stats:f.stats()}));
}
const f=fixture();f.args.wallet.mode="live";const denied=await runBuyer(f.args);assert.equal(denied.reason,"simulation_only");assert.equal(f.stats().requests,0);
console.log("PASS: live wallet refused; 12 buyer integration scenarios completed; no real payment or network.");
