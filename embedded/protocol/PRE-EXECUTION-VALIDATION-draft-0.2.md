# Pre-execution validation contract — draft 0.2 (candidate)

Vendor-neutral experimental contract; not an adopted standard, not a payment protocol, not a live endpoint.

## Wire binding

The caller retains the exact UTF-8 bytes of the validated request. Compute SHA-256 of those bytes and encode as 64 lowercase hex characters (request_sha256). Do not reserialize to compute this digest. A validator must parse and validate those exact bytes and bind its result to that digest. Request metadata includes contract_version ("0.2"), request_id, policy_id, policy_version, action_type and deadline_ms; the caller sets policy and absolute deadline locally. Implementations must reject ambiguous JSON (including duplicate member names), invalid UTF-8 and unsupported schema before computing a verdict; the digest alone does not validate JSON.

A response carries contract_version, request_id, policy_id, policy_version, action_type, request_sha256, status, issues, and audit_ref. Exact equality with the caller's retained context is required. The verdict must arrive before the locally enforced deadline. An authenticated, trusted validator channel or verified signature is a separate mandatory prerequisite. An untrusted response field claiming authentication is never sufficient. Only a correlated timely PASS with an empty issues array satisfies the integrity condition; FAIL, INCOMPLETE or malformed/late responses block execution. All identifiers must be nonempty strings. A digest is not a signature, evidence of business truth, an authorization or proof of payment.

The reference checkers here intentionally only qualify the correlation predicate. They expect a trusted local request context, exact request bytes, an externally supplied monotonic timing verdict and authenticated-channel result. They must not be used as complete verifiers. No hosted service currently implements draft 0.2. The caller must enforce replay prevention and idempotency across operations, bind downstream execution to the immutable validated snapshot, separately authorize data disclosure, action and budget, and reconcile payments. Do not retry an uncertain payment through another rail.

## Qualification

Python and JavaScript reference predicates use the same test vectors. Both must accept only the positive fixture and reject changed request bytes, metadata mismatches, unauthenticated/late results, invalid digests, negative verdicts and malformed issues. No calls, credentials or payments are needed for these tests. This is groundwork for level 5, not evidence of adoption.
