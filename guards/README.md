# Three Guards — local integration pilot

Status: experimental, not deployed. Local ledger and disabled hosted x402/MCP route pilot. No live offer or actual settlement in CI.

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
node --test guards/*.test.mjs
```

## Production gates (not delivered in this pilot)
- Authenticated tenant-specific policy/evidence adapters; canonicalization and digest verification.
- Production-grade durable storage integration, trusted settlement adapters and recovery; the local SQLite pilot below does not fulfill these production gates.
- Route-specific x402/MCP contract, authorization boundary, price validation, public discovery only after end-to-end tests. No price change proposed (reference 0.01 USDC per hosted verification); actual pricing and routes not activated.
- Independent test purchase with consent, verification of receipt, external workflow integration and repeat usage.
- Load tests, privacy review, fail-closed regression and rollback. No automatic charge.

## Local persistent reservation pilot

Node 22.13+ (node:sqlite). The isolated ReservationLedger binds a fixed versioned payment command, atomically debits a preconfigured local budget and records a unique tenant/operation ID under BEGIN IMMEDIATE. It rechecks current trusted policies at claim time, retains uncertain holds after restart and reconciles only with host-authenticated final evidence. No automatic release on timeout, no reset, no top-up, no external wallet call. All outputs have execution_authorized:false. A claim is bookkeeping, not authorization or proof of transfer. The host must enforce a trusted clock, current policy and revocation, actual immutable command correspondence, exclusive use of the ledger, and an authenticated receipt adapter. The local pilot is not a Cloudflare binding and does not authenticate any external proof. Unresolved holds require operator reconciliation; no automatic recovery of failed or zero-charge operations is implemented. No real payment may be triggered by these examples. Production must separately address shared budgets across replicas, wallet state and atomic handoff, authenticated policy/receipt sources, and provider idempotency.

## Authenticated host bridge and first evidence adapter

TrustedGuardBridge verifies short-lived Ed25519 assertions against tenant- and purpose-pinned public keys, with separate mandate and receipt keys. It binds the mandate to the exact canonical operation before reserve/claim and requires a separately expected result digest before reconciliation. Only the authenticated host may use this API. A signed receipt authenticates the issuer; it does not by itself establish the truth of the underlying evidence. The host must handle revocation, key rotation, independent expected results, and provider idempotency. Private keys never belong in the repository or agent requests.

OptimismReceiptAdapter is an operator-side read-only RPC adapter for finalized native USDC transfers on OP Mainnet. It verifies chain, canonical finalized block, receipt status, exact sender/beneficiary/token/amount and one unambiguous outgoing event, then signs an assertion for the bridge. The expected transaction hash must come from the trusted execution record. The RPC URL and sender must be pinned in host configuration. The pilot only models USDC principal (maxFeeUnits=0); native ETH gas and other assets are out of scope. A trusted RPC is required; this is not a light client or an independent consensus proof. Test fixtures use synthetic receipts and generated ephemeral keys; no live payment or real-chain attestation is established by CI.

Run: node --test guards/*.test.mjs. The end-to-end local test covers signed mandate, atomic reservation, one-time claim, simulated RPC receipt, signed proof and reconciliation. Cloudflare Durable Object port, real operator onboarding/key management, live read-only RPC validation, x402/MCP/MPP paid endpoints, discovery, external adoption, and production deployment remain separate release gates. The 0.01 USDC reference fee for AEGI is distinct from the customer's downstream payment. Do not send funds or advertise an unimplemented paid route.

## Hosted advisory check (disabled pilot)

The branch connects POST /guard-check and MCP check_guard_paid to the existing shared x402 Durable Object settlement journal, not a second payment path. One of payment, execution or proof is selected per call. Mainnet check fee: 10000 USDC atomic units (0.01 USDC); test-network check fee follows existing test configuration (0.001 test USDC). PASS and FAIL are completed billable advisory checks; invalid, unauthenticated, expired or INCOMPLETE inputs return an error before settlement. Neither a verdict nor a service receipt authorizes the customer's downstream payment. Budget reservation and receipt signing remain host-side; the hosted check does not reserve customer funds. Exact retry input and same authorization/private recovery key are required; do not retry an uncertain settlement with fresh payment. Raw signed input data is not persisted in the shared journal; only a request digest and bounded verdict are stored. No route is advertised in public marketplace discovery yet.

AEGI_ENABLE_GUARD_PILOT defaults off. AEGI_GUARD_TRUST_KEYS must be provisioned by the operator as a JSON list of {keyId,scope,purpose,rawPublicKey} with distinct Ed25519 raw public keys (base64url, no padding) per tenant/purpose. Purposes: mandate, budget, expectation, receipt. Assertions use exact payload bytes (base64url) and Ed25519 signature over AEGI-HOSTED-GUARD-V1.<keyId>.<payload>; payload fields: version=1, audience=https://aegi-integrations.malglaivecyril.workers.dev/guard-check, purpose, scope, issuedAtMs, expiresAtMs (maximum 60 seconds lifetime), data. This format is separate from the local bridge envelope. The operator must independently verify policy and evidence and enforce scope/identity access and key rotation. Do not set real keys or enable the route until controlled preview, integration review, consented test settlement/recovery and privacy/security review succeed. No MPP integration for this new route yet. No public catalog entry or commercial claim until these gates pass. Existing paid routes retain their current behavior. No production deployment has been requested by this PR.
