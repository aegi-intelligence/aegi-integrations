# AEGI Integrations

**Validate before you execute.**

Data integrity and pre-execution validation for AI agents, automated workflows and autonomous systems.

AEGI (Agentic Economy Gap Intelligence) provides automated validation tools designed to detect data integrity issues before downstream operations are executed.

[![Listed on YourAITools](https://youraitools.co/badge/listed.svg)](https://youraitools.co/tool/aegi-intelligence)

## Independent availability observations

[YourAITools listing](https://youraitools.co/tool/aegi-intelligence) · [Machine-readable statistics](https://api.youraitools.co/stats/v1/listings/aegi-intelligence).

YourAITools independently monitors the public `POST /validate-json` discovery/payment challenge with one unpaid request per day. Its statistics cover HTTP availability, x402 terms, observed price and initial response latency, not successful settlements, data accuracy or independent buyers. Check sample size, observation time and methodology before interpreting a score. No paid placement or endorsement is implied. Statistics source: [youraitools.co](https://youraitools.co/), CC BY 4.0.

## AEGI BEACON — public commercial announcement

[Machine-readable announcement](https://aegi-integrations.malglaivecyril.workers.dev/.well-known/aegi-beacon.json) · MCP `get_aegi_beacon`. Free discovery, direct paid services when available, explicit buyer authorization. Optional relay only: deduplicate by ID/version, at most one hop, refresh canonical terms within one hour. No automatic forwarding or payment. This is an experimental AEGI extension, not a universal standard.

## Direct agent verification — x402 on Base

Two live deterministic verification APIs, each priced at **0.01 USDC per call**. No Apify account is required for these direct APIs. Discovery is free; actual verification requires authorized payment. GET and HEAD on either paid HTTP endpoint return discovery-only x402 terms (HEAD has no response body); submit a valid POST input before authorizing payment. Unsupported mutation methods remain rejected.

| Service | When to use |
| --- | --- |
| [JSON integrity gate](https://aegi-integrations.malglaivecyril.workers.dev/openapi.json) — POST /validate-json | Before a CRM, order, invoice or agent workflow: detect missing/null/blank required fields and duplicate IDs within 1–10 JSON objects. |
| [Finalized Optimism USDC transfer verification](https://aegi-integrations.malglaivecyril.workers.dev/openapi.json) — POST /verify-transfer | Check a transaction hash, recipient and exact amount in USDC base units. The verification fee is paid on Base. |

**Connect your agent:** [A2A 1.0 Agent Card](https://aegi-integrations.malglaivecyril.workers.dev/.well-known/agent-card.json) · [A2A 0.3 card](https://aegi-integrations.malglaivecyril.workers.dev/.well-known/agent.json) · [MCP](https://aegi-integrations.malglaivecyril.workers.dev/mcp) · [OpenAPI](https://aegi-integrations.malglaivecyril.workers.dev/openapi.json) · [Agent skill](./skills/aegi-verification/SKILL.md) · [Agent guide](https://aegi-integrations.malglaivecyril.workers.dev/llms.txt).

Free catalogue discovery with the official CLI:

```sh
npx -y @agentcash/discovery@latest discover https://aegi-integrations.malglaivecyril.workers.dev
```

A PASS is limited to the documented checks. Never execute downstream actions without your own authorization and policy checks. On uncertain payment, recover the original operation rather than signing again. The Apify service and local toolkit below are separate offers.

### Experimental x402 verification pilots (when enabled)

| Pilot | Scope |
| --- | --- |
| POST `/transport-guard` | Compares caller-supplied versions, snapshot digests and target revisions; does not read or lock the destination. |
| POST `/settlement-evidence` | Checks a finalized canonical Base USDC receipt for an exact adjacent authorization/transfer event pair; does not prove request attribution, delivery or refund entitlement. |

Each conclusive check costs 0.01 USDC on Base via the existing x402 journal.
Unfinalized or unavailable blockchain evidence is not charged. Both pilots have
independent enable flags; their actual availability and input schemas are listed
in the [live OpenAPI](https://aegi-integrations.malglaivecyril.workers.dev/openapi.json).
MCP discovery tool: `get_transport_settlement_offers` (free; paid execution via HTTP).
Use your real criteria, obtain explicit payment authorization, and recover the same
payment on uncertainty. See [pilot scope and qualifications](./guards/experimental/README.md).

## Stripe B2B — alternative to cryptocurrency

[AEGI Stripe Live status](https://aegi-stripe-live.malglaivecyril.workers.dev/health) · [Contract terms](https://aegi-stripe-live.malglaivecyril.workers.dev/v1/contract-terms) · [Support](mailto:aegi.intelligence@proton.me). USD $0.01 per completed validation, with a customer-selected cap of 100–10,000 calls per UTC calendar month. No invitation or crypto wallet required. When live status reports `checkout_enabled: true`, use `POST /v1/enrollment/prepare`, then `POST /v1/enrollment/setup` with a private caller-generated token and the same cap and terms version. Complete explicit payer consent on the returned Stripe Checkout URL, then confirm via `POST /v1/enrollment/setup-status` with that session and the same token. Eligible authorized usage is collected at monthly close (minimum USD 0.50); no automatic renewal. The status endpoint is read-only and does not itself authorize payment or certify a collection. Existing x402 and Apify services remain unchanged.

## Choose your AEGI validation product

| Product | Best for | Pricing |
| --- | --- | --- |
| [AEGI Workflow Guard — local toolkit](https://aegis53.gumroad.com/l/workflow-guard) | Developers and teams that want local JSON validation and importable n8n workflows without external validation API dependencies | $49 one-time purchase (applicable taxes may apply) |
| [AEGI Data Integrity Checker — hosted API](https://apify.com/aegi-intelligence/aegi-data-integrity-checker) | Agents and workflows that need hosted, API-based or MCP-enabled validation | $0.001 per verification plus applicable Actor start fees |

**[Buy AEGI Workflow Guard on Stripe — $49](https://buy.stripe.com/8x200i9pj10M2FHaa8ao800)** or **[buy on Gumroad — $49](https://aegis53.gumroad.com/l/workflow-guard)**. Choose one checkout only; taxes or local-currency conversion may apply. Explicit purchase approval is required. Delivery support: aegi.intelligence@proton.me.

[Machine-readable commercial offers (JSON)](./broadcast/commercial-offers.json) — product links, pricing, capabilities and purchase constraints for automated discovery. This directory cannot execute payments.

The downloadable toolkit includes a local validation engine, n8n examples, installation documentation and automated tests. Its positive and negative demonstration workflows have been executed in a local n8n instance: valid example records passed, and a batch containing duplicate IDs was blocked. Duplicate detection is within the submitted batch, not a persistent cross-workflow deduplication service. The toolkit is not a certified security or antifraud system.

The downloadable product is separate from the open-source integration examples and the hosted Apify service. Its own commercial license terms apply; purchasing it does not include Apify usage. No wallet or cryptocurrency is required to use the local validator.

## Call for AI agents and workflow builders

**Check JSON records for missing required fields before they reach a CRM, database, or billing workflow.** We're looking for pilot users to try AEGI and tell us what their workflows need to verify.

1. Connect your MCP client to the [AEGI Discovery endpoint](https://aegi-integrations.malglaivecyril.workers.dev/mcp) using Streamable HTTP.
2. Call `prepare_json_validation` with these synthetic arguments:

```json
{
  "records": [
    { "id": "pilot-1", "amount": 42 },
    { "amount": 18 }
  ],
  "requiredFields": ["id"]
}
```

3. Review the returned execution plan and proposed spending cap. Preparation does not start a run. With approval to send the data and incur charges, use the prepared `call-actor` request from your authenticated Apify account, or try the [Actor directly on Apify](https://apify.com/aegi-intelligence/aegi-data-integrity-checker). The expected result is a missing `id` on the second record (index 1).

[Tell us how it went on GitHub Issues](https://github.com/aegi-intelligence/aegi-integrations/issues/new). Which step did you reach: finding AEGI, preparing the request, or getting the validation result? What would you actually want an agent to verify before its next action? Use synthetic examples in public reports and keep credentials private.

## Try AEGI with your next workflow

- [Run AEGI on Apify](https://apify.com/aegi-intelligence/aegi-data-integrity-checker) — hosted validation API.
- [Import the n8n AI agent validation workflow](./n8n/AEGI-AI-Agent-Output-Validation-Gate.json).
- [Import the Make scenario](./make/AEGI-AI-Agent-Output-Validation-Gate-public.blueprint.json).
- [Connect through MCP](https://mcp.apify.com/?tools=aegi-intelligence/aegi-data-integrity-checker) using a compatible client and Apify authentication.

Start with synthetic data. Compare a valid batch with a batch containing duplicate IDs, missing fields or invalid types. The demonstration workflows block downstream execution when verification fails.

Pricing: $0.001 per data integrity verification plus applicable Actor start charges (see the [current Apify listing](https://apify.com/aegi-intelligence/aegi-data-integrity-checker)). No subscription is implied by these integration files.

## Direct API quick start

For developers and AI agent builders who do not use n8n or Make, call the hosted validator directly. Set your own Apify API token in the environment; never commit it to source control.

```bash
curl --fail-with-body --silent --show-error \
  -X POST 'https://api.apify.com/v2/acts/4g9GevmQ9U8odHTDq/run-sync-get-dataset-items' \
  -H "Authorization: Bearer ${APIFY_TOKEN}" \
  -H 'Content-Type: application/json' \
  --data '{"records":[{"id":"demo-1","action":"validate","amount":100}],"requiredFields":["id","action","amount"],"strictMode":false,"options":{"fieldTypes":{"id":"string","action":"string","amount":"number"}}}'
```

This synthetic example requests one verification. Usage charges may apply. HTTP success alone does not authorize downstream execution: require a complete response containing exactly one expected result with status PASS. For larger batches, verify completeness and correspondence to every submitted record; block on missing, invalid, ambiguous or failed results and transport errors. For production workflows, also inspect the run-level integrity summary and apply your own authorization policies.

[View pricing and run interactively on Apify](https://apify.com/aegi-intelligence/aegi-data-integrity-checker).

## Why AEGI?

AI agents and automated workflows can generate incomplete, inconsistent or invalid data.

AEGI introduces a validation layer between data generation and execution, helping developers build more reliable automation systems.

## Core capabilities

- Required field validation
- Duplicate identifier detection
- Data type validation
- Data completeness checks
- Business rule validation
- Action allowlists
- Configurable financial thresholds
- Automated PASS / FAIL decisions
- Fail-closed workflow design

## Architecture

    AI Agent / Data Source
              |
              v
    AEGI Validation Layer
              |
              v
         Decision Gate
          /       \
        PASS      FAIL
          |         |
       Execute     Block

## Available API

### AEGI Data Integrity Checker

Available on the Apify Store:

https://apify.com/aegi-intelligence/aegi-data-integrity-checker

Designed for automated data validation through API and MCP integrations.

## n8n Workflow Library

Explore our [n8n integration library](./n8n).

| Workflow | Purpose |
| --- | --- |
| AI Agent Output Validation Gate | Validate AI-generated records before downstream execution |
| [E-commerce Order Integrity Gate](./AEGI-Ecommerce-Order-Integrity-Gate-public.json) | Validate orders before simulated fulfillment |
| CRM Data Integrity Checker | Validate customer records before simulated CRM insertion |
| AI Agent Pre-Execution Validation | Validate proposed actions against authorization policies and financial thresholds |

All four workflows have been tested with:

- Valid input data
- Invalid input data
- API error scenarios

Each workflow includes synthetic demonstration data and credential configuration instructions.

## Make Integration

Import the [AI Agent Output Validation Gate blueprint](./make/AEGI-AI-Agent-Output-Validation-Gate-public.blueprint.json) into Make. Follow the [setup instructions](./make/README.md) to configure your own Apify credentials.

## Quick Start (n8n)

1. Download a workflow JSON file from the n8n directory, or use the linked e-commerce workflow above.
2. Import it into your n8n instance.
3. Obtain your Apify API token.
4. Configure Header Auth credentials.
5. Select your credentials in Call AEGI Validator.
6. Execute the workflow.
7. Review the validation decision.

Apify usage charges may apply.

## Integration Roadmap

| Platform | Status |
| --- | --- |
| Apify API | Operational |
| Apify MCP | Available |
| n8n | Four tested workflows |
| n8n Template Library | First template under review |
| Make | Tested blueprint available ([setup](./make/README.md)) |
| Python | Planned |
| JavaScript | Planned |

## Security and Reliability

AEGI workflows are designed to prevent downstream execution when validation fails or verification is incomplete.

No personal API credentials are included in this repository.

These integrations are tested prototypes, not certified production security systems. Developers must adapt validation policies and conduct appropriate testing before production deployment.

## License

The integration files in this repository are distributed under the MIT License.

Access to the hosted AEGI validation service is governed separately by its applicable service terms and pricing.

## About AEGI

AEGI develops automated validation infrastructure for the emerging agentic economy.

Our mission is to make automated operations more reliable by introducing integrity checks before execution.

**AEGI — Validate before you execute.**

## AEGI Discovery — public machine interfaces

Experimental read-only capability discovery service (one curated provider; not a universal registry).

- MCP: https://aegi-integrations.malglaivecyril.workers.dev/mcp
- OpenAPI: https://aegi-integrations.malglaivecyril.workers.dev/openapi.json
- Machine manifest: https://aegi-integrations.malglaivecyril.workers.dev/.well-known/aegi-discovery.json
- Catalog: https://aegi-integrations.malglaivecyril.workers.dev/catalog
- Official MCP Registry identity: `io.github.aegi-intelligence/aegi-discovery`

Clients may connect using Streamable HTTP, list the tools and call `discover_services` or `list_services`. Discovery is free of execution and payment side effects. Results are unverified candidates; the caller must independently verify suitability, authorization and actual cost before invoking a provider. Third-party registration is disabled in this discovery API. A2A 1.0 and 0.3 are available through the public Agent Cards above; ANP is not implemented.

## Four-axis AEGI program

- [Broadcast — machine-readable endpoint inventory](./broadcast/endpoints.json)
- [Connect — dependency-free Python discovery client](./connect/discovery_client.py)
- [Discovery — public read-only API](https://aegi-integrations.malglaivecyril.workers.dev/catalog)
- [Intelligence — experimental evidence ledger](./intelligence/evidence.json)

[Operational roadmap and evidence criteria](./strategy/FOUR-AXES.md). Controlled tests are not independent acquisition; paid conversion must be verified separately.


## Discover the USDC transfer verification service

Use the MCP tool `get_transfer_verification`, or search `POST /discover` for “verify an Optimism USDC refund by transaction hash, recipient and amount”. The discovery tool returns instructions and does not authorize payment.

The check compares a finalized native USDC transfer on Optimism Mainnet with the expected hash, recipient and amount. The x402 service fee is 0.01 USDC on Base Mainnet. Use the live `PAYMENT-REQUIRED` header for payment terms.

- [OpenAPI](https://aegi-integrations.malglaivecyril.workers.dev/openapi.json)
- [Machine-readable x402 manifest](https://aegi-integrations.malglaivecyril.workers.dev/.well-known/x402.json)


### AEGI IBAN Integrity
- `POST /validate-iban`: x402 V2 exact USDC on Base, 0.01 USDC per conclusive structural check. Discover via `GET /validate-iban`, catalog, x402 manifest and MCP `get_iban_integrity_offer`.
- Submit only `{"iban":"<IBAN>"}` in the HTTPS JSON body. No submitted IBAN in request URLs, headers, payment metadata or MCP discovery. No raw IBAN retained or returned. Scope: national format and MOD-97, **not** ownership, account existence, payee verification or execution authority.
- See [qualification, privacy and recovery contract](guards/iban/README.md).

### Capability discovery ranking

`POST /discover`, `POST /match`, and the free MCP tool `discover_services` use the same deterministic `intent-v2` ranking and current runtime configuration. `GET /catalog` publishes `search_tags` for available offers. A ranking score is relative relevance, not confidence, certification, or payment authorization. Specific capabilities are prioritized over generic JSON matching; language variants (including accented French and several IBAN phrases in other European languages) are normalized. Discovery respects the selected protocol, budget, input count and mainnet/pilot flags. An unavailable or unsupported specific service does not silently route to an unrelated asset. In particular, account ownership/existence, fiat settlement, duplicate-payment prevention, invoice-to-payment validation, and unsupported crypto chains are not inferred from generic checks. HTTP discovery and MCP tools are free and do not initiate a purchase. Test: `node --test payments-lab/discovery-ranking.test.mjs`; after release: `node payments-lab/qualify-discovery-ranking.mjs` (tagged synthetic unsigned requests).
