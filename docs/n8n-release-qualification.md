# AEGI n8n release qualification — HOLD (2026-12-08)

Candidate: n8n-nodes-aegi-validation 0.1.0, tested source commit
568852a0fb5f3d843b65fc057c95a2df5a8e3320. GitHub candidate checks:
https://github.com/aegi-intelligence/aegi-integrations/actions/runs/48095669449

## Evidence and risk
Operator's Windows transcript: build success, lint exit 0, four offline
regression tests pass, pack dry-run nine files (~4 KB compressed).
No real n8n execution or live paid validation has been qualified.

Production npm audit reported three high-severity entries from one advisory
chain: n8n-workflow 3.5.2 -> @n8n/expression-runtime 1.5.2 -> zod 3.25.76.
The npm latest expression-runtime manifest pins zod 3.25.76. Full development
audit reported 27 entries (1 critical, 15 high, 11 moderate); individual
development advisories have not all been reviewed. The dry-run is not a fix.
Advisory: https://github.com/advisories/GHSA-mrhx-c7xc-m3w5
Affected range <4.6.6; patched 4.6.6 per advisory. Availability risk (CVSS 8.2).
AEGI does not directly import Zod; it does import n8n-workflow at runtime.
The peer is supplied by the host or resolved by npm; a local override or
clean local audit cannot establish security of the host. Do not force Zod 4
into a Zod 3 dependency tree or downgrade n8n to evade the audit.

## Release gates (all required)
- [ ] Obtain upstream compatible fix or documented evidence resolving the advisory; re-audit exact supported host and dependency tree. No unresolved high/critical production findings under current policy.
- [ ] Review full development audit and mitigate critical/high build-chain risks before using the build for distribution.
- [ ] Set a tested, supported n8n-workflow peer range; generate and commit a reviewed lockfile for CI. Do not bundle the host or add runtime dependencies just to hide a finding.
- [ ] In a disposable, supported n8n instance bound to localhost, install exact built artifact; no production credentials, no public exposure, synthetic data only. Test node discovery, credential UI, default-disabled paid gate, single record allowlist, negative/malformed/unavailable replies, and Stop Workflow behavior. Use mocked transport for these checks; an actual live response/pricing test requires separate spending approval.
- [ ] Establish live response correlation, pricing and operator consent with separately authorized test; keep independent business authorization and idempotency.
- [ ] Review package name availability/ownership, contents, README, provenance, and explicit experimental alpha tag; no claim of official verification or production readiness.
- [ ] Rotate previously exposed credentials/recovery codes; maintainer confirms account security.
- [ ] Maintainer explicitly approves removal of private:true and enables protected npm release environment. No direct local publish.

## Planned release route
Manual GitHub Actions workflow publish-npm-n8n.yml. Build with locked
dependencies, scripts disabled on install, audit and regression gates, then
transfer only the checked tarball into separate staging job. OIDC stage-only
trusted publisher; no long-lived token. npm account owner reviews staged package
and approves with 2FA. Verify public package provenance before n8n Creator Portal
submission. npm does not charge per download; adoption/payment is not established.

First-package bootstrap: npm trusted publisher is configured in package settings.
If the name is not registered, confirm npm's supported staged-first-package
bootstrap and whether placeholder registration permits trusted publishing before
using it. Do not publish an unprovenanced public version merely to claim a name.
No staging, publication, paid calls or account configuration authorized by this
document. Manual dispatch is unavailable until workflow exists on default branch.

References:
- https://docs.npmjs.com/trusted-publishers/
- https://docs.npmjs.com/staged-publishing/
- https://docs.npmjs.com/generating-provenance-statements/
- https://docs.n8n.io/integrations/creating-nodes/build/reference/verification-guidelines/
