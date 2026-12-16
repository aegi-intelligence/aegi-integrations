// Public commercial discovery only. No credentials, enrollment, execution or payment.
const origin="https://aegi-stripe-live.malglaivecyril.workers.dev";
export const stripeOffer={
 id:"aegi-intelligence/stripe-json-b2b",
 title:"AEGI JSON integrity validation — Stripe B2B",
 description:"Hosted JSON integrity checks for businesses and agent workflows using USD billing instead of a crypto wallet. Self-service Stripe Checkout is supported without an invitation; check the live status, select a bounded monthly cap and explicitly accept the payer mandate. When collection is enabled, eligible authorized usage is collected automatically at monthly close (minimum USD 0.50); no automatic renewal.",
 protocol:"https",
 endpoint:"https://aegi-stripe-live.malglaivecyril.workers.dev/health",
 endpoint_role:"read_only_status",
 onboarding:"aegi.intelligence@proton.me",
 availability:"check_live_status",
 invitation_required:false,onboarding_method:"stripe_checkout_setup_if_enabled",
 price:{currency:"USD",amount:"0.01",unit:"completed_validation",billing:"contracted_usage",taxes_may_apply:true},
 limits:{records_per_validation:10,max_body_bytes:4096,contract_cap_min:100,contract_cap_max:10000,period:"UTC calendar month"},
 onboarding_steps:{status:{method:"GET",url:origin+"/health",required_field:"checkout_enabled",required_value:true},terms:{method:"GET",url:origin+"/v1/contract-terms"},prepare:{method:"POST",url:origin+"/v1/enrollment/prepare",json_example:{terms_version:"aegi-b2b-v2-proposal",cap:100}},setup:{method:"POST",url:origin+"/v1/enrollment/setup",authentication:"private caller-generated Bearer token (32–256 URL-safe characters; generate securely and keep secret)",json_example:{terms_version:"aegi-b2b-v2-proposal",cap:100}},complete:"Open the returned Stripe Checkout URL for explicit payer consent; no charge at setup.",confirm:{method:"POST",url:origin+"/v1/enrollment/setup-status",authentication:"same private Bearer token",json_fields:["terms_version","cap","session"]},execute:{method:"POST",url_template:origin+"/v1/customers/{customer}/{period}/validate-json",authentication:"same private Bearer token",idempotency_key:"private random 32-byte lowercase hex; reuse for identical retry"},support:"Contact AEGI only if assistance is needed."},
 status_authority:"endpoint",
 automatic_registration_supported:true,automatic_collection_supported:true,automatic_renewal:false,readiness:"read status endpoint; configuration is not evidence of payment",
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
