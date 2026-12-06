# AEGI paid JSON validation — isolated sandbox prototype

Run `node prototype/paid-json-validation.test.mjs`.

This prototype is deliberately not imported by the production Worker. It uses injected verification, settlement, confirmation, digest and journal adapters. Tests use fake signatures, fake transaction hashes, an in-memory journal and no external network. The proposed quote is 0.001 test USDC per record, maximum 100 records; this is not a new commercial price. The validator currently checks missing required fields and duplicate string/number IDs.

Release gates: integrate a maintained x402 v2 HTTP adapter, validate the actual facilitator and authorization validity windows, implement a durable atomic journal with cryptographic digest and private data minimization, implement independently verified on-chain confirmation and recovery of pending settlements, bound raw request bytes before parsing, rate-limit and test abuse, provide a discoverable endpoint and accurate MCP/OpenAPI metadata, and run testnet integration and restart/recovery tests before any production rollout. No real funds or production changes are authorized by this branch. Existing Apify and transfer-verification services remain unchanged. Do not merge or deploy this as a functional payment endpoint.
