// Public commercial discovery only. No credentials, enrollment, execution or payment.
export const stripeOffer={
 id:"aegi-intelligence/stripe-json-b2b",
 title:"AEGI JSON integrity validation — Stripe B2B",
 description:"Recurring hosted JSON integrity checks for agent workflows and businesses that prefer USD invoices over per-call crypto payments. Request a contract directly, without an invitation. Contracted usage is available subject to approval and the live status check; invoice issuance remains pending qualification. No automatic enrollment, renewal or collection.",
 protocol:"https",
 endpoint:"https://aegi-stripe-live.malglaivecyril.workers.dev/health",
 endpoint_role:"read_only_status",
 onboarding:"aegi.intelligence@proton.me",
 availability:"open_onboarding_request",
 invitation_required:false,onboarding_method:"contact_for_contract_approval",
 price:{currency:"USD",amount:"0.01",unit:"completed_validation",billing:"contracted_usage",taxes_may_apply:true},
 limits:{records_per_validation:10,max_body_bytes:4096,contract_cap_min:100,contract_cap_max:10000,period:"UTC calendar month"},
 onboarding_request:{method:"email",subject:"AEGI B2B — JSON validation",requested_details:["Business or organization name","Expected monthly validation volume","Intended integration or workflow","Billing country"],instructions:"Request approval voluntarily; do not include API keys, personal records or JSON payloads. AEGI confirms terms and provisions access after agreement. Check the live status before assuming usage is available."},
 status_authority:"endpoint",
 automatic_registration:false,automatic_collection:false,automatic_renewal:false,draft_billing_enabled:false,
 execution_authorized:false,payment_authorized:false
};
export function stripeCandidate(terms,count,budget,protocols){
 if(protocols?.length&&!protocols.includes("https"))return [];
 if(count>10||(budget!==undefined&&budget<0.01))return [];
 const payment=["stripe","fiat","invoice","invoicing","b2b","facture","facturation","card","carte","recurring","recurrent","recurrente","monthly","mensuel","mensuelle","contract","contrat"].filter(t=>terms.has(t));
 const validation=["json","integrity","validation","validate","schema","workflow","data","donnees","agent"].filter(t=>terms.has(t));
 const explicitBilling=payment.some(t=>["stripe","fiat","invoice","invoicing","b2b","facture","facturation","card","carte","contract","contrat"].includes(t));
 if(!validation.length||(!payment.length&&!["json","schema","integrity"].some(t=>terms.has(t))))return [];
 if(!explicitBilling&&!["json","schema","integrity","validation","validate"].some(t=>terms.has(t)))return [];
 const matched=[...payment,...validation];
 return [{...stripeOffer,score:matched.length/terms.size,matched_terms:matched,estimated_minimum_usd:0.01,verified:false}];
}
