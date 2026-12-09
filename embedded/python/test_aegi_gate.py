import unittest
from aegi_gate import execute_validated, ValidationBlocked, require_pass

class GateTests(unittest.TestCase):
    def call(self, result, **kwargs):
        self.executed = []
        def action(record):
            self.executed.append(record)
            return "executed"
        def transport(payload, token, timeout):
            self.assertEqual(payload["records"], [{"id": "test"}])
            if isinstance(result, Exception):
                raise result
            return result
        options = dict(required_fields=["id"], field_types={"id": "string"},
                       allow_paid_call=True, transport=transport)
        options.update(kwargs)
        return execute_validated(action, {"id": "test"}, **options)

    def test_pass(self):
        self.assertEqual(self.call([{"index": 0, "status": "PASS", "issues": []}]), "executed")
        self.assertEqual(self.executed, [{"id": "test"}])

    def test_block(self):
        for result in ([], None, [{"index": 0, "status": "FAIL", "issues": ["bad"]}],
                       [{"index": 0, "status": "INCOMPLETE", "issues": []}],
                       [{"index": True, "status": "PASS", "issues": []}],
                       [{"index": 0, "status": "PASS", "issues": ["bad"]}],
                       [{"index": 1, "status": "PASS", "issues": []}],
                       TimeoutError()):
            with self.subTest(result=result):
                with self.assertRaises(ValidationBlocked):
                    self.call(result)
                self.assertEqual(self.executed, [])

    def test_opt_in_required(self):
        with self.assertRaises(ValidationBlocked):
            self.call([], allow_paid_call=False)
        self.assertEqual(self.executed, [])

    def test_blocks_unapproved_fields_before_transport(self):
        for record in ({"id":"test","secret":"synthetic"}, {"id":True}, {"id":" "}, {"id":None}):
            with self.subTest(record=record):
                with self.assertRaises(ValidationBlocked):
                    execute_validated(lambda r:self.fail("unexpected action"), record,
                        required_fields=["id"], field_types={"id":"string"},
                        allow_paid_call=True, transport=lambda *a:self.fail("unexpected transport"))

    def test_duplicate_result(self):
        with self.assertRaises(ValidationBlocked):
            require_pass([{"index": 0, "status": "PASS", "issues": []}] * 2, 2)

if __name__ == "__main__":
    unittest.main()
