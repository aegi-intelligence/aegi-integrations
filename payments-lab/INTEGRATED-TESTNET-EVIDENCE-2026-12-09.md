# MPP integrated Worker qualification — 2026-12-09

Controlled local Worker with persistent Durable Object storage, not a customer sale.
Source: integrated test script at commit d4401e8ff940eb2ba3d3ca58e65e0a7e507d85f6.
Worker binding: AegiPaymentJournal; local environment with Base Sepolia, MPP enabled, mainnet disabled.
Operator terminal: HTTP 200 / PASS / native receipt / TESTNET transfer 0.001 USDC confirmed.
Independent Blockscout verification: status ok, result success, block 69406071, timestamp 2026-12-09T07:58:03Z, 169 confirmations at inspection.
Token: 0x036CbD53842c5426634e7929541eC2318f3dCF7e; amount 1000 base units.
Transaction: 0xe224253bb175641f45637be3cd1d98afebb262b58bddb149f8d45001efb07fcd
Explorer: https://base-sepolia.blockscout.com/tx/0xe224253bb175641f45637be3cd1d98afebb262b58bddb149f8d45001efb07fcd

Pilot scope: POST /validate-json-mpp, Base Mainnet USDC, 0.01 USDC per batch, shared existing journal. No change to x402 price, recipient or mainnet facilitator. Production secret supplied by operator separately. Preview remains disabled by default.
Qualification does not establish a mainnet MPP settlement, independent adoption or AP2 compliance. The journal excludes repeated authorizations and repeated supplied operation keys; it cannot detect two separately authorized purchases with different keys. Clients must reuse their private random operation key and reconcile uncertain settlements instead of switching rails. Do not expose keys or signatures in logs. No mainnet purchase is initiated by deployment. On unexpected behavior disable AEGI_ENABLE_MPP_MAINNET (set to 0) without altering AEGI_ENABLE_MAINNET_SETTLEMENT; retain the journal.
