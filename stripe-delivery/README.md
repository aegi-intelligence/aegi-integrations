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

## Operator-assisted recovery candidate (default OFF)

The original Stripe redirect is unchanged. For a buyer who loses it, first identify the order in Stripe Dashboard and verify that the request relates to the original purchase. Do not send an archive or a bearer link to an unverified claimant. Enable recovery only after reviewing this flow in the separate sandbox and confirming access controls and retention.

Set separate cryptographically random 32-byte lowercase hex secrets for operator authorization and token encryption. Sandbox names: RECOVERY_OPERATOR_KEY and RECOVERY_TOKEN_KEY, flag RECOVERY_ENABLED=1. Live names: RECOVERY_OPERATOR_KEY_LIVE and RECOVERY_TOKEN_KEY_LIVE, flag RECOVERY_ENABLED_LIVE=1. Do not reuse secrets across purposes or modes. Store in Cloudflare secret bindings, never Git, chat, logs or shared command histories. Keep request URL logging disabled.

POST /operator/recovery with Authorization: Bearer <operator secret>, JSON session_id and checkout_email copied from the verified Stripe order. The worker re-fetches Stripe, verifies original checkout email, paid state, correct link and price, no refund/dispute, and private artifact availability. It returns a relative download_path with an authenticated encrypted token valid for 24 hours. Prefix only the trusted delivery Worker origin. Send the resulting confidential link only to the email address recorded in Stripe, not an address supplied by a claimant. Never paste the token into chat or public tickets. There is no public email search and no automatic email sending. Each redemption independently rechecks payment; refund or dispute blocks access. Token-key rotation revokes outstanding links. Tokens are reusable within their validity, not single-use; treat them as bearer secrets. Existing original checkout redirect links retain their prior behavior.

This is an operator-assisted recovery path, not an unattended recovery system. Automated delivery email needs a separately approved sender, authenticated webhook or queue, abuse controls, retry/idempotency and actual sandbox end-to-end testing. No new paid service is assumed.

## Stripe sale BELL (default OFF)

After recovery qualification, use the existing private AEGI BELL bot; bind TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID independently to this delivery Worker via Cloudflare secrets. Only enable BELL_ENABLED_LIVE=1 after reviewing the chat and verifying the live destination. The authenticated Stripe webhook qualifies the paid order and confirms artifact availability, then records the order before reserving a separate R2 notification marker using If-None-Match: *. One send attempt per order; no automatic retry after uncertain delivery, no PII, checkout ID or URL, no paid Telegram broadcasts. Sandbox, rejected or unpaid events never notify. A Telegram or reservation failure cannot prevent delivery. The marker is not evidence that the owner actually received the message. Do not remove markers to force a resend. No secrets in Git or chat.
