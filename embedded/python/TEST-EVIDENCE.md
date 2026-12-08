# Offline regression evidence — 2026-12-08

Command: `python -m unittest -v` in a local isolated test directory.

The local source copies were verified using `git hash-object` against the GitHub blobs:
- `aegi_gate.py`: `549208a1cb60f4bf454a81eaacd554a2aad32fc0`
- `test_aegi_gate.py`: `baee5b587d80980281b577bc894221feeb1800ca`

Observed output:
```text
test_block (test_aegi_gate.GateTests.test_block) ... ok
test_duplicate_result (test_aegi_gate.GateTests.test_duplicate_result) ... ok
test_opt_in_required (test_aegi_gate.GateTests.test_opt_in_required) ... ok
test_pass (test_aegi_gate.GateTests.test_pass) ... ok

Ran 4 tests in 0.001s
OK
```

The block test includes eight simulated malformed, incomplete, negative or unavailable response cases. These tests use injected transport responses, not the live Apify service. No hosted calls, actual payments or real downstream actions were executed. This evidence does not establish production readiness, runtime latency, framework compatibility, external adoption, response authenticity or request-content correlation. The n8n and OpenAI Agents SDK examples remain untested.
