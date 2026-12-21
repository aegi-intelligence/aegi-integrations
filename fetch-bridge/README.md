# AEGI Fetch Bridge — discovery-only pilot

Reuses the existing @aegi-intelligence external A2A registration. Official SDK: https://docs.agentverse.ai/documentation/launch-agents/agentverse-sdk/a-2-a-agents

Mailbox mode is deliberately selected: no inbound public port is required, but a continuously running approved host is necessary. AEGI payment endpoints remain unchanged. The bridge answers questions with fixed, limited purchase guidance, never verifies, signs, forwards arbitrary input, invokes payments, or claims successful settlement. No LLM dependency.

## Qualification (no credentials or network calls in unit tests)
From this directory, run:
```
python -m unittest -v test_replies
python -m py_compile main.py replies.py
```
Install dependencies in an isolated venv on an authorized host only after checking the available SDK version and dependency compatibility. Record the resolved versions and audit before starting. The SDK version comes from earlier onboarding; runtime imports and API compatibility are not yet established.

## Activation gate
Recover the original AGENT_URI from the existing Agentverse onboarding or operator secret store. It is not the public agent address; do not generate a new identity, publish the URI, pass it in command line arguments, or paste it into chat. Confirm the URI corresponds to the existing handle in the operator UI. Store via a protected environment file/secret store on an existing authorized host (TITAN only if reachable and already funded). Run main.py under an unprivileged user with a service supervisor; no auto-purchase credentials. Verify quotas and costs first; do not provision new infrastructure. Do not start a parallel process with the same identity.

After local/runtime qualification and approved start, use Agentverse registration evaluation and Testing. Confirm existing address, Active state, ACP registration, a real discovery response, no paid call, and persistent restart behavior. Rollback: stop the service; preserve registration and all existing payment infrastructure. No production Worker code changes.
