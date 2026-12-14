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
