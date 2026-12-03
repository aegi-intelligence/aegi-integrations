
# AEGI Make Integrations

Automated data integrity validation for Make.com.

## AI Agent Output Validation Gate

This scenario validates AI-generated records using
the AEGI Data Integrity Checker API before authorizing
a simulated downstream operation.

## Installation

1. Download the public blueprint JSON file.
2. Create a new scenario in Make.com.
3. Import the blueprint.
4. Configure the HTTP API key connection.
5. Configure the two JSON data structures.

## Authentication

- API key placement: Header
- Header name: Authorization
- API key: Bearer YOUR_APIFY_API_TOKEN
- Allowed service origin: https://api.apify.com

## Required data structures

### AEGI Validation Request

Use the request structure containing records,
requiredFields, strictMode and options.

### AEGI Downstream Authorization

- allowDownstream: Boolean
- operationMode: Text
- nextAction: Text

## Functional testing

- Valid records: authorization granted.
- Duplicate identifiers: authorization blocked.
- HTTP API failure: execution stopped.
- Blueprint reimport: successful after configuration.

## API access

https://apify.com/aegi-intelligence/aegi-data-integrity-checker

Apify usage charges may apply.

## Security

No personal API credentials are included.

Keep the scenario inactive and use on-demand execution
during testing.

This integration is a tested demonstration prototype.
Additional validation and security testing are required
before production deployment.

## License

MIT License.

**AEGI - Validate before you execute.**
