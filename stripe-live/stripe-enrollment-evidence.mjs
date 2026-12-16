// Read-only live payment evidence. A SetupIntent is not a spending mandate.
export async function verifyLiveStripeSetup({apiKey,customer,setupIntent,paymentMethod,fetcher=(...args)=>globalThis.fetch(...args)}){
 if(!/^rk_live_[A-Za-z0-9_]{8,256}$/.test(apiKey??"")||!/^cus_[A-Za-z0-9]+$/.test(customer??"")||!/^seti_[A-Za-z0-9]+$/.test(setupIntent??"")||!/^pm_[A-Za-z0-9]+$/.test(paymentMethod??""))return false;
 try{
 const get=async path=>{const r=await fetcher("https://api.stripe.com/v1/"+path,{headers:{Authorization:"Bearer "+apiKey},redirect:"manual",signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error("Stripe read denied");return r.json();};
 const a=await get("account");if(a.id!=="acct_1Ulr2KCedOwulQvi"||a.charges_enabled!==true)return false;
 const [c,s,p]=await Promise.all([get("customers/"+customer),get("setup_intents/"+setupIntent),get("payment_methods/"+paymentMethod)]);
 return c.id===customer&&c.livemode===true&&c.deleted!==true&&s.id===setupIntent&&s.livemode===true&&s.customer===customer&&s.payment_method===paymentMethod&&s.status==="succeeded"&&s.usage==="off_session"&&p.id===paymentMethod&&p.livemode===true&&p.customer===customer;
 }catch{return false;}
}
