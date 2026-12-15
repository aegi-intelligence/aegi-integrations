"""Exercise the actual A2A server in-process, without Agentverse credentials."""
import unittest
from starlette.testclient import TestClient
from main import build_app

class RuntimeTests(unittest.TestCase):
    def test_card_and_message(self):
        with TestClient(build_app()) as client:
            card = client.get("/.well-known/agent-card.json")
            self.assertEqual(card.status_code, 200)
            self.assertEqual(card.json()["name"], "AEGI Intelligence")
            response = client.post("/", json={
                "jsonrpc": "2.0", "id": 1, "method": "SendMessage",
                "params": {"message": {"messageId": "offline-test-1",
                    "role": "ROLE_USER", "parts": [{"text": "Check JSON duplicate IDs"}]}}
            }, headers={"A2A-Version": "1.0"})
            self.assertEqual(response.status_code, 200)
            data = response.json()
            self.assertNotIn("error", data, data)
            self.assertIn("/validate-json", str(data))
            self.assertIn("No verification or payment has been executed", str(data))

if __name__ == "__main__":
    unittest.main()
