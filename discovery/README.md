# AEGI Discovery Engine v0.1

Experimental capability matching, not a standardized discovery protocol or autonomous payment service.

Requires Python 3.10+; no third-party packages.

From the repository root:

```sh
python discovery/engine.py "JSON validation" --records 1000 --budget 2
python -m unittest discover -s discovery -v
```

Optional public Apify Store search (network required):

```sh
python discovery/engine.py "data integrity" --live-apify
```

The local catalog is curated and includes AEGI. A local match therefore does NOT prove independent discovery. The optional live adapter searches one external registry; results are unverified and prices unknown unless separately curated. The adapter has not been live-tested. Matching uses lexical overlap, not semantic reasoning. Unknown prices are excluded when a budget is specified. Estimated minimum charges do not include variable memory charges or taxes.

The engine does not invoke services, transmit user records, verify provider identity, authorize actions, or spend money. An external agent must explicitly connect to the engine or read its catalog; no global broadcast is implied.

Next: validate the live adapter, add independent MCP registry adapters and a blind benchmark, then consider an authenticated discovery API.
