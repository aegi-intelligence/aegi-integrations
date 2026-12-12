// Local deterministic policy checks. All policy/state/evidence arguments must
// come from the integrating operator's authenticated trusted adapters.
// No network calls, payment execution, signing, or authorization issuance.
export const VERSION = "0.1.0-pilot";
const record = x => x !== null && typeof x === "object" && !Array.isArray(x);
const token = x => typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(x);
const digest = x => typeof x === "string" && /^sha256:[a-f0-9]{64}$/.test(x);
const units = x => typeof x === "string" && /^(0|[1-9][0-9]{0,29})$/.test(x);
const decision = (guard, status, reason) => Object.freeze({
  version: VERSION, guard, status, reason, execution_authorized: false
});
const check = (guard, run) => {
  try { return run((status,reason) => decision(guard,status,reason)); }
  catch { return decision(guard,"INCOMPLETE","invalid_or_unavailable_input"); }
};
const validTime = n => Number.isSafeInteger(n) && n >= 0;
const binding = x => record(x) && token(x.scope) && token(x.operationId) && digest(x.intentDigest);
const sameBinding = (a,b) => a.scope === b.scope && a.operationId === b.operationId && a.intentDigest === b.intentDigest;
const active = (p,now) => validTime(now) && validTime(p.expiresAtMs) && now < p.expiresAtMs;

// All monetary amounts are canonical integer strings in the same asset's base units.
// trustedState.remainingUnits must account for prior commitments. A PASS is advisory;
// the host must atomically reserve budget and operation ID before any payment.
export function paymentGuard(intent, policy, trustedState, nowMs) {
  return check("payment", d => {
    if (!binding(intent) || !binding(policy) || !binding(trustedState) ||
        !token(intent.network) || !token(intent.asset) || !token(intent.beneficiary) ||
        !units(intent.amountUnits) || !units(intent.maxFeeUnits) ||
        !token(policy.network) || !token(policy.asset) || !token(policy.beneficiary) ||
        !units(policy.maxTotalUnits) || !units(trustedState.remainingUnits) ||
        !token(trustedState.network) || !token(trustedState.asset) ||
        !validTime(nowMs) || !validTime(policy.expiresAtMs) ||
        !validTime(trustedState.validUntilMs) ||
        !["new","reserved","paid","uncertain","rejected"].includes(trustedState.operationStatus))
      return d("INCOMPLETE","missing_or_invalid_trusted_inputs");
    if (!sameBinding(intent,policy) || !sameBinding(intent,trustedState))
      return d("FAIL","operation_binding_mismatch");
    if (!active(policy,nowMs)) return d("FAIL","mandate_expired");
    if (nowMs >= trustedState.validUntilMs) return d("INCOMPLETE","stale_budget_state");
    if (intent.network !== policy.network || intent.asset !== policy.asset ||
        intent.beneficiary !== policy.beneficiary) return d("FAIL","payment_destination_or_asset_mismatch");
    if (intent.network !== trustedState.network || intent.asset !== trustedState.asset)
      return d("INCOMPLETE","budget_asset_mismatch");
    if (trustedState.operationStatus !== "new")
      return d("FAIL","operation_not_new_reconcile_before_retry");
    const amount = BigInt(intent.amountUnits), total = amount + BigInt(intent.maxFeeUnits);
    if (amount === 0n) return d("FAIL","nonpositive_amount");
    if (total > BigInt(policy.maxTotalUnits)) return d("FAIL","mandate_limit_exceeded");
    if (total > BigInt(trustedState.remainingUnits)) return d("FAIL","budget_exceeded");
    return d("PASS","preflight_checks_passed_atomic_reservation_still_required");
  });
}

// intentDigest must be computed from the actual immutable command by the host,
// not copied from an untrusted request. The policy must bind the exact command.
export function executionGuard(intent, policy, nowMs) {
  return check("execution", d => {
    if (!binding(intent) || !binding(policy) || !token(intent.action) || !token(intent.target) ||
        !token(policy.action) || !token(policy.target) ||
        !validTime(nowMs) || !validTime(policy.expiresAtMs))
      return d("INCOMPLETE","missing_or_invalid_trusted_inputs");
    if (!sameBinding(intent,policy)) return d("FAIL","operation_binding_mismatch");
    if (!active(policy,nowMs)) return d("FAIL","mandate_expired");
    if (intent.action !== policy.action || intent.target !== policy.target)
      return d("FAIL","action_or_target_not_approved");
    return d("PASS","exact_command_policy_match");
  });
}

// Only an authenticated verifier/settlement adapter may produce trustedEvidence.
// This comparison does not authenticate receipts, query a chain, or prove finality itself.
export function proofGuard(expected, trustedEvidence) {
  return check("proof", d => {
    if (!binding(expected) || !binding(trustedEvidence) || !digest(expected.resultDigest) ||
        !token(expected.source) || !token(trustedEvidence.source))
      return d("INCOMPLETE","missing_or_invalid_trusted_evidence");
    if (!sameBinding(expected,trustedEvidence) || expected.source !== trustedEvidence.source)
      return d("FAIL","proof_binding_or_source_mismatch");
    if (trustedEvidence.status === "failed") return d("FAIL","operation_failed");
    if (trustedEvidence.status !== "confirmed" || trustedEvidence.final !== true ||
        !digest(trustedEvidence.resultDigest))
      return d("INCOMPLETE","proof_not_final_or_unavailable");
    if (expected.resultDigest !== trustedEvidence.resultDigest)
      return d("FAIL","result_mismatch");
    return d("PASS","verified_evidence_matches_expected_result");
  });
}

// The host must still enforce authorization, atomic reservations and recovery.
// Invalid or unknown statuses are never treated as a PASS.
export function allPassed(...results) {
  return results.length > 0 && results.every(r => record(r) && r.version === VERSION &&
    ["payment","execution","proof"].includes(r.guard) && r.status === "PASS" &&
    r.execution_authorized === false);
}
