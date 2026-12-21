"""AEGI commercial discovery only: no network calls, credentials, or execution."""
import re

ORIGIN = "https://aegi-integrations.malglaivecyril.workers.dev"
DOCS = ORIGIN + "/openapi.json"
PRICE = "0.01 USDC per verification on Base"
SAFETY = ("No verification or payment has been executed by this chat. "
          "Use a payment-compatible client with explicit authorization and a 0.01 USD cap. "
          "Keep the exact input and operation key on retry; reconcile uncertain settlement before retrying. "
          "Do not send payment credentials or confidential records in chat.")

def reply(text: str) -> str:
    if not isinstance(text, str) or len(text) > 4096:
        return "Send a short service discovery question (maximum 4096 characters). " + DOCS
    words = set(re.findall(r"[a-z0-9]+", text.lower()))
    if words & {"transfer", "optimism", "reconcile", "transaction", "transfert", "rapprochement"}:
        detail = ("Finalized Optimism USDC transfer verification: POST " + ORIGIN + "/verify-transfer"
                  + ". Input: transaction hash, recipient address, amount as a decimal string in USDC atomic units. "
                  "Payment via x402 V2 on Base, not Optimism.")
    elif words & {"json", "invoice", "order", "duplicate", "fields", "validation", "facture", "commande", "doublons", "champs"}:
        detail = ("JSON integrity: POST " + ORIGIN + "/validate-json"
                  + " with records and requiredFields (up to 10 records, 4096 bytes). "
                  "Detects missing, null or blank required fields and duplicate IDs. x402 V2 on Base. "
                  "Native MPP alternative: POST " + ORIGIN + "/validate-json-mpp"
                  + " with a private locally generated random 32-byte lowercase hex Idempotency-Key before the first POST. "
                  "Never sign a discovery-only MPP challenge. PASS does not establish factual truth.")
    else:
        detail = ("AEGI offers deterministic JSON integrity and finalized Optimism USDC transfer verification. "
                  "Choose JSON validation or transfer reconciliation. Direct paid APIs are separate from this free guidance.")
    return detail + "\nPrice: " + PRICE + ".\nOpenAPI: " + DOCS + "\n" + SAFETY
