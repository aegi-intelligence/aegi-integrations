# B2B sandbox connection qualification

Status: pending runtime integration; not a release authorization.

- Use a separate worker and journal, separate verifier binding and restricted test key. Never reuse live secrets or customer records. Reject live keys and live account responses before any write.
- Expected Stripe sandbox account: acct_1UloKQCnCaV0JdY4. Synthetic customer created through Stripe connector: cus_Voskw31veuRgPD (livemode=false). This does not qualify the Cloudflare key.
- Verify account identity using the actual worker credential. Verify customer read and creation in sandbox; use idempotency keys.
- Implement trusted contract acceptance and spending mandate records; bind customer, subject, terms, expiry, currency, cap and revocation. Verify payment setup through Stripe server-side, not buyer assertions. Test absent, expired, revoked and mismatched evidence.
- Parameterize verifier account and mode explicitly; fail closed on mismatches. Do not relax production checks.
- Test enrollment, validation, replay, cap, invoice draft, reconciliation and simulated collection in isolated sandbox. Include negative tests and no live fallback.
- Keep production collection disabled. No live deployment or additional spending authorized by this checklist.
