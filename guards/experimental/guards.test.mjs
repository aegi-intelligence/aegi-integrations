import test from "node:test";
import assert from "node:assert/strict";
import { transportGuard } from "./transport-guard.mjs";
import { settlementEvidence, CHAIN, USDC, AUTH_USED, TRANSFER, BINDING_PROFILE } from "./settlement-evidence.mjs";
import { addressTopic, sha256Bytes } from "./common.mjs";

const h = character => "0x" + character.repeat(64);
const a = character => "0x" + character.repeat(40);
const dg = character => "sha256:" + character.repeat(64);
const now = 100;
const scope = { tenant: "tenant-1", source: "crm-source", entity: "contact-42", projection: "contact-full", epoch: "epoch-1" };
const state = { scope, mode: "snapshot", sequence: "12", contentDigest: dg("a"), targetRevision: "r12", validUntilMs: 200 };
const candidate = { scope, mode: "snapshot", sequence: "13", contentDigest: dg("b"), expectedRevision: "r12" };
const transportCases = [
  ["fresh snapshot", candidate, state, now, "PASS"],
  ["old snapshot", {...candidate, sequence:"11"}, state, now, "FAIL"],
  ["identical snapshot", {...candidate, sequence:"12", contentDigest:dg("a")}, state, now, "NOOP"],
  ["same version different content", {...candidate, sequence:"12"}, state, now, "FAIL"],
  ["target revision changed", {...candidate, expectedRevision:"r11"}, state, now, "RECHECK"],
  ["unknown baseline", candidate, null, now, "INCOMPLETE"],
  ["other tenant", {...candidate, scope:{...scope, tenant:"tenant-2"}}, state, now, "INCOMPLETE"],
  ["other epoch", {...candidate, scope:{...scope, epoch:"epoch-2"}}, state, now, "INCOMPLETE"],
  ["other projection", {...candidate, scope:{...scope, projection:"email-only"}}, state, now, "INCOMPLETE"],
  ["other source", {...candidate, scope:{...scope, source:"another-source"}}, state, now, "INCOMPLETE"],
  ["delta not supported", {...candidate, mode:"delta"}, state, now, "INCOMPLETE"],
  ["missing sequence", {...candidate, sequence:undefined}, state, now, "INCOMPLETE"],
  ["invalid sequence", {...candidate, sequence:"01"}, state, now, "INCOMPLETE"],
  ["sequence overflow", {...candidate, sequence:"18446744073709551616"}, state, now, "INCOMPLETE"],
  ["large integer exactness", {...candidate, sequence:"9007199254740993"}, {...state, sequence:"9007199254740992"}, now, "PASS"],
  ["missing digest", {...candidate, contentDigest:"bad"}, state, now, "INCOMPLETE"],
  ["missing revision", {...candidate, expectedRevision:""}, state, now, "INCOMPLETE"],
  ["weak ETag", {...candidate, expectedRevision:'W/"rev"'}, state, now, "INCOMPLETE"],
  ["expired reference", candidate, state, 200, "INCOMPLETE"]
];
for(const [name,c,s,clock,expected] of transportCases) test("transport: "+name,()=>{
  const result=transportGuard(c,s,clock);
  assert.equal(result.status,expected);
  assert.equal(result.execution_authorized,false);
  assert.equal(result.payment_authorized,false);
  assert.equal(result.refund_authorized,false);
});
const permutations = arr => arr.length === 0 ? [[]] :
  arr.flatMap((x,i) => permutations(arr.filter((_,j)=>i!==j)).map(p=>[x,...p]));
