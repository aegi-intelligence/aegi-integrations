"""Experimental operator-owned contract gate. No default provider or payment."""
import hashlib
import json
import math
import time
import uuid
import copy
FIELDS = ("contract_version", "request_id", "policy_id", "policy_version", "action_type")
def correlation_pass(request_bytes, expected, reply, *, authenticated=False, timely=False):
    if (type(request_bytes) is not bytes or not request_bytes or
        authenticated is not True or timely is not True or
        not isinstance(expected, dict) or not isinstance(reply, dict)):
        return False
    if expected.get("contract_version") != "0.2":
        return False
    for field in FIELDS:
        value = expected.get(field)
        if not isinstance(value, str) or not value.strip() or reply.get(field) != value:
            return False
    return (reply.get("request_sha256") == hashlib.sha256(request_bytes).hexdigest()
        and reply.get("status") == "PASS" and type(reply.get("issues")) is list
        and not reply["issues"] and isinstance(reply.get("audit_ref"), str)
        and bool(reply["audit_ref"].strip()))

def execute_contract_validated(action, record, *, policy_id, policy_version, action_type,
                               field_types, required_fields, transport, authenticate,
                               timeout_ms=10000, allow_call=False):
    """Transport and authenticator are trusted operator callbacks, not agent input."""
    def block():
        raise ValueError("AEGI contract gate blocked")
    if (allow_call is not True or not callable(action) or not callable(transport)
        or not callable(authenticate) or type(record) is not dict or type(field_types) is not dict
        or type(required_fields) not in (list, tuple) or not required_fields
        or type(timeout_ms) is not int or not 1 <= timeout_ms <= 60000
        or any(type(x) is not str or not x.strip() for x in (policy_id, policy_version, action_type))):
        block()
    if any(type(k) is not str or k not in record or k not in field_types for k in required_fields):
        block()
    if any(t not in ("string", "number", "boolean") for t in field_types.values()):
        block()
    snapshot = dict(record)
    for k, v in snapshot.items():
        kind = field_types.get(k)
        if type(k) is not str or not ((kind == "string" and type(v) is str and bool(v.strip()))
            or (kind == "number" and type(v) in (float,int) and math.isfinite(v))
            or (kind == "boolean" and type(v) is bool)):
            block()
    expected = dict(contract_version="0.2", request_id=str(uuid.uuid4()),
                    policy_id=policy_id, policy_version=policy_version, action_type=action_type)
    wire=json.dumps(dict(expected,record=snapshot,deadline_ms=timeout_ms),
                    ensure_ascii=False,allow_nan=False,separators=(",",":")).encode("utf-8")
    start=time.monotonic()
    try:
        response=copy.deepcopy(transport(wire,timeout_ms))
        trusted=authenticate(response,wire) is True
        reply=response.get("reply")
    except Exception:
        block()
    if not correlation_pass(wire,expected,reply,authenticated=trusted,
                             timely=(time.monotonic()-start)*1000 < timeout_ms):
        block()
    return action(snapshot)
