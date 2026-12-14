# AEGI — Stripe-backed Machine Payments (isolated laboratory)

Status: design and qualification only. No production route, no automatic collection, no deployment.
Existing native MPP and x402 on Base remain unchanged.

## Current baseline

Production discovery advertises POST /validate-json-mpp, MPP evm/charge, Base Mainnet, 0.01 USDC, mainnet pilot. The native bridge already uses AegiPaymentJournal for x402-compatible authorization, settlement and receipts. Do not introduce a second independent settlement path for the same operation.

## Stripe-backed extension

Stripe Machine Payments documentation:
- https://docs.stripe.com/payments/machine
- https://docs.stripe.com/payments/machine/mpp
- https://docs.stripe.com/payments/machine/x402
- https://docs.stripe.com/payments/deposit-mode-stablecoin-payments

MPP crypto example uses Tempo; Stripe also lists Solana. MPP fiat uses Shared Payment Tokens (SPTs), not a direct one-cent card charge by assumption. Preserve the existing 0.01 USDC native price. A Stripe-backed offer must remain disabled until merchant eligibility, applicable minimum amounts, fees, currency and settlement terms are verified. No price change is authorized by this laboratory.

Stripe's published availability restricts crypto acceptance to eligible US businesses; AEGI's French merchant account has reported crypto_payments inactive. Access has been requested from Stripe; approval is not presumed. Confirm whether an exception or separate fiat MPP access is available.

## Integration boundary

1. Validate input, require a private random operation key, bind the exact normalized operation and immutable terms to the journal.
2. Atomically reserve the operation in the shared journal before issuing a Stripe payment challenge; never issue both rails for an unresolved operation.
3. For crypto, use the Stripe-supported deposit-address / PaymentIntent flow and network approved for this account. Persist the unique Stripe PaymentIntent and deposit address before exposing the challenge. For SPT, use official SDK and sandbox merchant profile, not customer credentials. Do not accept client-supplied payment success.
4. Verify the signed credential and retrieve the expected PaymentIntent using an authenticated server connection to the configured merchant and environment. Require succeeded, exact amount/currency/amount_received and binding to the reserved operation. A webhook notification is a signal, not proof by itself.
5. Record the settled operation exactly once and cache the validation result before releasing a receipt. On uncertain settlement, lock the operation for reconciliation, not a second payment. Refund/reversal handling and retention policy must be defined before launch.
6. Keep Stripe secrets separate from x402 and existing Stripe delivery. Do not expose deposit details, raw credentials or session data in logs.

## Release gates

- Written merchant eligibility / capability approval and confirmed unit economics.
- Sandbox credentials, profile and isolated journal integration.
- Tests: unauthorized payment, tampered terms, wrong merchant/environment, duplicates, concurrent cross-protocol attempts, timeout after settlement, replay, refunds, and recovery of a previously paid operation.
- Successful sandbox end-to-end payment and receipt; verify no effect on existing x402, MPP or $49 Checkout.
- Production authorization, restricted keys and observability; only then advertise the new offer.

No live funds, credentials or paid API calls are required for this design.
