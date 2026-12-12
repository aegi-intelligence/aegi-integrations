# Global distribution — qualification pack (draft, 2026-12-12)

One AEGI engine; multiple distribution channels. No production changes, paid calls, credentials, or new routes in this pack.

## First integration: Dify / OpenAPI custom tool
Import `discovery.openapi.json` into Dify's custom tools (OpenAPI import) or a compatible agent builder. Authentication: none for the discovery route. Try query "JSON validation duplicate IDs" with records=1. The tool returns candidate capabilities, not a PASS/FAIL verdict. Do not send customer records, personal data or secrets. Do not connect its result directly to an execution gate. Actual validation must use a separately authorized x402 or Apify integration. Dify Cloud and Community Edition execution have not yet been tested. This is not a Dify Marketplace plugin or listing.

## LobeHub
Existing MCP remote: https://aegi-integrations.malglaivecyril.workers.dev/mcp
Repository: https://github.com/aegi-intelligence/aegi-integrations
Official publishing instructions: https://lobehub.com/publish-mcp/skill.md (login required when checked).
Authenticate with the account controlling the repository; confirm whether the server is already indexed; inspect listing permissions, pricing and compatibility. Paid MCP methods require an x402-capable client; general MCP access is not equivalent to payment support.

## Circle
Official submission form per Circle support: https://forms.gle/7YFzvdmMcn1JH5tF6
Use `offer.json` for the two service descriptions, synthetic inputs and current terms. Circle score is not a listing or a payment receipt. Check existing listings and submission requirements before sending.

## ApyHub / APILayer
Provider pages: https://apyhub.com/become-a-provider and https://marketplace.apilayer.com/docs/article/provider-faq
Both describe individual provider eligibility. French business registration, tax and other local duties still apply. The gateway must not double bill: do not expose an unauthenticated execution route and do not point a conventional marketplace at an x402 route as if it were prepaid. Require a reviewed authenticated adapter, entitlement checks, replay protection, rate limits, privacy review, and positive net revenue before onboarding or contractual commitments.

## Asia-Pacific
Initial targets: Singapore fintech and automation, Japanese and Korean workflow integrators, Indian SaaS developers. English remains the canonical technical interface. Japanese, Korean and simplified Chinese descriptions in offer.json are draft translations; review locally before publication. Mainland China requires distinct legal and payment qualification before commercial outreach; this pack makes no claim of local accessibility or authorization. Kaia is research only, not a supported settlement network.

## Measurement and next steps
Track: prepared → submitted → indexed → successful external integration → independently paid use → repeat paid use. Require evidence per step. Distinguish controlled probes and marketplace validation settlements from customers. Compare revenue net of fees, failed payments, latency and error rates. Do not infer geographical identity from IP or log counts. Preserve Base pricing (0.01 USDC) and keep Omega's observation pilot separate.

Sources checked 2026-12-12: https://help.circle.com/support/en/circle-agent-stack-overview?id=kb_article_view&sysparm_article=KB0011122 ; https://apyhub.com/become-a-provider ; https://marketplace.apilayer.com/docs/article/provider-faq ; https://www.dify.ai/legal/marketplace-agreement ; https://lobehub.com/publish-mcp/skill.md .
