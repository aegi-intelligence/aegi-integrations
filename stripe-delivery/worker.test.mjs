import test from "node:test";
import assert from "node:assert/strict";
import {createHandler,isPaidOrder,verifySignature} from "./worker.mjs";
const id="cs_test_abcdefghijklmnopqrstuv";
const env={DELIVERY_ENABLED:"1",DELIVERY_MODE:"test",STRIPE_READ_KEY:"rk_test_synthetic",STRIPE_WEBHOOK_SECRET:"whsec_synthetic",STRIPE_LINK_ID:"plink_test",STRIPE_PRICE_ID:"price_test",ARTIFACTS:{head:async()=>({}),get:async()=>({body:"synthetic zip"})},ORDERS:{put:async()=>{}}};
const session={object:"checkout.session",id,livemode:false,mode:"payment",status:"complete",payment_status:"paid",payment_link:"plink_test",currency:"usd",amount_subtotal:4900,amount_total:4900,payment_intent:{status:"succeeded",currency:"usd",amount_received:4900,latest_charge:{paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false}}};
const items={has_more:false,data:[{quantity:1,price:{id:"price_test"},amount_subtotal:4900}]};
const make=(s=session,i=items)=>createHandler(async url=>Response.json(url.includes("/line_items")?i:s));
const download=()=>new Request("https://example.test/download?session_id="+id);
test("paid matching session qualifies",()=>assert.equal(isPaidOrder(session,items,env),true));
test("wrong link, price, amount, mode, unpaid, refunded or disputed never qualify",()=>{
 for(const patch of [{payment_link:"plink_other"},{amount_subtotal:1},{livemode:true},{payment_status:"unpaid"},{mode:"subscription"},{payment_intent:{...session.payment_intent,latest_charge:{...session.payment_intent.latest_charge,amount_refunded:1}}},{payment_intent:{...session.payment_intent,latest_charge:{...session.payment_intent.latest_charge,disputed:true}}}])assert.equal(isPaidOrder({...session,...patch},items,env),false);
 assert.equal(isPaidOrder(session,{...items,data:[{...items.data[0],price:{id:"price_other"}}]},env),false);
});
test("disabled fails closed; paid download works; wrong or unpaid denied",async()=>{
 assert.equal((await make().fetch(download(),{...env,DELIVERY_ENABLED:"0"})).status,503);
 assert.equal((await make().fetch(download(),env)).status,200);
 assert.equal((await make({...session,payment_status:"unpaid"}).fetch(download(),env)).status,403);
 assert.equal((await make().fetch(download(),{...env,ARTIFACTS:{get:async()=>null}})).status,503);
});
async function signed(raw,time=Math.floor(Date.now()/1000)){
 const encoder=new TextEncoder(),key=await crypto.subtle.importKey("raw",encoder.encode(env.STRIPE_WEBHOOK_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const mac=await crypto.subtle.sign("HMAC",key,encoder.encode(time+"."+raw));
 return "t="+time+",v1="+Array.from(new Uint8Array(mac),b=>b.toString(16).padStart(2,"0")).join("");
}
test("webhook rejects invalid and stale signatures",async()=>{
 const raw="{}",sig=await signed(raw,Math.floor(Date.now()/1000)-301);
 assert.equal(await verifySignature(raw,sig,env.STRIPE_WEBHOOK_SECRET),false);
 assert.equal((await make().fetch(new Request("https://example.test/webhook",{method:"POST",body:raw,headers:{"Stripe-Signature":"bad"}}),env)).status,400);
});
test("webhook and redirect record the same non-PII order key",async()=>{
 const keys=[],e={...env,ORDERS:{put:async(k)=>keys.push(k)}};
 const raw=JSON.stringify({type:"checkout.session.completed",livemode:false,data:{object:session}});
 const req=new Request("https://example.test/webhook",{method:"POST",body:raw,headers:{"Stripe-Signature":await signed(raw)}});
 assert.equal((await make().fetch(req,e)).status,200);
 assert.equal((await make().fetch(download(),e)).status,200);
 assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);assert.ok(!keys[0].includes(id));
});

test("sandbox and live use distinct artifact keys and filenames",async()=>{
 const keys=[];const a={head:async k=>{keys.push(k);return {}},get:async k=>{keys.push(k);return {body:"synthetic zip"}}};
 const r=await make().fetch(download(),{...env,ARTIFACTS:a});
 assert.equal(r.status,200);assert.equal(r.headers.get("Content-Disposition"),'attachment; filename="AEGI-TEST-FIXTURE.zip"');
 const liveId="cs_live_abcdefghijklmnopqrstuv";const liveSession={...session,id:liveId,livemode:true};
 const live=await make(liveSession).fetch(new Request("https://example.test/download?session_id="+liveId),{...env,DELIVERY_MODE:"live",STRIPE_READ_KEY_LIVE:"rk_live_synthetic",STRIPE_WEBHOOK_SECRET_LIVE:"whsec_liveSynthetic",STRIPE_LINK_ID_LIVE:"plink_test",STRIPE_PRICE_ID_LIVE:"price_test",ARTIFACTS:a});
 assert.equal(live.status,200);assert.equal(live.headers.get("Content-Disposition"),'attachment; filename="AEGI-Workflow-Guard-v1.0.zip"');
 assert.deepEqual(keys,["workflow-guard-test-fixture.zip","workflow-guard-v1.0.zip"]);
});

test("sandbox dependency diagnostics omit secrets and live errors remain generic",async()=>{
 const denied=createHandler(async()=>Response.json({error:{message:"secret upstream details"}},{status:403}));
 const r=await denied.fetch(download(),env);assert.equal(r.status,503);const b=await r.json();assert.equal(b.diagnostic,"stripe_session");assert.equal(b.upstream_status,403);assert.ok(!JSON.stringify(b).includes("secret upstream"));
 const itemsDenied=createHandler(async u=>u.includes("/line_items")?new Response("",{status:403}):Response.json(session));
 assert.equal((await (await itemsDenied.fetch(download(),env)).json()).diagnostic,"stripe_items");
 const badR2={...env,ORDERS:{put:async()=>{throw Error("private detail");}}};
 assert.equal((await (await make().fetch(download(),badR2)).json()).diagnostic,"order_record");
 const liveId="cs_live_abcdefghijklmnopqrstuv";const live=await denied.fetch(new Request("https://example.test/download?session_id="+liveId),{...env,DELIVERY_MODE:"live",STRIPE_READ_KEY_LIVE:"rk_live_synthetic",STRIPE_WEBHOOK_SECRET_LIVE:"whsec_liveSynthetic",STRIPE_LINK_ID_LIVE:"plink_test",STRIPE_PRICE_ID_LIVE:"price_test"});assert.equal(live.status,503);assert.equal((await live.json()).diagnostic,undefined);
});

test("Cloudflare-compatible manual redirects never forward authorization",async()=>{
 let calls=0;
 const h=createHandler(async(url,opts)=>{calls++;assert.ok(url.startsWith("https://api.stripe.com/v1/"));assert.equal(opts.redirect,"manual");return new Response(null,{status:302,headers:{Location:"https://example.test/never"}});});
 const r=await h.fetch(download(),env);assert.equal(r.status,503);assert.equal(calls,1);const b=await r.json();assert.equal(b.diagnostic,"stripe_session");assert.equal(b.upstream_status,502);
});

test("live configuration uses dedicated credentials, never falls back to test bindings",async()=>{
 const liveBindings={...env,STRIPE_READ_KEY_LIVE:"rk_live_synthetic",STRIPE_WEBHOOK_SECRET_LIVE:"whsec_liveSynthetic",STRIPE_LINK_ID_LIVE:"plink_live",STRIPE_PRICE_ID_LIVE:"price_live"};
 const h=createHandler(async()=>{throw Error("unexpected network call");});
 const health=()=>new Request("https://example.test/health");
 const b=await (await h.fetch(health(),liveBindings)).json();assert.equal(b.mode,"test");assert.equal(b.enabled,true);assert.equal(b.live_configured,true);
 assert.equal((await (await h.fetch(health(),{...env,DELIVERY_MODE:"live",STRIPE_READ_KEY:"rk_live_synthetic"})).json()).enabled,false);
 assert.equal((await h.fetch(download(),{...liveBindings,DELIVERY_MODE:"live"})).status,403);
 const liveId="cs_live_abcdefghijklmnopqrstuv";const s={...session,id:liveId,livemode:true,payment_link:"plink_live"};const i={...items,data:[{...items.data[0],price:{id:"price_live"}}]};
 const paid=createHandler(async(url,opts)=>{assert.equal(opts.headers.Authorization,"Bearer rk_live_synthetic");return Response.json(url.includes("/line_items")?i:s);});
 const res=await paid.fetch(new Request("https://example.test/download?session_id="+liveId),{...liveBindings,DELIVERY_MODE:"live"});assert.equal(res.status,200);assert.equal(res.headers.get("Content-Disposition"),'attachment; filename="AEGI-Workflow-Guard-v1.0.zip"');
});

test("signed thin checkout notification verifies session with Stripe and ignores unrelated or pending payments",async()=>{
 const writes=[],calls=[];
 const e={...env,ORDERS:{put:async(k)=>writes.push(k)}};
 const raw=JSON.stringify({object:"v2.core.event",type:"v1.checkout.session.completed",livemode:false,related_object:{id,type:"checkout.session",url:"https://example.test/never"}});
 const req=async()=>new Request("https://example.test/webhook",{method:"POST",body:raw,headers:{"Stripe-Signature":await signed(raw)}});
 const h=createHandler(async url=>{calls.push(url);assert.ok(url.startsWith("https://api.stripe.com/v1/checkout/sessions/"));return Response.json(url.includes("/line_items")?items:session);});
 assert.equal((await h.fetch(await req(),e)).status,200);assert.equal(calls.length,2);assert.equal(writes.length,1);
 for(const patch of [{payment_link:"plink_other"},{payment_status:"unpaid"}]){
   const r=await make({...session,...patch}).fetch(await req(),e);assert.equal(r.status,200);
 }
 assert.equal(writes.length,1);
 const wrong=raw.replace(id,"cs_live_abcdefghijklmnopqrstuv");
 const bad=new Request("https://example.test/webhook",{method:"POST",body:wrong,headers:{"Stripe-Signature":await signed(wrong)}});
 assert.equal((await h.fetch(bad,e)).status,400);
});

const recoveryEnv={...env,RECOVERY_ENABLED:"1",RECOVERY_OPERATOR_KEY:"a".repeat(64),RECOVERY_TOKEN_KEY:"b".repeat(64)};
const email="synthetic@example.test";
const issue=(key=recoveryEnv.RECOVERY_OPERATOR_KEY,address=email)=>new Request("https://example.test/operator/recovery",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({session_id:id,checkout_email:address})});
const recoveryHandler=(patch={},clock=Date.now)=>createHandler(async url=>Response.json(url.includes("/line_items")?items:{...session,customer_details:{email},...patch}),clock);
test("recovery stays off by default and requires operator authentication",async()=>{
 const h=createHandler(async()=>assert.fail("unauthorized recovery must not call Stripe"));
 assert.equal((await h.fetch(issue(),env)).status,404);
 assert.equal((await h.fetch(issue("c".repeat(64)),recoveryEnv)).status,403);
 assert.equal((await h.fetch(issue(),{...recoveryEnv,RECOVERY_TOKEN_KEY:recoveryEnv.RECOVERY_OPERATOR_KEY})).status,404);
});
test("recovery requires matching checkout email and qualified paid order",async()=>{
 const h=recoveryHandler();
 assert.equal((await h.fetch(issue(undefined,"other@example.test"),recoveryEnv)).status,403);
 assert.equal((await recoveryHandler({payment_status:"unpaid"}).fetch(issue(),recoveryEnv)).status,403);
 assert.equal((await h.fetch(issue(),{...recoveryEnv,ARTIFACTS:{head:async()=>null}})).status,503);
});
test("encrypted recovery token hides session and email, expires, and rechecks payment",async()=>{
 let time=1797300000000;
 const h=recoveryHandler({},()=>time);
 const r=await h.fetch(issue(),recoveryEnv);
 assert.equal(r.status,200);assert.match(r.headers.get("Cache-Control"),/no-store/);
 const data=await r.json();assert.equal(data.expires_in_seconds,86400);
 assert.ok(!JSON.stringify(data).includes(id));assert.ok(!JSON.stringify(data).includes(email));
 assert.match(data.download_path,/^\/download\?token=v1\./);
 const redeem=()=>new Request("https://example.test"+data.download_path);
 const downloaded=await h.fetch(redeem(),recoveryEnv);assert.equal(downloaded.status,200);assert.equal(await downloaded.text(),"synthetic zip");
 const refunded={...session.payment_intent,latest_charge:{...session.payment_intent.latest_charge,refunded:true,amount_refunded:4900}};
 assert.equal((await recoveryHandler({payment_intent:refunded},()=>time).fetch(redeem(),recoveryEnv)).status,403);
 assert.equal((await h.fetch(redeem(),{...recoveryEnv,RECOVERY_TOKEN_KEY:"c".repeat(64)})).status,403);
 const tampered=data.download_path.replace(/(token=v1\.[A-Za-z0-9_-]+\.)([A-Za-z0-9_-])/,(m,a,b)=>a+(b==="A"?"B":"A"));
 assert.equal((await h.fetch(new Request("https://example.test"+tampered),recoveryEnv)).status,403);
 assert.equal((await h.fetch(new Request("https://example.test"+data.download_path+"&session_id="+id),recoveryEnv)).status,403);
 time+=86400000;
 assert.equal((await h.fetch(redeem(),recoveryEnv)).status,403);
});
test("live recovery never inherits sandbox recovery secrets",async()=>{
 const live={...recoveryEnv,DELIVERY_MODE:"live",STRIPE_READ_KEY_LIVE:"rk_live_synthetic",STRIPE_WEBHOOK_SECRET_LIVE:"whsec_liveSynthetic",STRIPE_LINK_ID_LIVE:"plink_live",STRIPE_PRICE_ID_LIVE:"price_live"};
 const h=createHandler(async()=>assert.fail("must not call Stripe"));
 const r=await h.fetch(new Request("https://example.test/health"),live);
 assert.equal((await r.json()).recovery_enabled,false);
 assert.equal((await h.fetch(issue(),live)).status,404);
});

