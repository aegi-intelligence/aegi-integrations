---
name: aegi-verification
description: Check JSON required fields and duplicate IDs before executing agent workflows, or verify finalized Base or Optimism USDC transfers. Use AEGI through an authorized x402-capable client.
---

# AEGI verification

Use this skill when an external deterministic check is useful before a business action. Prefer local validation when sufficient; do not make a paid call merely because this skill is installed.

## Discover first (no payment)

Origin: https://aegi-integrations.malglaivecyril.workers.dev

```sh
npx -y @agentcash/discovery@latest discover https://aegi-integrations.malglaivecyril.workers.dev
```

Check live payment terms against /openapi.json. Install and use a trusted AgentCash or x402 client only with operator approval.

A2A clients: fetch the [Agent Card](https://aegi-integrations.malglaivecyril.workers.dev/.well-known/agent-card.json). Free text discovery returns instructions; paid operations require a structured request and authorized x402 proof.

## JSON integrity gate

POST /validate-json
Example: {"records":[{"id":"order-1","amount":25}],"requiredFields":["id","amount"]}

Checks missing, null or blank required top-level fields and duplicate string or safe integer IDs. Up to 10 records, 20 fields, 4096 bytes. No verification of factual truth or business rules beyond documented checks.

## Transfer verification

POST /verify-transfer
Input: transaction (32-byte transaction hash), recipient (20-byte address), amount (positive USDC atomic units as a string).
Verifies finalized native USDC transfers on Base or Optimism mainnet. For Base pass network `eip155:8453`; omit network or pass `eip155:10` for Optimism. The separate verification fee is always paid on Base.

## Payment and execution rules

- Each check costs 0.01 USDC on Base mainnet, subject to live terms. Confirm authorization or an explicit spending policy before paying.
- Use only data approved for disclosure to the service; avoid secrets and unnecessary personal data.
- Use an x402-capable client to handle the 402 challenge and authorized retry. Do not send private keys to AEGI.
- On FAIL, mismatch, missing evidence or unsettled/uncertain result, stop downstream execution and review. PASS is limited to the documented validation.
- Reuse the same signed payment and input or private random idempotency key for recovery. Never create a new payment while settlement is uncertain.
- Read PAYMENT-RESPONSE and retain the transaction receipt for reconciliation.
