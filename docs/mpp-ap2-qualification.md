# AEGI payment interoperability: MPP and AP2

Status: isolated qualification, not a live payment offer. Existing x402 settlement remains authoritative.

## MPP
Use the official mppx SDK, starting with EVM Base Sepolia and a distinct testnet recipient. MPP-native HTTP uses WWW-Authenticate: Payment, Authorization: Payment and Payment-Receipt. The lab only generates challenges; it rejects all credentials. It is not wired into the production Worker. Reference: https://mpp.dev/blog/evm-x402-support and https://developers.cloudflare.com/agents/tools/payments/mpp/accept-payments/.

Before paid sandbox: provision dedicated testnet recipient and secret, lock dependencies and audit them, pin the SDK; verify chain, token, amount and challenge expiry; implement durable replay protection and a unique operation identifier across payment rails. Before mainnet: qualify actual native MPP clients, verify receipt-to-operation binding and chain finality, reject duplicate, expired, wrong-recipient/amount/network and altered-payload credentials; qualify concurrent retries and uncertain settlement recovery. No fallback to a second charge when the first is indeterminate. Keep existing x402 journal intact until shared cross-rail idempotency is proven. Distinguish MPP-client x402 compatibility from native MPP settlement. Cards/Stripe and sessions/subscriptions require separate pricing, credentials and qualification.

## AP2
AP2 supplies authorization evidence, not settlement. Use the actual AP2 merchant role and commerce protocol. AEGI must generate a signed Checkout JWT for the priced operation and bind the closed Checkout Mandate to its hash. Verify the trusted issuer, signature, key binding, open-mandate constraints and expiration according to the specification; verify purchase scope, exact amount/currency and operation identity. Payment Mandate/payment token verification is performed by the appropriate credential provider/network/merchant payment processor. Return signed checkout receipts and reconcile processor settlement independently. Do not equate any header, JSON claim or signature-presence signal with authorization. Never accept a caller-selected trust key. Do not require AP2 on existing x402 traffic until a reviewed integration is ready.

No AP2 verifier or trusted provider has been configured. No claim of AP2 compliance or new payable route is made. Select a real trusted provider and pin official schema/SDK version before implementing. Test tampering, issuer/key mismatch, expired/replayed mandates, altered checkout hash, merchant or amount mismatch, unauthorized recurrence, overlapping limits, and processor rejection. Keep sensitive mandates/tokens out of logs.

References:
- https://ap2-protocol.org/ap2/specification/
- https://ap2-protocol.org/ap2/checkout_mandate/
- https://ap2-protocol.org/ap2/payment_mandate/
- https://ap2-protocol.org/ap2/implementation_considerations/

## Release gates
1. PR16 transport checks and live unsigned preview smoke tests.
2. Isolated MPP challenge tests, dependency review and locked build.
3. Paid testnet only after dedicated configuration and explicit test authorization.
4. AP2 trust and verifier integration, negative and replay tests.
5. Controlled rollout with rollback, no change to price or production recipient; independently confirm actual settlement and successful response.
