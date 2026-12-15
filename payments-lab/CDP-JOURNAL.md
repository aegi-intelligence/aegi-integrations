# CDP shared journal integration

Live read-only supported probe returned HTTP 200 on Base and Base Sepolia, exact x402 V2. This does not certify verification or settlement.

## Activation controls (all absent/off by default)
- AEGI_ENABLE_CDP_TESTNET=1: CDP on explicitly selected HTTP operations in exact Cloudflare testnet previews only. No live mainnet settlement.
- AEGI_ENABLE_CDP_MAINNET=1: CDP on selected mainnet operations, only after testnet settlement/replay and cost qualification.
- AEGI_CDP_ROUTES: comma-separated canonical routes, default /validate-json,/verify-transfer. Other routes use the existing facilitator. Set only after qualification.
- AEGI_ENABLE_CDP_INTERNAL=1: separate mainnet MCP/A2A gate. No HTTP Bazaar attribution for internal calls.
- AEGI_ENABLE_CDP_GUARDS=1: separate guard gate; still subject to the existing guard enablement and signed-input controls. /guard-check must also be listed in AEGI_CDP_ROUTES. Not an authorization to enable Guards.
- MPP keeps its existing path; no client-supplied ingress flag can select CDP.

The journal records the facilitator selected for a new reservation before irreversible settlement. Migration adds one column, preserving legacy rows. A failed or uncertain settlement never falls back to another facilitator; replay recovers via existing on-chain evidence, and shared authorization uniqueness remains enforced.

Offline tests use synthetic credentials, mocked network and an in-memory SQLite journal. No signed live operation, testnet settlement, paid proof, fee or actual indexing is represented by those tests. Before activation verify exact preview, CDP /verify and /settle on testnet with explicitly authorized test funds, receipt and replay, then confirm production pricing and marketplace metadata. Never expose API secrets. Disable flags to stop new CDP settlement attempts; unresolved reservations continue recovery only.
