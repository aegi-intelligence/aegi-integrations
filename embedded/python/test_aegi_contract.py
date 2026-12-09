import hashlib
import json
import time
import unittest
from aegi_contract import execute_contract_validated

def send(wire, timeout):
    r=json.loads(wire)
    fields=("contract_version","request_id","policy_id","policy_version","action_type")
    return {"reply":{**{k:r[k] for k in fields},"request_sha256":hashlib.sha256(wire).hexdigest(),
                    "status":"PASS","issues":[],"audit_ref":"synthetic-only"}}
def options(**kw):
    return dict(allow_call=True,policy_id="integrity",policy_version="1",action_type="create_order",
        field_types={"id":"string","amount":"number"},required_fields=["id","amount"],
        transport=send,authenticate=lambda *_:True)|kw
class GateTests(unittest.TestCase):
    def test_snapshot(self):
        record={"id":"fixture","amount":25}
        def transport(wire,timeout):
            record["amount"]=99
            return send(wire,timeout)
        self.assertEqual(execute_contract_validated(lambda r:r["amount"],record,**options(transport=transport)),25)
    def test_block(self):
        record={"id":"fixture","amount":25}
        def altered(wire, timeout):
            r=send(wire,timeout);r["reply"]["request_sha256"]="0"*64;return r
        def fail(wire, timeout):
            r=send(wire,timeout);r["reply"]["status"]="FAIL";return r
        def late(wire, timeout):
            time.sleep(.025);return send(wire,timeout)
        def unavailable(*a):
            raise RuntimeError("offline")
        for name, rec, opts in (
            ("disabled",record,options(allow_call=False)),("unknown field",dict(record,secret="synthetic"),options()),
            ("untrusted",record,options(authenticate=lambda *_:False)),("wrong digest",record,options(transport=altered)),
            ("negative",record,options(transport=fail)),("late",record,options(timeout_ms=1,transport=late)),
            ("unavailable",record,options(transport=unavailable))):
            with self.subTest(case=name), self.assertRaises(ValueError):
                execute_contract_validated(lambda _:self.fail("unexpected action"),rec,**opts)
if __name__=="__main__":
    unittest.main()
