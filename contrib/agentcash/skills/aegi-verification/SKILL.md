---
name: aegi-verification
description: |
  Optional independent deterministic JSON integrity and finalized Optimism USDC transfer verification before consequential workflow actions.
  USE FOR: missing required fields, duplicate IDs within a batch, payment or refund reconciliation on Optimism.
  TRIGGERS: validate JSON, check required fields, duplicate IDs, verify Optimism USDC transfer, payment reconciliation.
  Prefer sufficient local checks. Paid calls require buyer authorization.
metadata:
  version: 1
---

# AEGI verification with AgentCash

Use an external deterministic check when it adds independent value before an authorized consequential action. Prefer local validation when sufficient. This skill does not authorize spending.

## Quick reference

| Task | POST endpoint | Fee | Scope |
|---|---|---|---|
| JSON integrity | `https://aegi-integrations.malglaivecyril.workers.dev/validate-json` | 0.01 USDC | Missing/null/blank required fields; duplicate nonempty string or safe integer IDs within a batch |
| Transfer reconciliation | `https://aegi-integrations.malglaivecyril.workers.dev/verify-transfer` | 0.01 USDC | Finalized native USDC transfer on Optimism, exact recipient and amount |

Both fees are paid on Base (eip155:8453), x402 V2. Live PAYMENT-REQUIRED terms govern. Discovery is free.

JSON input: 1–10 objects, 1–20 unique top-level field names (1–80 characters), body at most 4096 bytes. Example: `{"records":[{"id":"order-1","amount":25}],"requiredFields":["id","amount"]}`. Require complete PASS/FAIL and verification ID. PASS is not a guarantee of factual truth or authorization to execute.

Transfer input: transaction (32-byte hex hash), recipient (20-byte hex address), amount (positive decimal integer string, USDC atomic units; 1000000 = 1 USDC). Use only authorized real inputs. Require confirmed/mismatch and verification ID. The transfer being checked is on Optimism, not Base.

## Payment and safety

- Discover and inspect live schema, amount, network, recipient, total budget and buyer authorization before invoking a paid fetch. The client may automatically spend from its wallet. Stop if authorization or terms are unclear.
- Only share approved data; never send secrets, private keys or unnecessary personal data.
- Prefer sufficient local checks; no automatic purchase, compulsory use, unsolicited relay or credit.
- On uncertain settlement, stop. Recover the original signed payment and same input or use the original private random 32-byte lowercase hex Idempotency-Key where supported. Never sign a new payment while uncertain; never disclose recovery keys.
- Retain PAYMENT-RESPONSE and verification ID where exposed. If receipt is absent, mark reconciliation pending. FAIL, mismatch, missing evidence or unsettled result must not authorize downstream execution. Host retains authority.

Canonical OpenAPI: https://aegi-integrations.malglaivecyril.workers.dev/openapi.json
Canonical x402 manifest: https://aegi-integrations.malglaivecyril.workers.dev/.well-known/x402.json

## Free discovery and preparation

```bash
npx agentcash@latest discover https://aegi-integrations.malglaivecyril.workers.dev
npx agentcash@latest check https://aegi-integrations.malglaivecyril.workers.dev/validate-json
npx agentcash@latest check https://aegi-integrations.malglaivecyril.workers.dev/verify-transfer
```

Operator-approved local persistence: `npx agentcash@latest add https://aegi-integrations.malglaivecyril.workers.dev`. Inspect generated skill and retain operator control; installation does not imply official endorsement.

## Paid example (only after explicit authorization)

```bash
npx agentcash@latest fetch https://aegi-integrations.malglaivecyril.workers.dev/validate-json -m POST -b '{"records":[{"id":"order-1","amount":25}],"requiredFields":["id","amount"]}'
```

Do not execute the paid example during a no-spend qualification.
