// Read-only Stripe evidence adapter; never creates or charges a payment.
export async function verifyStripeSetup({apiKey,customer,setupIntent,paymentMethod,fetcher=(...args)=>globalThis.fetch(...args)}){
 if(!/^(rk|sk)_test_[A-Za-z0-9_]+$/.test(apiKey??"")||!/^cus_[A-Za-z0-9]+$/.test(customer??"")||!/^seti_[A-Za-z0-9]+$/.test(setupIntent??"")||!/^pm_[A-Za-z0-9]+$/.test(paymentMethod??""))return false;
 try{
  const get=async path=>{const resource=path.split("/")[0];const started=Date.now();try{const r=await fetcher("https://api.stripe.com/v1/"+path,{headers:{Authorization:"Bearer "+apiKey},redirect:"error",signal:AbortSignal.timeout(8000)});if(!r.ok){console.log(JSON.stringify({event:"stripe_evidence_read_denied",resource:path.split("/")[0],status:r.status}));throw Error("Stripe read failed");}const data=await r.json();console.log(JSON.stringify({event:"stripe_evidence_read_ok",resource,status:r.status,elapsed_ms:Date.now()-started}));return data;}catch(error){console.log(JSON.stringify({event:"stripe_evidence_transport_error",resource,elapsed_ms:Date.now()-started,error_type:["TimeoutError","AbortError","TypeError","SyntaxError","Error"].includes(error?.name)?error.name:"Other"}));throw error;}};
  const account=await get("account");
  if(account.id!=="acct_1UloKQCnCaV0JdY4"){console.log(JSON.stringify({event:"stripe_evidence_account_mismatch"}));return false;}
  const [c,s,p]=await Promise.all([get("customers/"+customer),get("setup_intents/"+setupIntent),get("payment_methods/"+paymentMethod)]);
  const valid=c.id===customer&&c.livemode===false&&c.deleted!==true&&s.id===setupIntent&&s.livemode===false&&s.customer===customer&&s.payment_method===paymentMethod&&s.status==="succeeded"&&s.usage==="off_session"&&p.id===paymentMethod&&p.livemode===false&&p.customer===customer;
  if(!valid)console.log(JSON.stringify({event:"stripe_evidence_mismatch",customer_match:c.id===customer&&c.livemode===false&&c.deleted!==true,setup_match:s.id===setupIntent&&s.livemode===false&&s.customer===customer&&s.payment_method===paymentMethod,setup_succeeded:s.status==="succeeded",off_session:s.usage==="off_session",payment_method_match:p.id===paymentMethod&&p.livemode===false&&p.customer===customer}));
  return valid;
 }catch{console.log(JSON.stringify({event:"stripe_evidence_read_failed"}));return false;}
}
