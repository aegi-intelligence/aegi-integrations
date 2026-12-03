"""Dependency-free, read-only client. Never executes a provider or payment."""
import json
from urllib.request import Request, urlopen

BASE = "https://aegi-integrations.malglaivecyril.workers.dev"

def discover(query, records=1, max_cost_usd=None):
    payload = {"query": query, "records": records}
    if max_cost_usd is not None:
        payload["max_cost_usd"] = max_cost_usd
    request = Request(BASE + "/discover", data=json.dumps(payload).encode(), headers={"Content-Type": "application/json", "User-Agent": "AEGI-reference-client/0.1"}, method="POST")
    with urlopen(request, timeout=15) as response:
        return json.load(response)["candidates"]

if __name__ == "__main__":
    print(json.dumps(discover("JSON validation", 100, 1), indent=2))
