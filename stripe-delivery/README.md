# Stripe Workflow Guard delivery candidate

Independent Worker, not connected to production or public discovery. No payment creation. Keep DELIVERY_ENABLED=0 unless all qualification gates pass. Existing x402 and B2B pilot unchanged.

The webhook authenticates Stripe signatures, re-reads the Checkout Session and line items from Stripe, confirms the exact configured Payment Link and $49 USD price, paid state, successful captured charge and no refund/dispute, and records the order under a session hash. The redirect download repeats the same server-side checks before streaming the approved ZIP from private R2. Never rely on the redirect alone. Repeated webhook/redirect writes are idempotent at the business-order level. No customer PII in receipts. No charge, refund or subscription API permissions.

Before activation:
1. Confirm legal seller, tax/consumer/contract obligations, final price and licence; use a sandbox first.
2. Locate the approved customer ZIP (not evaluation build or seller notes), verify checksum, upload to a private R2 bucket as workflow-guard-v1.0.zip. Bind ARTIFACTS and a separate private ORDERS bucket. No public object access.
3. Deploy a separate Worker with invocation/request URL logging disabled, no third-party tracking, no caching, rate limiting on download, and restricted read-only Stripe key for Checkout Sessions, Payment Intents and Charges. Set DELIVERY_MODE=test, matching test link/price and webhook signing secret; no secrets in Git.
4. Configure test webhook for checkout.session.completed and checkout.session.async_payment_succeeded. Configure Payment Link after_completion redirect to https://<delivery-worker>/download?session_id={CHECKOUT_SESSION_ID}. Checkout Session ID is a bearer secret; never log or expose it. Test paid, unpaid, wrong price, refunds, replay and failure recovery. Confirm actual ZIP.
5. Provide an authenticated recovery/delivery mechanism for buyers who lose the redirect, including delayed payment notifications; the webhook records orders but does not send email or a recovery link. This is a mandatory outstanding production gate. Ensure payment receipt and refund/support terms are visible.
6. Only after full end-to-end sandbox proof, configure matching live credentials and link/price, inspect tax configuration and activate the existing $49 payment link. Then advertise it in the catalog and verify public purchase and delivery. Keep a rollback path (deactivate link before disabling delivery; honor existing orders).

Tests: node --test stripe-delivery/worker.test.mjs. Mock-only; no Stripe calls, costs or actual delivery.

## Cloudflare initial deployment

Deploy the `fix/stripe-workflow-guard-delivery` branch with root directory `stripe-delivery` and `npx wrangler deploy --name aegi-stripe-delivery --config wrangler.jsonc`. Initial deployment is disabled in test mode; verify `/health` and both private R2 bindings before adding test credentials. Do not retry the earlier failed `main` build.
