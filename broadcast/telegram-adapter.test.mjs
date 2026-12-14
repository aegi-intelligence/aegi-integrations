import test from "node:test";
import assert from "node:assert/strict";
import {publishOnce,canonical,signalId,makeNotice} from "./telegram-adapter.mjs";
const b={id:signalId,canonical_url:canonical,discovery_free:true,payment_authorized:false,version:"0.1.0"};
function fixture(){
 const calls=[],keys=new Set();
 const fetcher=async(url,options)=>{calls.push({url,options});return Response.json(url===canonical?b:{ok:true,result:{message_id:123}})};
 const reserve=async key=>{if(keys.has(key))return false;keys.add(key);return true;};
 return {calls,fetcher,reserve};
}
test("preview is read-only and excludes checkout and relay commands",async()=>{const f=fixture();const r=await publishOnce({...f,target:"@ExamplePartnerBot"});assert.equal(r.outcome,"preview");assert.equal(f.calls.length,1);assert.match(r.text,/Free technical service discovery/);assert.doesNotMatch(r.text,/0\.01|PAYMENT-SIGNATURE|\/validate-json/);});
test("no unsolicited sending or reserved destinations",async()=>{const f=fixture();await assert.rejects(publishOnce({...f,target:"@ExamplePartnerBot",send:true,token:"123:fake"}));for(const target of ["@BotFather","@AEGI_Bell_bot","12345"])await assert.rejects(publishOnce({...f,target}));assert.equal(f.calls.filter(c=>c.url!==canonical).length,0);});
test("one explicit consented send per destination and version; no paid broadcast",async()=>{const f=fixture();const opts={...f,target:"@ExamplePartnerBot",send:true,consent:true,token:"123:fake"};assert.equal((await publishOnce(opts)).outcome,"telegram_accepted");assert.equal((await publishOnce(opts)).outcome,"duplicate_or_previous_attempt");const calls=f.calls.filter(c=>c.url!==canonical);assert.equal(calls.length,1);const body=JSON.parse(calls[0].options.body);assert.equal(body.chat_id,opts.target);assert.equal(body.allow_paid_broadcast,false);assert.equal(body.link_preview_options.is_disabled,true);});
test("uncertain delivery is never retried",async()=>{const f=fixture();let sent=0;const opts={...f,target:"@ExamplePartnerBot",send:true,consent:true,token:"123:fake",fetcher:async(url)=>{if(url===canonical)return Response.json(b);sent++;throw Error("network");}};assert.equal((await publishOnce(opts)).outcome,"unconfirmed_no_retry");assert.equal((await publishOnce(opts)).outcome,"duplicate_or_previous_attempt");assert.equal(sent,1);});
test("reject modified canonical identity or payment flag",()=>{assert.throws(()=>makeNotice({...b,payment_authorized:true}));assert.throws(()=>makeNotice({...b,canonical_url:"https://other.invalid"}));});
