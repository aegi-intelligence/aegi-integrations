// Trusted evidence only; never accept buyer-supplied authorization flags.
export async function financialGate({subject,customer,period,cap,verify,now=Date.now()}){
 if(!/^[a-f0-9]{64}$/.test(subject??"")||!/^cus_[A-Za-z0-9]+$/.test(customer??"")||period!==new Date(now).toISOString().slice(0,7)||!Number.isInteger(cap)||cap<100||cap>1000||typeof verify!=="function")return false;
 try{
 const e=await verify({subject,customer,period,cap});
 return !!e&&e.subject===subject&&e.customer===customer&&e.period===period&&e.cap===cap&&e.account==="acct_1UloKQCnCaV0JdY4"&&e.livemode===false&&e.contractAccepted===true&&e.spendingAuthority===true&&e.paymentMethodAuthorized===true&&e.revoked===false&&Number.isSafeInteger(e.expiresAt)&&e.expiresAt>now&&e.currency==="usd"&&Number.isSafeInteger(e.budgetMinor)&&e.budgetMinor>=cap;
 }catch{return false;}
}