test("transport: all 120 delivery permutations converge to latest complete snapshot", ()=>{
  let count=0;
  for (const order of permutations([1,2,3,4,5])) {
    let s={...state, sequence:"0",targetRevision:"r0",contentDigest:dg("0")};
    for (const version of order) {
      const c={...candidate,sequence:String(version),contentDigest:dg(String(version)),expectedRevision:s.targetRevision};
      const v=transportGuard(c,s,now);
      if(v.status==="PASS") s={...s,sequence:c.sequence,contentDigest:c.contentDigest,targetRevision:"r"+version};
      else assert.equal(v.status,"FAIL");
    }
    assert.equal(s.sequence,"5");count++;
  }
  assert.equal(count,120);
});
test("transport: simulated atomic CAS protects against two concurrent advisory passes", ()=>{
  let s={...state};
  const older=candidate, newer={...candidate,sequence:"14",contentDigest:dg("c")};
  const a=transportGuard(older,s,now), b=transportGuard(newer,s,now);
  assert.equal(a.status,"PASS");assert.equal(b.status,"PASS");
  function atomicCommit(c,v) {
    if(v.status!=="PASS"||v.expected_revision!==s.targetRevision||c.contentDigest!==v.content_digest||
      c.sequence!==v.snapshot_sequence)return false;
    s={...s,sequence:c.sequence,contentDigest:c.contentDigest,targetRevision:"r"+c.sequence};return true;
  }
  assert.equal(atomicCommit(newer,b),true);
  assert.equal(atomicCommit(older,a),false);
  assert.equal(s.sequence,"14");
});

const p={network:CHAIN,asset:USDC,scheme:"exact",payer:a("a"),recipient:a("b"),amountUnits:"10000",
  nonce:h("c"),transactionHash:h("d"),scope:"tenant-1",requestId:"req-42",requestDigest:dg("e")};
const baseLog={address:USDC,transactionHash:p.transactionHash,blockHash:h("f"),removed:false};
const auth={...baseLog,logIndex:"0x6",topics:[AUTH_USED,addressTopic(p.payer),p.nonce],data:"0x"};
const transfer={...baseLog,logIndex:"0x7",topics:[TRANSFER,addressTopic(p.payer),addressTopic(p.recipient)],
  data:"0x"+BigInt(p.amountUnits).toString(16).padStart(64,"0")};
const receipt={transactionHash:p.transactionHash,blockHash:baseLog.blockHash,blockNumber:"0x64",status:"0x1",logs:[auth,transfer]};
const chain={network:CHAIN,bindingProfile:BINDING_PROFILE,finalizedHeight:"0x65",
  canonicalBlockNumber:receipt.blockNumber,canonicalBlockHash:receipt.blockHash,receipt};
