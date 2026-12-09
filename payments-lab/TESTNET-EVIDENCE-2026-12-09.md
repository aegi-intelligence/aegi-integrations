# Native MPP testnet qualification — 2026-12-09

Controlled local test, not customer revenue. No mainnet funds.

- SDK: mppx 0.22.10 / viem 2.58.10; native Payment authorization, no x402 client fallback.
- Local Windows: 10/10 challenge and signed settlement simulation tests passed.
- Real facilitator: PayAI, Base Sepolia eip155:84532.
- Operator terminal: HTTP 200 / native receipt present; independent RPC matched one USDC transfer.
- Independent read-only Blockscout verification: status ok, result success, block 69397070, timestamp 2026-12-09T07:28:02Z, 173 confirmations at inspection.
- Token: 0x036CbD53842c5426634e7929541eC2318f3dCF7e, amount 10000 (0.01 test USDC).
- Transaction: 0xbd81e862ffbbb5d171199d65a6f504eb7e07e15afcb5bf359d5b3d584adc5329
- Explorer: https://base-sepolia.blockscout.com/tx/0xbd81e862ffbbb5d171199d65a6f504eb7e07e15afcb5bf359d5b3d584adc5329

The explorer independently confirms the transfer, while the native protocol and HTTP receipt are evidenced by the operator's terminal and the reviewed client code. No private keys, signed credentials or secrets are recorded here. Do not replay the purchase. Production still requires Worker runtime compatibility, secret provisioning, durable shared settlement exclusion with x402, independent security review and a separately authorized mainnet pilot. AP2 compliance and external adoption are not established.
