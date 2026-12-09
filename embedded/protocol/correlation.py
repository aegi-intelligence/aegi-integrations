"""Offline correlation predicate only, not an authenticator or payment verifier."""
import hashlib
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
