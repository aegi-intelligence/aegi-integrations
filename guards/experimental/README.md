# AEGI Transport Guard + Settlement Evidence

Status: experimental, local only. Neither module is imported into the Worker,
hosted Guards, payment journal, catalogue, MCP server or deployed routes.
No installs, RPC calls, signatures, payments or production changes are required.

Run on Node 22+:

```sh
node --test guards/experimental/guards.test.mjs
```

## Transport Guard

Defends a scoped, complete snapshot against older or conflicting versions.
Scope includes tenant, authoritative source, entity, projection and sequence epoch.
Source sequence is a canonical uint64 string, NOT an arrival timestamp. The
current state must reflect the last applied snapshot and a current target revision.
The host verifies and computes content digests from immutable data, checks
authority, and provides a trusted clock/short-lived target snapshot. It must not
pass caller-declared source identity, digests, validity or revision as trusted.

PASS is advisory: use a native atomic compare-and-set / conditional write at the
target, covering both business state and applied-version metadata. If the
conditional write loses, reread and reevaluate. NOOP is safe only when the trusted
reference represents the actual state. No initial enrollment, partial patches,
multi-source ordering or epoch transitions are handled by this prototype.

## Settlement Evidence

Limited to Base Mainnet native USDC, x402 exact EIP-3009. This is separate from
the current Optimism transfer verification and its Base service fee. Expected
terms come from an authenticated accepted payment/merchant request and journal.
Read chain identity, receipt, finalized head, and canonical receipt block through
a trusted RPC adapter. The token binding profile MUST be independently checked
against the historical token implementation; the module does not establish that
profile. The prototype matches the exact AuthorizationUsed and adjacent Transfer
on native USDC, exact payer, recipient and integer amount. Do not generalize
adjacency to other contracts or versions. An absent receipt is UNKNOWN, not unpaid.

The canonical transfer key uses chain, actual asset, receipt transaction hash and
transfer log index. A trusted persistent atomic claim index MUST bind that key to
one scope/request ID/request digest before SETTLED_LINKED can be returned. This
module never creates or reserves claims. An already-bound different operation
returns REPLAY_CONFLICT. The host must also enforce a unique operation identity
and reconcile a pending payment before any retry; no automatic retry/refund here.
For genuinely independent agents, keys should be scoped by authenticated policy,
not inferred from caller-controlled envelope fields.

An authenticated provider delivery attestation may be compared against that exact
claim and result digest. DELIVERY_ATTESTED does **not** prove consumer receipt,
correctness, entitlement to a refund, or independently establish provider identity.
Signature check, issuer key policy, chain observations, claim storage, and
production integration remain future work; NEVER feed raw user JSON into the
trusted argument positions. All outputs explicitly decline execution, payment and
refund authorization.

## Qualification gates (not passed by synthetic tests)

1. Transport: real target CAS including applied version, failure recovery, race
   and tenant/project isolation in a disposable local CRM simulator.
2. Settlement: real historical finalized receipts, cancellation vector, varied
   batch transactions, RPC failure/reorganization, and independently confirmed
   historical native USDC contract binding.
3. Persistent claim uniqueness and authenticated request/delivery binding,
   including same-operation recovery without new debit.
4. Benchmark CPU and end-to-end cost/latency (including chain finality).
5. Evidence of independent pilot demand; separate review before any commercial
   listing, route change, release or production deployment.

References consulted 2026-12-18:
- https://github.com/x402-foundation/x402/issues/4731 (developer discussion)
- https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md
- https://eips.ethereum.org/EIPS/eip-3009
- https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/If-Match
- https://docs.base.org/specifications/transactions/transaction-finality
