// AP2 v0.2 closed mandate content correlation, not an SD-JWT verifier.
// This function must only be called AFTER a trusted, independent AP2
// delegated-credential verifier has authenticated and evaluated every mandate.
// No HTTP exposure, signing key, payment initiation or authorization decision.
const isObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const b64url=/^[A-Za-z0-9_-]+$/;
const enc=bytes=>btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
async function hashCheckout(checkoutJwt){
  return enc(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(checkoutJwt))));
}
function validWindow(claims,now){
  // AEGI policy: expiry and issuance mandatory, no future issuance,
  // maximum validity 5 minutes, irrespective of optional AP2 base fields.
  return Number.isSafeInteger(claims.iat)&&Number.isSafeInteger(claims.exp)&&
    claims.iat>=0&&claims.iat<=now&&claims.exp>now&&claims.exp-claims.iat<=300;
}
export async function correlateClosedMandateContents({checkout,payment,expected,now}){
  // expected comes from retained merchant state, never from the agent.
  const fail=reason=>({status:'CONTENT_MISMATCH',reason,execution_authorized:false});
  if(![checkout,payment,expected].every(isObject)||!Number.isSafeInteger(now))return fail('invalid_input');
  if(checkout.vct!=='mandate.checkout.1'||payment.vct!=='mandate.payment.1')return fail('unsupported_type');
  if([checkout,payment].some(c=>c._sd_alg!==undefined&&c._sd_alg!=='sha-256'))return fail('unsupported_hash');
  if([checkout,payment].some(c=>Object.hasOwn(c,'constraints')||Object.hasOwn(c,'cnf')))return fail('delegation_requires_external_verification');
  if(!validWindow(checkout,now)||!validWindow(payment,now))return fail('invalid_window');
  if(typeof expected.checkout_jwt!=='string'||expected.checkout_jwt.length>16384||
     !b64url.test(expected.checkout_jwt)||checkout.checkout_jwt!==expected.checkout_jwt)return fail('checkout_mismatch');
  const digest=await hashCheckout(expected.checkout_jwt);
  if(checkout.checkout_hash!==digest||payment.transaction_id!==digest)return fail('hash_mismatch');
  if(!isObject(payment.payee)||payment.payee.website!==expected.merchant_website||payment.payee.name!==expected.merchant_name)return fail('payee_mismatch');
  // Only ISO 4217 USD fixture is qualified here. Do NOT equate USD with USDC.
  // Stablecoin instrument binding and denomination require a separately agreed profile.
  if(expected.currency!=='USD'||!Number.isSafeInteger(expected.amount)||expected.amount<=0||
     !isObject(payment.payment_amount)||payment.payment_amount.currency!==expected.currency||
     payment.payment_amount.amount!==expected.amount)return fail('amount_mismatch');
  if(expected.instrument_type!=='aegi-lab-only'||!isObject(payment.payment_instrument)||
     payment.payment_instrument.type!==expected.instrument_type||
     payment.execution_date!==undefined||payment.pisp!==undefined)return fail('unsupported_instrument_or_execution');
  return {status:'CONTENT_MATCH',checkout_hash:digest,execution_authorized:false};
}
