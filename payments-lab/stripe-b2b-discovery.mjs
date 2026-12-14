// Public commercial discovery only. No credentials, enrollment, execution or payment.
export const stripeOffer={
 id:"aegi-intelligence/stripe-json-b2b",
 title:"AEGI JSON integrity validation — Stripe B2B",
 description:"Contracted JSON integrity checks, billed in USD without a crypto wallet. Open to inbound B2B enrollment requests without prior invitation; contact AEGI for contract approval and an agreed consumption cap. No automatic enrollment or collection. Billing is not yet activated.",
 protocol:"https",
 endpoint:"https://aegi-stripe-live.malglaivecyril.workers.dev/health",
 endpoint_role:"read_only_status",
 onboarding:"aegi.intelligence@proton.me",
 availability:"open_onboarding_request",
 invitation_required:false,onboarding_method:"contact_for_contract_approval",
 price:{currency:"USD",amount:"0.01",unit:"completed_validation",billing:"contracted_usage",taxes_may_apply:true},
 limits:{records_per_validation:10,max_body_bytes:4096},
 automatic_registration:false,automatic_collection:false,automatic_renewal:false,draft_billing_enabled:false,
 execution_authorized:false,payment_authorized:false
};
export function stripeCandidate(terms,count,budget,protocols){
 if(protocols?.length&&!protocols.includes("https"))return [];
 if(count>10||(budget!==undefined&&budget<0.01))return [];
 const payment=["stripe","fiat","invoice","invoicing","b2b","facture","facturation","card","carte"].filter(t=>terms.has(t));
 const validation=["json","integrity","validation","validate","schema","workflow","data","donnees","agent"].filter(t=>terms.has(t));
 if(!payment.length||!validation.length)return [];
 const matched=[...payment,...validation];
 return [{...stripeOffer,score:matched.length/terms.size,matched_terms:matched,estimated_minimum_usd:0.01,verified:false}];
}
