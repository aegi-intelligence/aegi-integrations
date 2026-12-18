# AEGI Invoice Integrity — v0.1 offline core

Deterministic pre-payment consistency check. Compares a caller-supplied invoice,
an independently approved full purchase order, a proposed full payment, and a
caller-supplied snapshot of previously paid invoice keys. No external API,
banking access, logging, billing, or storage. This core is not an HTTP endpoint.

## Contract

- Exact nested fields; canonical integer minor-unit strings, no floats. All
  amounts refer to the same declared three-letter currency code. No currency
  registry, conversion, statutory tax calculation, split payment or partial
  invoice support; the tax check is only `net + tax = gross`.
- Invoice/approved order/proposed payment: matching order/invoice IDs,
  beneficiary ID, currency, full amount, and IBAN. National IBAN format and
  MOD-97 are delegated to the existing AEGI IBAN module.
- Strict YYYY-MM-DD dates: issue, due and proposed payment window; overdue or
  premature payments return FAIL for operator review. No system time or law
  determines whether a payment is actually authorized.
- Document digest equality compares provided SHA-256 commitments, not document
  bytes or independently authenticated evidence.
- Duplicate invoice detection is within the submitted paid-history snapshot
  only. Caller must authenticate its freshness/completeness and atomically
  prevent repeat payment at the destination.
- Verdict: PASS, FAIL, INDETERMINATE or INVALID_INPUT; no raw identifiers, IBANs,
  amounts or digests are echoed. No ownership/existence, legal authenticity,
  regulatory compliance, or authorization assertion. PASS is not permission.

## Qualification

`node --test guards/invoice/invoice-integrity.test.mjs`

22 offline cases, including exact amount mismatch, inconsistent arithmetic,
wrong currency/beneficiary/order, altered digest, malformed and unsupported IBAN,
duplicate snapshot and strict input. No real buyer data or money.

## Release gates — before any paid route

1. Strict bounded HTTP input, no raw invoice/IBAN/identifiers in URL, logs,
   payment facilitator, response, or persistent journal. Use a domain-separated
   keyed commitment for recovery; retain existing records and authorization keys.
2. Synthetic end-to-end x402 V2 challenge, sandbox/preview settlement and replay
   with same proof and private recovery key; malformed/indeterminate input not
   charged; conclusive PASS/FAIL only. Reuse qualified journal/provider/cap.
3. Independent enable flag default off; explicit activation after qualification.
4. Add `/validate-invoice` to OpenAPI, catalog, MCP free discovery, intent ranking,
   machine manifest and BEACON only when route available. Proposed 0.01 USDC on
   Base, subject to qualified configuration. No claims of bank/account ownership.
5. Exact preview and release CI; then external discovery qualification and real
   independent purchase observation. No internal paid test without authorization.
