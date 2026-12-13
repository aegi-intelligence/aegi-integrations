import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {SandboxUsageLedger} from "./stripe-usage-ledger.mjs";
import {buildSandboxPreview} from "./stripe-billing-lab.mjs";
function make(db,maxPerPeriod){
 return new SandboxUsageLedger({exec(sql,...args){
  const stmt=db.prepare(sql); const rows=/^(SELECT|PRAGMA)\b|\bRETURNING\b/i.test(sql.trim())?stmt.all(...args):(stmt.run(...args),[]);
  return {toArray:()=>rows};
 }},maxPerPeriod);
}
const event=(id="a",patch={})=>({id:id.repeat(64),inputDigest:"b".repeat(64),customerRef:"demo",month:"2026-12",route:"/validate-json",billingChannel:"stripe",livemode:false,...patch});
const outcome=(state="completed",digest="c")=>({state,outcomeDigest:digest.repeat(64)});
const period={livemode:false,customerRef:"demo",month:"2026-12"};
function withDb(fn){const db=new DatabaseSync(":memory:");try{return fn(make(db));}finally{db.close();}}
test("one reservation and one completed event despite retries",()=>withDb(l=>{
 const e=event();assert.equal(l.reserve(e).created,true);assert.equal(l.reserve(e).created,false);
 assert.equal(l.completedEvents(period).length,0);
 l.finish(e,outcome());l.finish(e,outcome());assert.equal(l.reserve(e).state,"completed");
 const result=buildSandboxPreview({...period,events:l.completedEvents(period)});
 assert.equal(result.count,1);assert.equal(result.total_minor,1);
}));
test("reject key reuse for another customer, month, route or request",()=>withDb(l=>{
 l.reserve(event());
 for(const patch of [{customerRef:"other"},{month:"2027-01"},{route:"/verify-transfer"},{inputDigest:"d".repeat(64)}]){
  assert.throws(()=>l.reserve(event("a",patch)),/binding conflict/);
  assert.throws(()=>l.finish(event("a",patch),outcome()),/binding conflict/);
 }
}));
test("reject production and x402 inputs",()=>withDb(l=>{
 for(const patch of [{livemode:true},{billingChannel:"x402"}])assert.throws(()=>l.reserve(event("a",patch)));
 assert.throws(()=>l.completedEvents({...period,livemode:true}));
}));
test("failures are not billed and cannot be promoted on retry",()=>withDb(l=>{
 const e=event();l.reserve(e);l.finish(e,outcome("failed"));assert.equal(l.completedEvents(period).length,0);
 assert.throws(()=>l.finish(e,outcome()),/terminal outcome conflict/);
}));
test("completion requires reservation; mismatched outcome fails",()=>withDb(l=>{
 const e=event();assert.throws(()=>l.finish(e,outcome()));l.reserve(e);l.finish(e,outcome());
 assert.throws(()=>l.finish(e,outcome("completed","d")),/terminal outcome conflict/);
}));
test("customer and period separation",()=>withDb(l=>{
 for(const e of [event("a"),event("d",{customerRef:"other"}),event("e",{month:"2027-01"})]){l.reserve(e);l.finish(e,outcome());}
 assert.equal(l.completedEvents(period).length,1);
}));
test("reservation and terminal state survive database reopen",()=>{
 const dir=mkdtempSync(join(tmpdir(),"aegi-stripe-ledger-"));const file=join(dir,"usage.sqlite");
 let db;
 try{db=new DatabaseSync(file);let l=make(db);const e=event();l.reserve(e);db.close();db=null;
 db=new DatabaseSync(file);l=make(db);assert.equal(l.reserve(e).created,false);l.finish(e,outcome());db.close();db=null;
 db=new DatabaseSync(file);l=make(db);assert.equal(l.reserve(e).state,"completed");assert.equal(l.completedEvents(period).length,1);
 }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("reservation cap is fail closed and allows existing retries",()=>{const db=new DatabaseSync(":memory:");try{const l=make(db,1);const e=event();l.reserve(e);assert.throws(()=>l.reserve(event("d")));assert.equal(l.reserve(e).created,false);assert.equal(l.reserve(event("e",{month:"2027-01"})).created,true);}finally{db.close();}});

const closeDate=new Date("2027-01-02T00:00:00Z");
test("seal excludes unresolved reservations and current or future periods",()=>withDb(l=>{
 const e=event();l.reserve(e);
 assert.throws(()=>l.sealPeriod(period,closeDate),/unresolved/);
 assert.throws(()=>l.sealPeriod(period,new Date("2026-12-31T23:59:59Z")),/open sandbox period/);
 assert.throws(()=>l.sealPeriod({...period,livemode:true},closeDate));
 l.finish(e,outcome("failed"));
 assert.equal(l.sealPeriod(period,closeDate).events.length,0);
}));
test("sealed period is immutable, idempotent and existing results remain recoverable",()=>withDb(l=>{
 const e=event();l.reserve(e);l.finish(e,outcome());
 const first=l.sealPeriod(period,closeDate);
 assert.equal(first.events.length,1);
 assert.deepEqual(l.sealPeriod(period,new Date("2027-02-01T00:00:00Z")),first);
 assert.throws(()=>l.reserve(event("d")));
 assert.equal(l.reserve(e).state,"completed");assert.equal(l.reserve(e).created,false);
 assert.equal(l.reserve(event("e",{customerRef:"other"})).created,true);
 assert.equal(l.reserve(event("f",{month:"2027-01"})).created,true);
 assert.equal(buildSandboxPreview({...period,events:first.events}).total_minor,1);
}));
test("period seal survives durable database reopen",()=>{
 const dir=mkdtempSync(join(tmpdir(),"aegi-stripe-seal-"));const file=join(dir,"usage.sqlite");let db;
 try{db=new DatabaseSync(file);let l=make(db);const e=event();l.reserve(e);l.finish(e,outcome());
 const first=l.sealPeriod(period,closeDate);db.close();db=null;
 db=new DatabaseSync(file);l=make(db);assert.deepEqual(l.sealPeriod(period,closeDate),first);
 assert.throws(()=>l.reserve(event("d")));assert.equal(l.reserve(e).state,"completed");
 }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});
