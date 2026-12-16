// Checkout setup acquisition. No charge is created by this module.
export async function acquireSetup({apiKey,subject,proposalDigest,cap,period,successUrl,cancelUrl,fetcher=fetch}){
 if(!/^rk_live_[A-Za-z0-9_]{8,256}$/.test(apiKey??"")||! /^[a-f0-9]{64}$/.test(subject??"")||! /^[a-f0-9]{64}$/.test(proposalDigest??"")||!Number.isInteger(cap)||cap<100||cap>10000||period!==new Date().toISOString().slice(0,7))throw Error("invalid acquisition");
 const origin="https://aegi-stripe-live.malglaivecyril.workers.dev";
 if(successUrl!==origin+"/enrollment/complete"||cancelUrl!==origin+"/enrollment/cancel")throw Error("invalid return URL");
 const call=async(path,params,idempotency)=>{const response=await fetcher("https://api.stripe.com/v1/"+path,{method:params?"POST":"GET",redirect:"error",headers:{Authorization:"Bearer "+apiKey,...(params?{"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":idempotency}:{})},...(params?{body:new URLSearchParams(params)}:{}),signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error("Stripe acquisition unavailable");return response.json();};
 const account=await call("account");if(account.id!=="acct_1Ulr2KCedOwulQvi"||account.charges_enabled!==true)throw Error("wrong account");
 const metadata={"metadata[aegi_subject]":subject,"metadata[aegi_proposal]":proposalDigest,"metadata[aegi_period]":period,"metadata[aegi_cap]":String(cap)};
 const customer=await call("customers",metadata,"aegi-consent-customer-"+subject+"-"+period);
 if(customer.livemode!==true||!/^cus_[A-Za-z0-9]+$/.test(customer.id??""))throw Error("invalid customer");
 const session=await call("checkout/sessions",{...metadata,mode:"setup",customer:customer.id,currency:"usd","payment_method_types[0]":"card",success_url:successUrl,cancel_url:cancelUrl,"custom_text[submit][message]":"Authorize saving a payment method for AEGI B2B. No charge now. Separate spending authority is required."},"aegi-consent-setup-"+proposalDigest+"-"+subject);
 if(session.livemode!==true||session.customer!==customer.id||session.mode!=="setup"||!/^cs_live_[A-Za-z0-9]+$/.test(session.id??"")||new URL(session.url).origin!=="https://checkout.stripe.com")throw Error("invalid session");
 return {customer:customer.id,session:session.id,url:session.url,payment_authorized:false,spending_authority_verified:false};
}
