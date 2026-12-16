import {verifyLiveStripeSetup} from "./stripe-enrollment-evidence.mjs";
// Private verifier core. Trusted adapters must independently retrieve evidence.
// No public endpoint, Stripe writes, or acceptance of buyer assertions.
export async function verifyEnrollment({subject,proposal,adapters,now=Date.now()}){
 if(!/^[a-f0-9]{64}$/.test(subject??"")||!proposal||proposal.terms_version!=="aegi-b2b-v2-proposal"||proposal.currency!=="usd"||proposal.unit_minor!==1||!Number.isInteger(proposal.cap)||proposal.cap<100||proposal.cap>10000||proposal.maximum_usage_subtotal_minor!==proposal.cap||proposal.period!==new Date(now).toISOString().slice(0,7))return null;
 try{
  const [contract,mandate,payment]=await Promise.all([adapters.contract(subject),adapters.mandate(subject),adapters.payment(subject)]);
  const records=[contract,mandate,payment];
  if(records.some(x=>!x||x.subject!==subject||x.verified!==true||x.revoked!==false||!Number.isSafeInteger(x.expiresAt)||x.expiresAt<=now))return null;
  if(contract.termsVersion!==proposal.terms_version||contract.period!==proposal.period||contract.cap!==proposal.cap||mandate.currency!=="usd"||mandate.period!==proposal.period||!Number.isSafeInteger(mandate.budgetMinor)||mandate.budgetMinor<proposal.cap||payment.customer!==contract.customer||mandate.customer!==contract.customer||!/^cus_[A-Za-z0-9]+$/.test(contract.customer??"")||payment.account!=="acct_1Ulr2KCedOwulQvi"||payment.livemode!==true||payment.authorized!==true)return null;
  return {subject,contractAccepted:true,spendingAuthority:true,paymentMethodAuthorized:true,revoked:false,expiresAt:Math.min(...records.map(x=>x.expiresAt)),currency:"usd",budgetMinor:mandate.budgetMinor,termsVersion:contract.termsVersion,period:contract.period,cap:contract.cap};
 }catch{return null;}
}

// Contract and mandate records must originate in a trusted registry, not the buyer.
export function liveEvidenceAdapters({registry,apiKey,fetcher}){
 return {
 contract:subject=>registry.contract(subject),
 mandate:subject=>registry.mandate(subject),
 payment:async subject=>{
 const p=await registry.payment(subject);
 if(!p||p.subject!==subject||p.revoked!==false)return null;
 const authorized=await verifyLiveStripeSetup({apiKey,customer:p.customer,setupIntent:p.setupIntent,paymentMethod:p.paymentMethod,fetcher});
 return authorized?{...p,verified:true,authorized:true,account:"acct_1Ulr2KCedOwulQvi",livemode:true}:null;
 }
 };
}
