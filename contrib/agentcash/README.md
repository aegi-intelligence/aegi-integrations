# AgentCash skill contribution candidate

Upstream: https://github.com/Merit-Systems/agentcash-skills/issues/59 (open; maintainer response pending as of 2026-12-15).

Copy the two candidate SKILL.md files into the corresponding upstream CLI and MCP directories only after maintainer review; confirm whether plugin/index integration is needed. This is a documentation-only candidate, not an official AgentCash integration. Do not merge this branch to deploy any payment or service changes.

Qualification: upstream documented CLI discover/check/add and MCP discover_api_endpoints/check_endpoint_schema/fetch signatures reviewed. Public canonical OpenAPI and x402 manifest previously checked. Runtime AgentCash CLI installation and discovery remain untested because the local environment could not resolve npm or the public origin. No paid calls performed.

Acceptance gates: run discovery and check both endpoints with no funded wallet; verify schema, exact fee, Base network, and result contract; inspect operator-approved generated local skill; record version and output. A paid settlement and recovery test requires separate explicit authorization. Never count controlled tests as independent sales. No price changes, no automatic purchase, no publication of confidential strategy.
