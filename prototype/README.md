# AEGI paid JSON validation — isolated testnet development

The route `POST /validate-json-testnet` is disabled by default (AEGI_ENABLE_JSON_TESTNET=0). It uses only Base Sepolia test USDC and the x402.org test facilitator. No production settlement is enabled by this change.

Run:
- `node prototype/paid-json-validation.test.mjs`
- `node prototype/paid-json-http.test.mjs`

The first suite uses mock payment authorization, settlement and journal adapters; the second exercises HTTP parsing, disabled route, and the 402 challenge without making upstream calls. Neither demonstrates a real payment.

The adapter includes bounded request reads, cryptographic request digests, atomic SQLite authorization reservation in a separate Durable Object instance, a pending journal written before settlement, a stored transaction reference, and independent finalized-chain transfer and authorization event checks. The result is not released before confirmation. A known pending transaction can be recovered by repeating the identical request and signature. If the settlement response is lost before its transaction hash is recorded, manual reconciliation remains necessary; do not retry with a new authorization. The current validator checks required fields and duplicate IDs only. The test quote is 0.001 test USDC per record, maximum 100 records; not a new commercial price.

Release gates:
1. Confirm Cloudflare build passes and preview is isolated from production. Enable test route only in isolated test configuration.
2. Verify actual facilitator compatibility, recipient control and full testnet signed payment, including delayed finality, duplicate authorization, and restart/recovery.
3. Review authorization replay across all services, retention, privacy, rate limits, recovery for lost settlement responses and bounded resource consumption.
4. Implement and audit a distinct mainnet configuration with appropriate fee and wallet checks, confirm owner approval of published terms, and only then expose paid capability in MCP/OpenAPI and registries.
5. Confirm independent paid settlement and reconcile receipts; distinguish USDC on-chain from euro bank payouts.

Do not deploy as a real-money product. Existing live Apify and transfer-verification routes are retained. The Wrangler worker name is aligned with the existing Cloudflare Git integration in this branch.
