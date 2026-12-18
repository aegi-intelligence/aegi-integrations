# AEGI IBAN Integrity — qualification laboratory

2026-12-18. Experimental research branch only; no route, no production deployment, no payment, no new Cloudflare resource.

## Product hypothesis

A deterministic pre-execution check on an IBAN, with `VALID_STRUCTURE`, `INVALID_STRUCTURE` or `INDETERMINATE` (unregistered/unsupported country). Candidate public route: `POST /validate-iban`; candidate experimental price: 0.01 USDC via x402, in line with comparable AEGI checks. This is a market hypothesis, not a published offer.

Input contract: JSON object containing exactly `iban` (string, bounded to 64 raw characters). Accepts ASCII lowercase and presentation spaces only. Rejects controls, line separators, Unicode confusables, punctuation and noncanonical check digits. Country code, national length, BBAN character types and ISO/IEC 7064 MOD97-10 are examined locally. No network request, persistence, remittance, or account-identifying output in the validation core.

A successful result only attests structural consistency with this version of the registry. It does not verify account existence/activity, bank assignment, domestic checksum schemes beyond the IBAN structural check digits, beneficiary identity, sanctions, fraud, payment reachability, settlement, or ownership. `execution_authorized` is always false. A real verification of payee requires a separate authorized data source and an independent product scope, not this endpoint.

## Evidence and coverage

- SWIFT, ISO 13616 Registration Authority, IBAN Registry release 103, September 2026: https://www.swift.com/swift-resource/9606/download (89 national formats, including updated Brazil specification). Source landing page: https://www.swift.com/fr/node/301396.
- The factual country-specific BBAN formats are represented in `registry.mjs`. Length is derived and reconciled with the listed national length. Lithuania's extracted IBAN row repeated the bank-code length; the unambiguous BBAN row, total length and correctly grouped printed example agree on 5 digits + 11 digits. El Salvador's extracted electronic/print example contains an additional zero; the domestic number, bank code and checksum from release 101 (https://www.swift.com/sites/default/files/files/iban-registry-v101.pdf) reconstruct a 28-character example that passes. 88 extracted current-registry country examples directly pass, plus the reconciled Salvadoran example. No bank account examples are included in this repository. Unit tests generate synthetic numbers and never submit them to a payment rail.
- `node --test guards/iban/iban-integrity.test.mjs`: 181 passing tests, covering every country with independent BigInt-generated synthetic check digits, invalid checksum, wrong size, invalid characters, lower-case/spacing presentation, and BBAN class violations where applicable. Hostile and unknown-country inputs are rejected or indeterminate, with no execution authorization.
- `node guards/iban/benchmark.mjs`: local warm Node.js v24.24.0, 1,000,000/1,000,000 positive checks over 89 synthetic inputs; run measured 664 ms wall and 677 ms process CPU (~0.66 microsecond wall / ~0.68 microsecond CPU per call). Not measured on Cloudflare. Excludes HTTP, serialization, journal, payment and network. No production cost or latency extrapolation claimed.

## Market signal and competition

Prior AEGI analysis on 17 Dec 2026 reported 246 IBAN searches across 400 NoHumans Directory searches (61.5%); this is search demand, not paid transactions. The underlying counts have not been independently refreshed during this qualification. Basic validation can be performed freely with local open-source implementations. Established providers also charge on credit or subscription models: IBANTEST advertises EUR 0.0049–0.0399 per query (depending on credits, exclusive of VAT, with registration and additional features): https://www.ibantest.com/en/pricing. IBANAPI advertises free initial credits and paid credit packs: https://ibanapi.com/prices. These are not identical scope or product models. AEGI's hypothesis is zero account/key friction and autonomous micropayment interoperability, not exclusivity of the algorithm or guaranteed conversion.

The EPC's Verification of Payee description distinguishes matching a payee name and IBAN via payment service providers: https://www.europeanpaymentscouncil.eu/what-we-do/other-schemes/verification-payee-vop. Do not market the structural check as that service.

## Release gates (not fulfilled by lab)

1. Verify registry factual format updates against the authority before shipment; document scope and version, especially LT/SV extraction reconciliation; retain synthetic regression fixtures, never publish customer account numbers.
2. Implement bounded HTTP JSON body, closed-schema preflight, unsigned price terms and strict separation between discovery / valid input / actual payment authorization / settlement / result; reuse existing journal without raw account data or deterministic low-entropy identifiers; fail closed. Define retention and restricted logging, no IBAN in URL, query parameters, telemetry, facilitator metadata, or public traces. Do not infer identity or account ownership, and avoid sending the input to third-party services. Evaluate idempotency/recovery handling before live payment.
3. Test unsigned x402 discovery and invalid input, facilitator compatibility, controlled payment/replay behavior using mocks or explicitly authorized test environments, privacy redaction, and production rollout. No additional Durable Object namespaces or infrastructure cost without a decision.
4. Release only after authorization; add OpenAPI, catalog, x402 manifests and discovery tool metadata with truthful scope, then differentiate real independent purchases, successful settlements and repeat usage from search calls or synthetic probes.
