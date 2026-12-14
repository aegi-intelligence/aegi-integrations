import test from "node:test";
import assert from "node:assert/strict";
import {telegramWebhook,webhookSecret} from "./telegram-gateway.mjs";
const token="9206655290:synthetic_not_real";
const canonical="https://aegi-integrations.malglaivecyril.workers.dev/.well-known/aegi-beacon.json";
const signal={id:"urn:aegi:beacon:commercial:1",version:"0.1.0",canonical_url:canonical,discovery_free:true,payment_authorized:false};
const good={update_id:1,message:{chat:{id:9098859555,type:"private"},from:{id:9098859555,is_bot:true,username:"AEGI_Beacon_Test_bot"},text:"/beacon"}};
const secret=await webhookSecret(token);
function request(body=good,auth=secret,method="POST"){return new Request("https://example.test/telegram/beacon/webhook",{method,headers:{"X-Telegram-Bot-Api-Secret-Token":auth},...(method==="POST"?{body:JSON.stringify(body)}:{})});}
function fixture(){
 const keys=new Set(),sent=[];
 const env={BEACON_TELEGRAM_BOT_TOKEN:token,AEGI_ENABLE_MAINNET_SETTLEMENT:"1",AEGI_PAYMENT_JOURNAL:{getByName(name){assert.equal(name,"beacon-telegram-pilot-v1");return {async fetch(r){const k=await r.text();if(keys.has(k))return new Response(null,{status:409});keys.add(k);return new Response(null,{status:201});}}}}};
 const fetcher=async(url,opts)=>{assert.equal(url,"https://api.telegram.org/bot"+token+"/sendMessage");sent.push(JSON.parse(opts.body));return Response.json({ok:true});};
 return {env,sent,keys,fetcher};
}
test("method, secret, configuration and preview gates fail closed",async()=>{const f=fixture();assert.equal((await telegramWebhook(request(good,secret,"GET"),f.env,signal,f.fetcher)).status,405);assert.equal((await telegramWebhook(request(good,"a".repeat(64)),f.env,signal,f.fetcher)).status,401);assert.equal((await telegramWebhook(request(),{...f.env,AEGI_ENABLE_MAINNET_SETTLEMENT:"0"},signal,f.fetcher)).status,503);assert.equal(f.sent.length,0);});
test("only explicit private request from test partner is eligible",async()=>{const f=fixture();for(const m of [{...good.message,text:"hello"},{...good.message,from:{...good.message.from,id:1}},{...good.message,chat:{...good.message.chat,type:"group"}}])assert.equal((await telegramWebhook(request({...good,message:m}),f.env,signal,f.fetcher)).status,200);assert.equal(f.keys.size,0);assert.equal(f.sent.length,0);});
test("one reply per signal version with no paid broadcast or checkout",async()=>{const f=fixture();assert.equal((await telegramWebhook(request(),f.env,signal,f.fetcher)).status,200);assert.equal((await telegramWebhook(request({...good,update_id:2}),f.env,signal,f.fetcher)).status,200);assert.equal(f.sent.length,1);assert.equal(f.sent[0].chat_id,"@AEGI_Beacon_Test_bot");assert.equal(f.sent[0].allow_paid_broadcast,false);assert.match(f.sent[0].text,/aegi-beacon.json/);assert.doesNotMatch(f.sent[0].text,/PAYMENT-SIGNATURE|0\.01/);});
test("uncertain delivery is not retried",async()=>{const f=fixture();let calls=0;const fail=async()=>{calls++;throw Error("synthetic");};assert.equal((await telegramWebhook(request(),f.env,signal,fail)).status,200);assert.equal((await telegramWebhook(request(),f.env,signal,fail)).status,200);assert.equal(calls,1);});
