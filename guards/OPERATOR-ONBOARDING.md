# AEGI Three Guards — operator onboarding

Early access only; no real charge or production activation at this stage. First qualify a recurring payment or execution workflow, obtain operator consent and register its public keys through an authenticated channel. Do not publish private keys, signed payment authorizations, customer information or actual invoices in GitHub issues.

## Generate keys in the operator's own trusted environment

Node 22:
```sh
node guards/operator-onboarding.mjs init your-operator-scope /path/to/new-private-directory
```
Choose an unused directory outside the repository, with restricted access. Use an OS-protected keystore in production. Four distinct Ed25519 keys are generated locally. Share only public-keys.json privately with the verified AEGI onboarding contact; never the PEM files. The operator must independently verify actual mandates, budget state and receipts before signing. The included signOperatorAssertion primitive is an example, not an authorization or evidence verifier.

## First acceptance scenario

1. Agree on a synthetic invoice and expected beneficiary, amount, budget and command. Test allowed, exceeded-budget, changed-beneficiary and stale-proof cases.
2. Run the existing preview qualification: node guards/qualify-remote-preview.mjs. This performs no settlement.
3. Separately arrange a consented testnet payment with the operator's own test-only wallet. Confirm exact terms: Base Sepolia (eip155:84532), 1000 USDC atomic units (0.001 test USDC), pinned recipient, x402 V2. Never fund this with real assets. Save one private recovery key and the identical request before signing. Verify the response and on-chain receipt; retry only the identical request with the same authorization or recovery key. Stop and reconcile on uncertainty. Do not sign a new payment for an unresolved attempt.
4. Production key onboarding, privacy/security review, live settlement and recovery validation, and separate release approval remain mandatory. No production key or mainnet fee is enabled by this kit.

Target price after qualification: 0.01 USDC per completed hosted advisory check on Base Mainnet. The host retains execution authority and budget reservation; a hosted PASS is not authorization. 
