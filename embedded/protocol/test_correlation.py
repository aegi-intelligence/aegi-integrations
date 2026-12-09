import json
from pathlib import Path
import unittest
from aegi_contract import correlation_pass
class Vectors(unittest.TestCase):
    def test_vectors(self):
        f=json.loads(Path(__file__).with_name("correlation-vectors.json").read_text(encoding="utf-8"))
        for c in f["cases"]:
            with self.subTest(case=c["name"]):
                reply={**f["context"], **f["reply"], **c.get("reply", {})}
                result=correlation_pass(c.get("request", f["request"]).encode("utf-8"), f["context"], reply,
                    authenticated=c.get("authenticated", True), timely=c.get("timely", True))
                self.assertIs(result, c["result"])
if __name__ == "__main__":
    unittest.main()
