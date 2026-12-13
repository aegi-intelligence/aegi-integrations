// One bounded, explicitly synthetic qualification in a separate Durable Object.
// Not a commercial API. Never attach this fixture to the regular pilot ledger.
import {createSandboxJsonBridge} from "./stripe-json-bridge.mjs";
import {createDraftBilling} from "./stripe-draft-billing.mjs";
import {verifySandboxWebhook,createWebhookReconciler} from "./stripe-sandbox-webhook.mjs";
const customerRef="qualification-fixture-v1",month="2026-11";
const period=Object.freeze({livemode:false,customerRef,month});
const fixtureClock=()=>new Date("2026-11-15T12:00:00Z");
export function createQualification({sql,ledger,apiKey,customerId,adminDigest,validateJson,transport=fetch}){
 const bill=createDraftBilling({sql,ledger,apiKey,customerId,livemode:false,transport});
 const process=createWebhookReconciler({sql,bill,customerRef});
 const count=()=>ledger.completedEvents(period).length;
 return {
  async seed(token,batch){
   if(!Number.isInteger(batch)||batch<0||batch>9)throw Error("invalid fixture batch");
   const execute=createSandboxJsonBridge({livemode:false,customerRef,tokenDigest:adminDigest,ledger,validateJson,clock:fixtureClock});
   for(let i=batch*10;i<batch*10+10;i++){
    const result=await execute({token,key:(i+1).toString(16).padStart(64,"0"),raw:JSON.stringify({records:[{id:"synthetic-qualification-"+i}],requiredFields:["id"]}),channel:"stripe",paymentProofPresent:false});
    if(result.status!==200||!(result.body.status==="PASS"||(result.body.status==="already_completed"&&result.body.verdict?.status==="PASS")))throw Error("fixture validation failed");
   }
   return {livemode:false,synthetic:true,count:count()};
  },
  async run(action){
   if(!["draft","finalize","reconcile"].includes(action)||count()!==100)throw Error("incomplete qualification fixture");
   const result=await bill(period,action);
   if(result.total_minor!==100)throw Error("fixture amount mismatch");
   const events=sql.exec("SELECT event_id,event_type,observed_status FROM stripe_sandbox_webhook_event WHERE invoice_id=? ORDER BY event_id",result.invoice_id).toArray();
   return {...result,synthetic:true,count:count(),events};
  },
  async webhook(request,secret){
   const event=await verifySandboxWebhook(request,secret);
   return process(event);
  },
  status(){return {livemode:false,synthetic:true,count:count()};}
 };
}
