// Checkout setup acquisition. No charge is created by this module.
export async function acquireSetup({apiKey,subject,proposalDigest,cap,period,successUrl,cancelUrl,fetcher=(...args)=>globalThis.fetch(...args)}){
 if(!/^rk_live_[A-Za-z0-9_]{8,256}$/.test(apiKey??"")||! /^[a-f0-9]{64}$/.test(subject??"")||! /^[a-f0-9]{64}$/.test(proposalDigest??"")||!Number.isInteger(cap)||cap<100||cap>10000||period!==new Date().toISOString().slice(0,7))throw Error("invalid acquisition");
 const origin="https://aegi-stripe-live.malglaivecyril.workers.dev";
 if(successUrl!==origin+"/enrollment/complete"||cancelUrl!==origin+"/enrollment/cancel")throw Error("invalid return URL");
 const call=async(path,params,idempotency)=>{const response=await fetcher("https://api.stripe.com/v1/"+path,{method:params?"POST":"GET",redirect:"manual",headers:{Authorization:"Bearer "+apiKey,...(params?{"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":idempotency}:{})},...(params?{body:new URLSearchParams(params)}:{}),signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error("Stripe acquisition unavailable");return response.json();};
 const account=await call("account");if(account.id!=="acct_1Ulr2KCedOwulQvi"||account.charges_enabled!==true)throw Error("wrong account");
 const metadata={"metadata[aegi_subject]":subject,"metadata[aegi_proposal]":proposalDigest,"metadata[aegi_period]":period,"metadata[aegi_cap]":String(cap)};
 const customer=await call("customers",metadata,"aegi-consent-customer-"+subject+"-"+period);
 if(customer.livemode!==true||!/^cus_[A-Za-z0-9]+$/.test(customer.id??""))throw Error("invalid customer");
 const session=await call("checkout/sessions",{...metadata,mode:"setup",customer:customer.id,currency:"usd","allowed_payment_method_types[0]":"card",success_url:successUrl,cancel_url:cancelUrl,"consent_collection[terms_of_service]":"required","custom_text[submit][message]":`AEGI JSON validation: USD 0.01 per completed validation, maximum USD ${(cap/100).toFixed(2)} for ${period} UTC. By accepting you authorize off-session collection of actual usage within this limit and confirm authority to use this payment method. No charge now; no automatic renewal.`},"aegi-consent-setup-"+proposalDigest+"-"+subject);
 if(session.livemode!==true||session.customer!==customer.id||session.mode!=="setup"||!/^cs_live_[A-Za-z0-9]+$/.test(session.id??"")||new URL(session.url).origin!=="https://checkout.stripe.com")throw Error("invalid session");
 return {customer:customer.id,session:session.id,url:session.url,payment_authorized:false,spending_authority_verified:false};
}

export async function readCompletedSetup({apiKey,sessionId,subject,proposalDigest,period,cap,fetcher=(...args)=>globalThis.fetch(...args)}){
 if(!/^rk_live_[A-Za-z0-9_]{8,256}$/.test(apiKey??"")||!/^cs_live_[A-Za-z0-9]+$/.test(sessionId??"")||! /^[a-f0-9]{64}$/.test(subject??"")||! /^[a-f0-9]{64}$/.test(proposalDigest??""))throw Error("invalid setup lookup");
 const get=async path=>{const r=await fetcher("https://api.stripe.com/v1/"+path,{headers:{Authorization:"Bearer "+apiKey},redirect:"manual",signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error("setup lookup failed");return r.json();};
 const a=await get("account");if(a.id!=="acct_1Ulr2KCedOwulQvi"||a.charges_enabled!==true)throw Error("wrong account");
 const s=await get("checkout/sessions/"+sessionId);
 if(s.id!==sessionId||s.livemode!==true||s.mode!=="setup"||s.status!=="complete"||s.metadata?.aegi_subject!==subject||s.metadata?.aegi_proposal!==proposalDigest||s.metadata?.aegi_period!==period||s.metadata?.aegi_cap!==String(cap)||!/^cus_[A-Za-z0-9]+$/.test(s.customer??"")||!/^seti_[A-Za-z0-9]+$/.test(s.setup_intent??""))throw Error("session mismatch");
 const i=await get("setup_intents/"+s.setup_intent);
 if(i.id!==s.setup_intent||i.livemode!==true||i.customer!==s.customer||i.status!=="succeeded"||i.usage!=="off_session"||!/^pm_[A-Za-z0-9]+$/.test(i.payment_method??""))throw Error("setup not authorized");
 const p=await get("payment_methods/"+i.payment_method);
 if(p.id!==i.payment_method||p.livemode!==true||p.customer!==s.customer)throw Error("payment method mismatch");
 return {customer:s.customer,setupIntent:i.id,paymentMethod:p.id,subject,proposalDigest,period,cap,paymentMethodAuthorized:true,termsAccepted:s.consent?.terms_of_service==="accepted",spendingAuthorityVerified:false};
}
