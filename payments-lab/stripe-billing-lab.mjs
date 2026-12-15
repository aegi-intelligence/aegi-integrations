// Offline, sandbox-only invoice preview builder. No API calls or credentials.
const routes = Object.freeze({"/validate-json":"JSON integrity checks","/verify-transfer":"USDC transfer verifications"});
const idPattern=/^[A-Za-z0-9_-]{1,128}$/;
const monthPattern=/^\d{4}-(0[1-9]|1[0-2])$/;
const validId=x=>typeof x==="string"&&idPattern.test(x);
// Events must originate from a future authenticated, durable server-side ledger;
// never accept user-supplied events or use this as an authorization gate.
export function buildSandboxPreview({livemode,customerRef,month,events}) {
 if(livemode!==false||!validId(customerRef)||typeof month!=="string"||!monthPattern.test(month)||!Array.isArray(events)||events.length>100000)
   throw new Error("invalid sandbox batch");
 const seen=new Map(), counts=new Map();
 for(const event of events){
   if(!event||event.livemode!==false||event.customerRef!==customerRef||event.month!==month||
     !validId(event.id)||!Object.hasOwn(routes,event.route)||event.billingChannel!=="stripe"||
     event.executionState!=="completed"||event.billable!==true) throw new Error("unqualified usage event");
   if(seen.has(event.id)){
     if(seen.get(event.id)!==event.route)throw new Error("conflicting duplicate");
     continue;
   }
   seen.set(event.id,event.route);
   counts.set(event.route,(counts.get(event.route)||0)+1);
 }
 const invoice_items=Object.keys(routes).filter(route=>counts.has(route)).map(route=>({
   description:"AEGI sandbox "+month+" — "+routes[route],
   currency:"usd",unit_amount:1,quantity:counts.get(route)
 }));
 return {count:seen.size,total_minor:seen.size,preview:{currency:"usd",invoice_items}};
}
