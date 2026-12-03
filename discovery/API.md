# Discovery API v0.2

Local-only HTTP prototype, Python 3.10+, no dependencies. Run from repository root:

    python discovery/api.py

POST /register accepts a JSON capability declaration (id, title, description, protocol, HTTPS endpoint, optional keywords and price_per_record_usd/minimum_start_usd). Duplicate IDs are rejected. Registration is self-declared, never identity verification.

POST /discover accepts {"query":"JSON validation","records":1000,"max_cost_usd":2} and returns ranked candidates.
POST /match accepts the same request and returns the first candidate or null.
GET /health reports version and availability.

The registry is in memory; restart discards registrations except the bundled catalog. Prices are estimates; no execution or payment is authorized. Endpoints are never fetched. Server binds only to localhost. Do not expose publicly without authentication, persistence, rate limits, ownership verification, TLS and abuse controls.

Run tests: python -m unittest discover -s discovery -v

The synthetic integration test uses separate HTTP requests to register and discover a fictional provider in an initially empty registry. It demonstrates interoperability within this prototype, not spontaneous global discovery or third-party adoption.
