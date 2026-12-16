// Read-only Stripe evidence adapter; never creates or charges a payment.
export async function verifyStripeSetup({apiKey,customer,setupIntent,paymentMethod,fetcher=fetch}){
 if(!/^(rk|sk)_test_[A-Za-z0-9_]+$/.test(apiKey??"")||!/^cus_[A-Za-z0-9]+$/.test(customer??"")||!/^seti_[A-Za-z0-9]+$/.test(setupIntent??"")||!/^pm_[A-Za-z0-9]+$/.test(paymentMethod??""))return false;
 try{
  const get=async path=>{const r=await fetcher("https://api.stripe.com/v1/"+path,{headers:{Authorization:"Bearer "+apiKey},redirect:"error",signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error("Stripe read failed");return r.json();};
  const account=await get("account");
  if(account.id!=="acct_1UloKQCnCaV0JdY4")return false;
  const [c,s,p]=await Promise.all([get("customers/"+customer),get("setup_intents/"+setupIntent),get("payment_methods/"+paymentMethod)]);
  return c.id===customer&&c.livemode===false&&c.deleted!==true&&s.id===setupIntent&&s.livemode===false&&s.customer===customer&&s.payment_method===paymentMethod&&s.status==="succeeded"&&s.usage==="off_session"&&p.id===paymentMethod&&p.livemode===false&&p.customer===customer;
 }catch{return false;}
}
