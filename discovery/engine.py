"""AEGI Discovery Engine v0.1: deterministic, offline matching plus optional Apify catalog discovery."""
import argparse
import json
import os
import re
from decimal import Decimal
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.parse import urlencode

def tokens(text):
    return set(re.findall(r"[a-z0-9]+", text.lower()))

def discover_apify(query, limit=10):
    """Read public catalog metadata only; never execute an Actor."""
    url = "https://api.apify.com/v2/store?" + urlencode({"search": query, "limit": limit})
    with urlopen(Request(url, headers={"Accept": "application/json"}), timeout=15) as response:
        data = json.load(response)["data"]["items"]
    return [{"id": a["username"] + "/" + a["name"],
             "description": a.get("description", ""),
             "title": a.get("title", a["name"]),
             "protocol": "apify", "verified": False}
            for a in data]

def match(need, services):
    required = tokens(need["query"])
    if not required:
        raise ValueError("query must contain words")
    protocols = set(need.get("protocols", []))
    budget = need.get("max_cost_usd")
    count = need.get("records", 1)
    if type(count) is not int or count < 1:
        raise ValueError("records must be a positive integer")
    if budget is not None and (not Decimal(str(budget)).is_finite() or Decimal(str(budget)) < 0):
        raise ValueError("invalid budget")
    results = []
    for service in services:
        if protocols and service["protocol"] not in protocols:
            continue
        overlap = required & tokens(" ".join([service.get("title", ""), service.get("description", ""), " ".join(service.get("keywords", []))]))
        if not overlap:
            continue
        cost = None
        if "price_per_record_usd" in service:
            cost = Decimal(str(service["price_per_record_usd"])) * count + Decimal(str(service.get("minimum_start_usd", 0)))
        if budget is not None and (cost is None or cost > Decimal(str(budget))):
            continue
        results.append({"id": service["id"], "score": len(overlap)/len(required),
                        "matched_terms": sorted(overlap), "protocol": service["protocol"],
                        "estimated_minimum_usd": str(cost) if cost is not None else None,
                        "endpoint": service.get("endpoint"), "verified": False,
                        "execution_authorized": False})
    return sorted(results, key=lambda x: (-x["score"], x["id"]))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("query")
    parser.add_argument("--records", type=int, default=1)
    parser.add_argument("--budget")
    parser.add_argument("--live-apify", action="store_true")
    args = parser.parse_args()
    services = json.loads(Path(__file__).with_name("catalog.json").read_text())
    if args.live_apify:
        live = discover_apify(args.query)
        services.extend(s for s in live if s["id"] not in {a["id"] for a in services})
    print(json.dumps(match({"query": args.query, "records": args.records, "max_cost_usd": args.budget}, services), indent=2))

if __name__ == "__main__":
    main()
