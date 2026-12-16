// Fail-closed gate for future autonomous enrollment. Only a server-owned verifier
// may supply evidence. This module never creates customers or charges.
export async function authorizeEnrollment({proposal,subject,verify,now=Date.now()}){
 if(typeof verify!=="function"||typeof subject!=="string"||!subject||!proposal||proposal.currency!=="usd"||proposal.unit_minor!==1||!Number.isInteger(proposal.cap)||proposal.cap<100||proposal.cap>10000||proposal.maximum_usage_subtotal_minor!==proposal.cap||proposal.period!==new Date(now).toISOString().slice(0,7))return false;
 try{
  const evidence=await verify({proposal,subject});
  if(!evidence||evidence.subject!==subject||evidence.contractAccepted!==true||evidence.spendingAuthority!==true||evidence.paymentMethodAuthorized!==true||evidence.revoked!==false||!Number.isSafeInteger(evidence.expiresAt)||evidence.expiresAt<=now||evidence.currency!=="usd"||!Number.isSafeInteger(evidence.budgetMinor)||evidence.budgetMinor<proposal.cap||evidence.termsVersion!==proposal.terms_version||evidence.period!==proposal.period||evidence.cap!==proposal.cap)return false;
  return true;
 }catch{return false;}
}
