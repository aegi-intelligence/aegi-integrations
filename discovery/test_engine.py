import unittest
from engine import match

SERVICE = {"id":"fixture", "title":"JSON validation", "protocol":"mcp",
           "price_per_record_usd":"0.001", "minimum_start_usd":"0.00005"}

class DiscoveryTests(unittest.TestCase):
    def test_match(self):
        r = match({"query":"JSON validation","records":1000,"max_cost_usd":2}, [SERVICE])
        self.assertEqual(r[0]["estimated_minimum_usd"], "1.00005")
        self.assertEqual(r[0]["score"], 1)
        self.assertFalse(r[0]["execution_authorized"])
    def test_budget(self):
        self.assertEqual(match({"query":"JSON","records":1000,"max_cost_usd":1}, [SERVICE]), [])
    def test_protocol(self):
        self.assertEqual(match({"query":"JSON","protocols":["a2a"]}, [SERVICE]), [])
    def test_unrelated(self):
        self.assertEqual(match({"query":"translation"}, [SERVICE]), [])
    def test_unknown_price(self):
        self.assertEqual(match({"query":"JSON","max_cost_usd":2}, [{"id":"x","title":"JSON","protocol":"mcp"}]), [])
    def test_invalid_records(self):
        with self.assertRaises(ValueError):
            match({"query":"JSON","records":0}, [SERVICE])

if __name__ == "__main__":
    unittest.main()
