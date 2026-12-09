# AEGI Embedded Validation — experimental integration track

## Objective
Embed a deterministic data-integrity check in operator-controlled execution paths, not in an agent's optional tool-selection prompt.

## First adapter: Python
Run offline regression tests:
```sh
cd embedded/python
python -m unittest -v
```

The example below is opt-in and may incur Apify usage charges. Set APIFY_TOKEN securely, confirm provider pricing, authorize disclosure of the selected fields, and apply separate business authorization and spending limits before enabling the call.

```python
from aegi_gate import execute_validated

def simulate(record):
    return {"simulated": True, "record": record}

result = execute_validated(
    simulate, {"id": "demo-1", "amount": 42},
    required_fields=["id", "amount"],
    field_types={"id": "string", "amount": "number"},
    allow_paid_call=True,
)
```

The adapter sends one JSON record to the hosted AEGI API and requires exactly one index-0 PASS with no issues. It blocks on incomplete, malformed or failed results and transport errors. No retries or payments are automatically authorized. It is an experimental integrity gate, not a production authorization, anti-fraud or settlement system. The application must enforce action-specific business policies, consent, idempotency, privacy, and limits independently. Before production, confirm live response correspondence and run-level summary, service latency, reliability, and pricing.

## Level 3 — recurring workflow integrations
- n8n: refactor the tested gate into an operator-owned reusable sub-workflow, then call it immediately before a selected external action. Require an explicit PASS and block on errors.
- Make: share the same validation contract and add error handling before irreversible actions.
- Python: use the adapter above in a controlled simulation, then an opt-in hosted pilot.
- Evidence: one independent operator integrates the gate into a persistent workflow, executes it repeatedly, and reconciles usage and payment.

## Level 4 — framework middleware
- LangChain: implement sync and async tool-call middleware for operator-selected tools using a sanitized argument mapping.
- OpenAI Agents SDK: implement pre-execution function-tool guardrails or controlled tool wrappers; do not rely on parallel agent-level checks for irreversible actions.
- Framework-specific integration tests must show that blocked, timed-out, and malformed validation responses never invoke the selected action.
- Evidence: independent developers install and use the adapters in persistent workflows. Native upstream adoption is a separate milestone.

## Level 5 — interoperable validation contract
Draft and version a vendor-neutral pre-execution contract specifying request correlation, schema and policy versions, PASS/FAIL/INCOMPLETE, audit reference, latency budget, and failure handling. Keep payment and authorization separate from integrity decisions. Add conformance tests and invite external implementers. A public draft is not an adopted standard.

## Evidence and economics
Track active external integrations, repeated invocations per integration, successful paid validations, latency percentiles, errors, false blocks, cost per validation and realized contribution margin. Exclude controlled tests and discovery traffic from paid demand. No new spending or production change is authorized by this roadmap.

## References
- https://docs.n8n.io/flow-logic/subworkflows/
- https://openai.github.io/openai-agents-python/guardrails/
- https://reference.langchain.com/python/langchain/agents/middleware

## Contract 0.2 candidate SDKs
The Python module `aegi_contract` and JavaScript subpath `./contract` expose
`execute_contract_validated` / `executeContractValidated`. The operator supplies
a trusted transport and independent authentication callback, explicitly opts in,
and defines the allowlisted fields, policy, action and time budget. The adapter
generates a request ID, retains exact request bytes, checks the authenticated
correlated verdict and executes the original validated snapshot only on PASS.
A transport must enforce its own deadline and never retry an uncertain payment.
There is no default hosted 0.2 validator, automatic payment, or trust shortcut.
Offline tests use synthetic fixtures; the callbacks in those tests are not
production authentication. Existing n8n and framework integrations still use
the experimental hosted Apify adapter, not the new wire contract.
The candidate SDK source versions are Python 0.2.0a1 and JS 0.2.0-alpha.1;
this does not publish either registry package.
See [draft 0.2](protocol/PRE-EXECUTION-VALIDATION-draft-0.2.md).
The read-only public discovery path is /.well-known/aegi-validation.json.