const key=[CHAIN,USDC,p.transactionHash,"7"].join(":");
const claim={status:"bound",paymentKey:key,scope:p.scope,requestId:p.requestId,requestDigest:p.requestDigest};
const delivery={...claim,status:"delivered",resultDigest:dg("1")};
const logs=(...logs)=>({...chain,receipt:{...receipt,logs}});
const amount=n=>"0x"+BigInt(n).toString(16).padStart(64,"0");
const cases=[
  ["valid payment and atomic claim",p,chain,claim,null,"SETTLED_LINKED"],
  ["unclaimed payment",p,chain,null,null,"SETTLED_UNLINKED"],
  ["provider delivery attestation",p,chain,claim,delivery,"DELIVERY_ATTESTED"],
  ["wrong expected network",{...p,network:"eip155:84532"},chain,claim,null,"UNKNOWN"],
  ["wrong RPC chain",p,{...chain,network:"eip155:10"},claim,null,"UNKNOWN"],
  ["wrong expected tx hash",{...p,transactionHash:h("1")},chain,claim,null,"UNKNOWN"],
  ["receipt unavailable",p,{...chain,receipt:null},claim,null,"UNKNOWN"],
  ["RPC unavailable",p,null,claim,null,"UNKNOWN"],
  ["unfinalized",p,{...chain,finalizedHeight:"0x63"},claim,null,"PENDING"],
  ["canonical block hash differs",p,{...chain,canonicalBlockHash:h("1")},claim,null,"UNKNOWN"],
  ["canonical height differs",p,{...chain,canonicalBlockNumber:"0x63"},claim,null,"UNKNOWN"],
  ["reverted",p,{...chain,receipt:{...receipt,status:"0x0"}},claim,null,"MISMATCH"],
  ["wrong token",p,logs(auth,{...transfer,address:a("d")}),claim,null,"MISMATCH"],
  ["wrong recipient",p,logs(auth,{...transfer,topics:[TRANSFER,addressTopic(p.payer),addressTopic(a("d"))]}),claim,null,"MISMATCH"],
  ["wrong payer",p,logs(auth,{...transfer,topics:[TRANSFER,addressTopic(a("d")),addressTopic(p.recipient)]}),claim,null,"MISMATCH"],
  ["underpayment",p,logs(auth,{...transfer,data:amount(9999)}),claim,null,"MISMATCH"],
  ["overpayment",p,logs(auth,{...transfer,data:amount(10001)}),claim,null,"MISMATCH"],
  ["wrong nonce",p,logs({...auth,topics:[AUTH_USED,addressTopic(p.payer),h("9")]},transfer),claim,null,"MISMATCH"],
  ["no authorization event",p,logs(transfer),claim,null,"MISMATCH"],
  ["unrelated later batch transfer",p,logs(auth,{...transfer,logIndex:"0x9"}),claim,null,"MISMATCH"],
  ["duplicate indices",p,logs(auth,transfer,{...transfer}),claim,null,"UNKNOWN"],
  ["ambiguous authorization",p,logs(auth,{...auth,logIndex:"0x8"},transfer),claim,null,"UNKNOWN"],
  ["removed log",p,logs(auth,{...transfer,removed:true}),claim,null,"UNKNOWN"],
  ["wrong log tx",p,logs(auth,{...transfer,transactionHash:h("1")}),claim,null,"UNKNOWN"],
  ["wrong log block",p,logs(auth,{...transfer,blockHash:h("1")}),claim,null,"UNKNOWN"],
  ["malformed amount",p,logs(auth,{...transfer,data:"0xff"}),claim,null,"UNKNOWN"],
  ["unsupported token binding semantics",p,{...chain,bindingProfile:"unknown"},claim,null,"UNKNOWN"],
  ["wrong claim key",p,chain,{...claim,paymentKey:"other"},null,"SETTLED_UNLINKED"],
  ["non-atomic claim",p,chain,{...claim,status:"unclaimed"},null,"SETTLED_UNLINKED"],
  ["same payment another request",p,chain,{...claim,requestId:"other"},null,"REPLAY_CONFLICT"],
  ["same payment different request digest",p,chain,{...claim,requestDigest:dg("2")},null,"REPLAY_CONFLICT"],
  ["same payment other tenant",p,chain,{...claim,scope:"another"},null,"REPLAY_CONFLICT"],
  ["delivery mismatched request",p,chain,claim,{...delivery,requestId:"other"},"SETTLED_LINKED"],
  ["delivery mismatched payment",p,chain,claim,{...delivery,paymentKey:"other"},"SETTLED_LINKED"],
  ["delivery no result digest",p,chain,claim,{...delivery,resultDigest:null},"SETTLED_LINKED"],
  ["delivery without claim",p,chain,null,delivery,"SETTLED_UNLINKED"],
  ["exact arithmetic above MAX_SAFE_INTEGER",{...p,amountUnits:"9007199254740993"},
    logs(auth,{...transfer,data:amount("9007199254740993")}),null,null,"SETTLED_UNLINKED"]
];
for (const [name,expected,evidence,c,d,result] of cases) test("settlement: "+name,()=>{
  const v=settlementEvidence(expected,evidence,c,d);
  assert.equal(v.status,result);
  assert.equal(v.execution_authorized,false);
  assert.equal(v.payment_authorized,false);
  assert.equal(v.refund_authorized,false);
});
test("settlement: repeated read gives same result and payment key",()=>{
  const first=settlementEvidence(p,chain,claim), again=settlementEvidence(p,chain,claim);
  assert.deepEqual(first,again);assert.equal(first.payment_key,key);
});
test("settlement: same transaction different transfer log produces distinct payment key",()=>{
  const e=logs({...auth,logIndex:"0x16"},{...transfer,logIndex:"0x17"});
  const result=settlementEvidence(p,e);
  assert.equal(result.status,"SETTLED_UNLINKED");
  assert.notEqual(result.payment_key,key);
});
test("common: immutable-byte SHA-256 known vector",async()=>{
  assert.equal(await sha256Bytes(new TextEncoder().encode("abc")),
    "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  await assert.rejects(sha256Bytes("abc"),TypeError);
});
