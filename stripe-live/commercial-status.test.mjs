import test from "node:test";
import assert from "node:assert/strict";
import {commercialHealth,commercialContract,commercialReadiness} from "./commercial-status.mjs";
const checks={admin_digest_valid:true,stripe_key_format_valid:true,account_configured:true,client_registry_valid:true,journal_bound:true};
const flags={AEGI_LIVE_ENABLED:"1",AEGI_AUTONOMOUS_ENROLLMENT:"1",AEGI_CHECKOUT_TERMS_READY:"1"};
const base={version:"aegi-b2b-v2-proposal",usage_cap:{minimum:100,maximum:10000},enrollment:"administrator approval currently required",payment_authorized:false};
test("disabled by default even if binding exists",()=>{
 const h=commercialHealth({},checks);assert.equal(h.status,"onboarding_pending");assert.equal(h.automatic_registration,false);assert.equal(h.collection_enabled,false);assert.equal(h.automatic_collection,false);assert.equal(h.onboarding_method,"contact_for_contract_approval");
});
test("all three flags plus actual configuration enable consistent public onboarding",()=>{
 const h=commercialHealth(flags,checks),c=commercialContract(flags,checks,base);
 for(const k of ["automatic_registration","automatic_collection","checkout_enabled"])assert.equal(h[k],true),assert.equal(c[k],true);
 assert.equal(h.collection_enabled,true);assert.equal(h.status,"open_autonomous_enrollment");assert.equal(h.invitation_required,false);assert.equal(h.automatic_renewal,false);assert.equal(h.draft_enabled,false);
 assert.equal(c.payment_authorized,false);assert.equal(c.enrollment_endpoints.setup,"POST /v1/enrollment/setup");assert.equal(c.usage_cap.maximum,10000);
 assert.equal(h.payment_flow_qualification,"not_established_by_health");
});
test("every missing critical configuration or flag disables new checkout",()=>{
 for(const k of Object.keys(flags)){const env={...flags,[k]:"0"};assert.equal(commercialReadiness(env,checks).checkout_enabled,false);assert.equal(commercialContract(env,checks,base).enrollment_endpoints,undefined);}
 for(const k of ["admin_digest_valid","stripe_key_format_valid","account_configured","journal_bound"]){const c={...checks,[k]:false};assert.equal(commercialReadiness(flags,c).usage_enabled,false);assert.equal(commercialReadiness(flags,c).checkout_enabled,false);}
});
test("existing verified contracts can collect even if new onboarding is unavailable",()=>{
 const h=commercialHealth({...flags,AEGI_CHECKOUT_TERMS_READY:"0"},checks);assert.equal(h.collection_enabled,true);assert.equal(h.automatic_registration,false);assert.equal(h.checkout_enabled,false);assert.equal(h.collection_scope,"verified_payer_mandate_only");
});
