# Release readiness — 0.1.0 development track

## Verified offline, 2026-12-08
- Python: 4/4 unit tests pass; JavaScript: 12/12 unit tests pass. Re-executed against source and test blobs already recorded in the corresponding evidence files.
- Python wheel built with pip wheel --no-deps --no-build-isolation --no-index, then installed into an isolated target with --no-index. An injected PASS simulation through the installed module returned the expected synthetic record. pyproject.toml blob 16f7ff811c89f04631f79ccd4e36c074d5c635c0.
- npm pack --dry-run --offline --ignore-scripts succeeded with local module, package metadata and MIT license. The local dry-run omitted README.md; rerun from complete checkout before release. package.json blob 8cda80719fd07347ebc243e926af98b8dd8a8fde.
- Package license blob 826218f307a4514e86cb1a7eb3b5bb28477f6b4d in both directories.
- No hosted call, registry publication or payment.

## Remaining release gates
1. Test imported n8n subworkflow, including parent failure handling and explicit paid-call opt-in.
2. Execute OpenAI Agents SDK, LangChain and LangGraph examples with pinned compatible dependencies and simulated transport; verify denied responses cannot invoke downstream action. These dependencies were unavailable in the offline test environment. Framework examples are not native middleware integrations.
3. Verify live API contract, request/result correspondence, run-level summary, actual latency and costs in a separately authorized limited synthetic pilot. Treat billing and business authorization as independent.
4. Review privacy, security, service terms, provider rate limits, retries/idempotency and package naming/ownership. Verify registry namespace and configure publisher credentials; npm package remains private by default. No registry publication claimed.
5. Review and merge draft PR only after acceptance checks. Protocol 0.1 is an experimental draft, not an adopted standard.

## First external pilot
Ask one independent workflow operator to install the gate in a persistent low-risk workflow. First run offline simulated PASS and FAIL cases. Then, only with their approval and spending limit, perform a hosted pilot with synthetic or approved minimized data. Measure successful paid calls, repeated calls per integration, latency, failures, and contribution margin. Controlled tests and discovery traffic are not customer demand. Require verifiable payment and independent usage before claiming commercial validation.
