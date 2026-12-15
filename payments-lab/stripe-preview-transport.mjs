// Sandbox-only transport for Stripe invoice previews. Never finalizes or collects.
// Do not expose this function publicly or pass user-supplied credentials/usage.
const endpoint="https://api.stripe.com/v1/invoices/create_preview";
const labels=new Set(["JSON integrity checks","USDC transfer verifications"]);
export class StripeSandboxDiagnostic extends Error {
 constructor(code,httpStatus){super(code);this.code=code;this.httpStatus=httpStatus;}
}
export async function previewSandboxStripe({livemode,apiKey,customerId,aggregation,transport=fetch}){
 if(livemode!==false||typeof apiKey!=="string"||! /^(sk|rk)_test_[A-Za-z0-9_]{8,256}$/.test(apiKey)||
 typeof customerId!=="string"||!/^cus_[A-Za-z0-9]{1,128}$/.test(customerId))throw new StripeSandboxDiagnostic("stripe_test_configuration_invalid");
 const p=aggregation?.preview,items=p?.invoice_items;
 if(p?.currency!=="usd"||!Array.isArray(items)||items.length<1||items.length>2)throw Error("invalid preview aggregate");
 const body=new URLSearchParams({currency:"usd",customer:customerId,"automatic_tax[enabled]":"false"});
 let count=0;const seen=new Set();
 for(const [i,item] of items.entries()){
  const m=typeof item.description==="string"&&item.description.match(/^AEGI sandbox \d{4}-(0[1-9]|1[0-2]) — (.+)$/u);
  if(!m||!labels.has(m[2])||seen.has(m[2])||item.currency!=="usd"||item.unit_amount!==1||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>100000)throw Error("invalid sandbox invoice item");
  seen.add(m[2]);count+=item.quantity;
  for(const k of ["description","currency","unit_amount","quantity"])body.set("invoice_items["+i+"]["+k+"]",String(item[k]));
 }
 if(count>100000||count!==aggregation.count||count!==aggregation.total_minor)throw Error("aggregate mismatch");
 // Workers with compatibility dates before 2026-12-22 can reject redirect:"error"
 // before sending a request. Manual mode never follows redirects or forwards credentials.
 let response;
 try{response=await transport(endpoint,{method:"POST",headers:{Authorization:"Bearer "+apiKey,"Content-Type":"application/x-www-form-urlencoded"},body,redirect:"manual",signal:AbortSignal.timeout(10000)});}
 catch{throw new StripeSandboxDiagnostic("stripe_transport_failed");}
 if(!response.ok)throw new StripeSandboxDiagnostic("stripe_http_rejected",response.status);
 let result;try{result=await response.json();}catch{throw new StripeSandboxDiagnostic("stripe_response_invalid");}
 if(result.object!=="invoice"||result.livemode!==false||result.status!=="draft"||result.customer!==customerId||
 result.currency!=="usd"||result.total!==count||result.subtotal!==count||result.amount_paid!==0||
 result.attempted!==false||result.status_transitions?.finalized_at!==null||result.lines?.has_more!==false||
 !Array.isArray(result.lines.data)||result.lines.data.length!==items.length)throw new StripeSandboxDiagnostic("stripe_reconciliation_failed");
 for(const item of items){
  const matches=result.lines.data.filter(line=>line.description===item.description&&line.quantity===item.quantity&&line.amount===item.quantity&&line.currency==="usd"&&line.livemode===false);
  if(matches.length!==1)throw new StripeSandboxDiagnostic("stripe_line_mismatch");
 }
 return {id:result.id,livemode:false,total_minor:count,currency:"usd",amount_paid:0,finalized:false};
}
