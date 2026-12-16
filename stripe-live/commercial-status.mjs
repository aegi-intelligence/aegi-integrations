// Configuration readiness, not proof of a processed payment or a buyer mandate.
export const contractVersion="aegi-b2b-v2-proposal";
export function commercialReadiness(env,checks){
 const usage=env.AEGI_LIVE_ENABLED==="1"&&checks.admin_digest_valid&&checks.stripe_key_format_valid&&checks.account_configured&&checks.journal_bound;
 const autoEnrollment=usage&&env.AEGI_AUTONOMOUS_ENROLLMENT==="1";
 const checkout=autoEnrollment&&env.AEGI_CHECKOUT_TERMS_READY==="1";
 return {usage_enabled:usage,verified_enrollment_enabled:autoEnrollment,checkout_enabled:checkout,automatic_registration:checkout,automatic_collection:usage,collection_enabled:usage,draft_enabled:usage&&env.AEGI_LIVE_DRAFT_ENABLED==="1"};
}
export function commercialHealth(env,checks){
 const state=commercialReadiness(env,checks);
 return {service:"AEGI JSON integrity validation",currency:"usd",unit_minor:1,
 billing:state.collection_enabled?"B2B authorized usage, automatic collection at monthly close":"B2B contracted usage, manual invoice review",
 automatic_renewal:false,invitation_required:false,
 onboarding_method:state.checkout_enabled?"stripe_checkout_setup":"contact_for_contract_approval",
 onboarding:"aegi.intelligence@proton.me",
 status:state.checkout_enabled?"open_autonomous_enrollment":state.usage_enabled?"open_onboarding_request":"onboarding_pending",
 ...state,collection_scope:"verified_payer_mandate_only",minimum_collection_minor:50,
 payment_flow_qualification:"not_established_by_health",
 configuration_checks:{...checks,live_enabled:env.AEGI_LIVE_ENABLED==="1",autonomous_enrollment_enabled:env.AEGI_AUTONOMOUS_ENROLLMENT==="1",checkout_terms_ready:env.AEGI_CHECKOUT_TERMS_READY==="1"}};
}
export function commercialContract(env,checks,base){
 const state=commercialReadiness(env,checks);
 return {...base,usage_cap:{...base.usage_cap,selected_by:state.checkout_enabled?"customer_with_explicit_acceptance":"customer_subject_to_approval"},
 collection:state.collection_enabled?"automatic monthly collection of eligible verified usage":"not enabled",
 enrollment:state.checkout_enabled?"self-service Stripe Checkout; complete setup and confirm consent before execution":base.enrollment,
 invitation_required:false,automatic_registration:state.automatic_registration,automatic_collection:state.automatic_collection,
 checkout_enabled:state.checkout_enabled,minimum_collection_minor:50,
 ...(state.checkout_enabled?{enrollment_endpoints:{prepare:"POST /v1/enrollment/prepare",setup:"POST /v1/enrollment/setup",setup_status:"POST /v1/enrollment/setup-status",authorization:"Bearer caller-generated secret; retain through setup and validation"}}:{}),
 payment_authorized:false};
}