test("Stripe BELL is live-only, verified-order-only, and at most one send across retries",async()=>{
 const liveId="cs_live_abcdefghijklmnopqrstuv";
 const liveSecret="whsec_liveSynthetic";
 const e={...env,DELIVERY_MODE:"live",STRIPE_READ_KEY_LIVE:"rk_live_synthetic",STRIPE_WEBHOOK_SECRET_LIVE:liveSecret,STRIPE_LINK_ID_LIVE:"plink_live",STRIPE_PRICE_ID_LIVE:"price_live",BELL_ENABLED_LIVE:"1",TELEGRAM_BOT_TOKEN:"123456:synthetic",TELEGRAM_CHAT_ID:"123456"};
 const paid={...session,id:liveId,livemode:true,payment_link:"plink_live",customer_details:{email:"private@example.test"}};
 const lineItems={...items,data:[{...items.data[0],price:{id:"price_live"}}]};
 const reservations=new Set(),messages=[];
 e.ORDERS={put:async(k,v,o)=>{if(o?.onlyIf){assert.equal(o.onlyIf.get("If-None-Match"),"*");if(reservations.has(k))return null;reservations.add(k);}return {key:k};}};
 let current=paid,fail=false;
 const h=createHandler(async(url,opts)=>{
  if(url.startsWith("https://api.telegram.org/")){const m=JSON.parse(opts.body);messages.push(m);assert.equal(m.allow_paid_broadcast,false);assert.equal(m.protect_content,true);assert.ok(!m.text.includes(liveId));assert.ok(!m.text.includes("private@example.test"));if(fail)throw Error("synthetic delivery error");return Response.json({ok:true});}
  return Response.json(url.includes("/line_items")?lineItems:current);
 });
 async function event(){const raw=JSON.stringify({type:"v1.checkout.session.completed",livemode:true,related_object:{id:liveId,type:"checkout.session"}});const t=Math.floor(Date.now()/1000),encoder=new TextEncoder(),key=await crypto.subtle.importKey("raw",encoder.encode(liveSecret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const mac=await crypto.subtle.sign("HMAC",key,encoder.encode(t+"."+raw));return new Request("https://example.test/webhook",{method:"POST",body:raw,headers:{"Stripe-Signature":"t="+t+",v1="+Array.from(new Uint8Array(mac),b=>b.toString(16).padStart(2,"0")).join("")}});}
 current={...paid,payment_status:"unpaid"};assert.equal((await h.fetch(await event(),e)).status,200);assert.equal(messages.length,0);
 current=paid;assert.equal((await h.fetch(await event(),{...e,BELL_ENABLED_LIVE:"0"})).status,200);assert.equal(messages.length,0);
 const results=await Promise.all([h.fetch(await event(),e),h.fetch(await event(),e)]);assert.ok(results.every(x=>x.status===200));assert.equal(messages.length,1);assert.equal(reservations.size,1);assert.match(messages[0].text,/49\.00 USD/);
 assert.equal((await h.fetch(await event(),e)).status,200);assert.equal(messages.length,1);
 reservations.clear();fail=true;assert.equal((await h.fetch(await event(),e)).status,200);assert.equal((await h.fetch(await event(),e)).status,200);assert.equal(messages.length,2);
});

test("BELL health diagnostics reveal only booleans and isolate configuration failure",async()=>{
 const live={...env,DELIVERY_MODE:"live",STRIPE_READ_KEY_LIVE:"rk_live_synthetic",STRIPE_WEBHOOK_SECRET_LIVE:"whsec_liveSynthetic",STRIPE_LINK_ID_LIVE:"plink_live",STRIPE_PRICE_ID_LIVE:"price_live",BELL_ENABLED_LIVE:"1",TELEGRAM_BOT_TOKEN:"123456:synthetic",TELEGRAM_CHAT_ID:"123456"};
 const h=createHandler(async()=>assert.fail("health must not call network"));
 for(const [patch,checks] of [[{},[true,true,true]],[{BELL_ENABLED_LIVE:undefined},[false,true,true]],[{TELEGRAM_BOT_TOKEN:"synthetic-invalid"},[true,false,true]],[{TELEGRAM_CHAT_ID:"invalid-synthetic-chat"},[true,true,false]]]){
  const r=await h.fetch(new Request("https://example.test/health"),{...live,...patch});const b=await r.json();
  assert.deepEqual(b.bell_checks,{flag_enabled:checks[0],token_format_valid:checks[1],chat_id_format_valid:checks[2]});
  assert.equal(b.bell_enabled,checks.every(Boolean));assert.equal(b.enabled,true);
  assert.ok(!JSON.stringify(b).includes("synthetic"));
 }
});
