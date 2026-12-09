"""Experimental hosted AEGI pre-execution gate. No network use on import."""
import copy
import json
import math
import os
import urllib.request

ENDPOINT = "https://api.apify.com/v2/acts/aegi-intelligence~aegi-data-integrity-checker/run-sync-get-dataset-items"

class ValidationBlocked(RuntimeError):
    """The proposed action was not authorized by this integrity gate."""

def _post(payload, token, timeout):
    request = urllib.request.Request(
        ENDPOINT, data=json.dumps(payload, allow_nan=False).encode("utf-8"),
        headers={"Authorization": "Bearer " + token,
                 "Content-Type": "application/json"}, method="POST")
    # No automatic retry: a request may already have incurred a charge.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=timeout) as response:
        raw = response.read(2_000_001)
        if len(raw) > 2_000_000:
            raise ValidationBlocked("Oversized validation response")
        return json.loads(raw)

def require_pass(results, expected):
    if (type(expected) is not int or expected < 1 or
        not isinstance(results, list) or len(results) != expected):
        raise ValidationBlocked("Incomplete validation response")
    seen = set()
    for row in results:
        if not isinstance(row, dict):
            raise ValidationBlocked("Malformed validation result")
        index = row.get("index")
        if (type(index) is not int or not 0 <= index < expected or
            index in seen or row.get("status") != "PASS" or row.get("issues") != []):
            raise ValidationBlocked("Validation failed or ambiguous response")
        seen.add(index)

def execute_validated(action, record, *, required_fields, field_types,
                      allow_paid_call=False, token=None, timeout=10,
                      transport=None):
    """Validate a single JSON record, then pass that exact snapshot to action.

    Operator must separately authorize the action, data disclosure and spending.
    The record must contain no secrets or unapproved personal data. This gate
    checks integrity, not permission, fraud, settlement or business truth.
    A custom transport is for controlled tests. Never use an untrusted transport.
    """
    if allow_paid_call is not True:
        raise ValidationBlocked("Hosted paid call not explicitly enabled")
    if not callable(action) or not isinstance(record, dict):
        raise ValidationBlocked("Invalid action or record")
    if (not isinstance(required_fields, (list, tuple)) or not required_fields
        or any(not isinstance(key, str) or not key for key in required_fields)
        or not isinstance(field_types, dict)
        or not field_types
        or any(type(key) is not str or not key or value not in ("string", "number", "boolean")
               for key, value in field_types.items())
        or not set(required_fields).issubset(field_types)):
        raise ValidationBlocked("Explicit validation policy required")
    if not isinstance(timeout, (int, float)) or not math.isfinite(timeout) or timeout <= 0:
        raise ValidationBlocked("Invalid timeout")
    try:
        # Use the same normalized JSON snapshot for validation and execution.
        snapshot = json.loads(json.dumps(record, allow_nan=False))
        if any(key not in snapshot for key in required_fields):
            raise ValidationBlocked("Required field missing locally")
        # No unapproved fields may reach the hosted service.
        for key, value in snapshot.items():
            kind = field_types.get(key)
            valid = ((kind == "string" and type(value) is str and bool(value.strip())) or
                     (kind == "boolean" and type(value) is bool) or
                     (kind == "number" and type(value) in (int, float) and math.isfinite(value)))
            if not valid:
                raise ValidationBlocked("Invalid or non-allowlisted field")
        payload = {"records": [copy.deepcopy(snapshot)],
                   "requiredFields": list(required_fields), "strictMode": False,
                   "options": {"allowEmptyStrings": False,
                               "fieldTypes": copy.deepcopy(field_types)}}
        credential = token or os.environ.get("APIFY_TOKEN")
        if not credential and transport is None:
            raise ValidationBlocked("Missing Apify credential")
        results = (transport or _post)(payload, credential, timeout)
        require_pass(results, 1)
    except ValidationBlocked:
        raise
    except Exception as exc:
        # Avoid logging potentially sensitive payloads or credentials.
        raise ValidationBlocked("Validation unavailable") from None
    return action(snapshot)
