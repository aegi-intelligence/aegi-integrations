# Three Guards — local integration pilot

Status: experimental, local only. No live endpoint, no commercial offer, no payment or execution side effect. Existing x402/MCP/MPP routes unchanged.

- Payment Guard: exact operation binding, beneficiary, network, asset, integer base units, amount + maximum fees, mandate expiry, available budget snapshot, duplicate/uncertain-state detection.
- Execution Guard: exact approved operation digest, action, target, scope and expiration.
- Proof Guard: compare the expected result with evidence supplied by an authenticated trusted verifier. Existing AEGI transfer verification is a potential adapter, not connected by this pilot.

Each check returns PASS, FAIL or INCOMPLETE with a stable reason and execution_authorized:false. PASS never grants permission. Use only a trusted runtime: the integrator must compute the canonical intent digest over the actual immutable operation, load authenticated policy and authoritative budget state, and verify receipt authenticity/finality independently. Never accept these as self-attested facts from an untrusted client or agent. Never treat a JSON verdict as a signed proof.

## Integration sequence
1. Freeze the proposed command and compute its canonical digest in the operator's trusted environment.
2. Fetch the exact authorized mandate and authoritative balance/budget and operation state. Call paymentGuard if the operation spends money. Block on FAIL/INCOMPLETE.
3. Call executionGuard. Block on FAIL/INCOMPLETE.
4. Atomically reserve operation ID and maximum total cost in a durable, tenant-scoped ledger; recheck current policy, budget and immutable command as part of the same protected execution boundary. If the reservation fails, do not execute. An uncertain prior operation must be reconciled, never blindly retried.
5. The host (not AEGI's pure checks) executes the authorized operation and obtains independent evidence from the trusted provider.
6. Call proofGuard; suspend downstream actions until a final matching proof exists. Reconcile reservation and actual charge with the authoritative ledger.
7. Count eligibility, requests, signed payment attempts, successful settlements and repeat external usage separately; never infer commercial conversion from 402 responses or test transactions.

## Run tests
```sh
node --test guards/three-guards.test.mjs
```

## Production gates (not delivered in this pilot)
- Authenticated tenant-specific policy/evidence adapters; canonicalization and digest verification.
- Atomic budget reservation and replay ledger, including concurrent and uncertain settlements; secure persistence and recovery.
- Route-specific x402/MCP contract, authorization boundary, price validation, public discovery only after end-to-end tests. No price change proposed (reference 0.01 USDC per hosted verification); actual pricing and routes not activated.
- Independent test purchase with consent, verification of receipt, external workflow integration and repeat usage.
- Load tests, privacy review, fail-closed regression and rollback. No automatic charge.
