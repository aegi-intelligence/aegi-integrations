# JavaScript / Node.js embedded validation (experimental)

The dependency-free ESM adapter wraps an operator-selected action with an opt-in hosted AEGI data-integrity check. Use Node.js 22 (the tested runtime).

## Offline regression tests

Run `node --test aegi-gate.test.mjs` in this directory.

Observed on 2026-12-08, Node.js v22.16.0:
- 12 tests passed; 0 failed, 0 skipped.
- Source Git blob: `ab7c8bbfde6d3d62e0ef4754af84f7396db41033`
- Test Git blob: `5019d0ba4d7c00345af0a1f1273e91e25de20a3e`

Both GitHub blob identifiers were checked against the locally executed source and tests. Tests inject simulated responses and exercise decision logic, not the live HTTP transport. No API charge or payment was incurred.

## Offline demonstration

```js
import { executeValidated } from './aegi-gate.mjs';

const result = await executeValidated(
  record => ({ simulated: true, record }),
  { id: 'demo-1', amount: 42 },
  {
    requiredFields: ['id', 'amount'],
    fieldTypes: { id: 'string', amount: 'number' },
    allowPaidCall: true, // opt-in flag; this demo uses only an injected test transport
    transport: async () => [{ index: 0, status: 'PASS', issues: [] }],
  },
);
console.log(result);
```

For a hosted pilot, remove the injected test transport, configure APIFY_TOKEN securely, confirm provider pricing, authorize disclosure and spending, and use synthetic data. By default paid calls are blocked. The adapter does not authorize payment or replace business checks, identity verification, privacy review, or action idempotency.

Flat scalar fields must be explicitly allowlisted. The action receives the same frozen snapshot sent for validation by the trusted default transport. The injected transport is for controlled tests only. No automatic retries. Live HTTP behavior, provider response correspondence, policy/version binding, real latency and billing require separate verification before production. TypeScript, npm publication and framework-specific native integration are not implemented here.

## Pilot acceptance

An independent operator selects one recurring low-risk workflow, tests the gate on synthetic data, checks failure handling and authorizes a limited hosted pilot only after reviewing cost. Measure external repeated calls, blocked actions, actual paid usage, latency and marginal cost. Do not equate this local test evidence with adoption.
