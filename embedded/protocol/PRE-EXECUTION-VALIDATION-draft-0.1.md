# Pre-execution validation contract — draft 0.1

Status: experimental, vendor-neutral proposal; not an adopted standard or live endpoint.

A caller constructs a request with an unpredictable unique request_id, contract_version, policy_id, policy_version, action_type, record (only approved fields), and deadline_ms (positive integer). The operator chooses the policy and authorizes disclosure and spending independently of agent input.

A validator returns request_id, contract_version, policy_id, policy_version, status (PASS, FAIL or INCOMPLETE), issues (array of machine-readable codes), and audit_ref (opaque identifier). For production, bind the response cryptographically or via a trusted authenticated channel to the exact canonical request content; define the canonicalization and digest algorithm in the next revision. Do not treat this draft as a complete security protocol.

Only a timely, authentic, correlated PASS with empty issues can satisfy the integrity gate. All other outcomes stop or hold the action for review. A PASS does not authorize payment, prove real-world truth, establish identity, or replace operator approval. Do not execute a modified record after validation. External action idempotency is enforced separately by the operator.

Conformance cases: PASS with matching request; FAIL; INCOMPLETE; timeout; malformed response; mismatched request or policy version; duplicate response; changed record; unauthorized spending. The latter cases must never trigger execution. No automatic retries of potentially billable calls.

The existing Apify adapter verifies indexed results but does not yet implement the full correlation contract; a compatibility layer and conformance tests are prerequisites to claiming compliance.
