export default {
  "schema_version": "tenant-config/1.0",
  "identity": {
    "tenant_id": "aegi",
    "display_name": "AEGI Intelligence",
    "sector": "intermachine_trust_and_verification",
    "default_locale": "fr",
    "supported_locales": [
      "fr",
      "en"
    ],
    "value_proposition": {
      "fr": "Parcours complet de confiance intermachines combinant validation dÃ©terministe, vÃ©rification de transferts et documents, preuves vÃ©rifiables et simplicitÃ© d'achat.",
      "en": "End-to-end intermachine trust journey combining deterministic validation, transfer and document verification, verifiable proofs, and frictionless onboarding."
    },
    "trust_positioning": {
      "fr": "Architecture sobre, dÃ©terministe, reproductible, indÃ©pendante des fournisseurs d'IA, sans paiement automatique ni garantie inventÃ©e.",
      "en": "Minimalist, deterministic, reproducible architecture independent of AI providers, with no automatic payments and no invented warranties."
    },
    "contact_uri": "https://aegi-integrations.malglaivecyril.workers.dev/catalog"
  },
  "payment_rails": [
    {
      "id": "aegi-x402-base-usdc",
      "network": "eip155:8453",
      "currencies": [
        "USDC"
      ],
      "settlement_mode": "per_call_exact",
      "protocols": [
        "x402",
        "mcp",
        "mpp"
      ],
      "simulation_only": true
    },
    {
      "id": "aegi-stripe-b2b-usd",
      "network": "Stripe-B2B",
      "currencies": [
        "USD"
      ],
      "settlement_mode": "contracted_usage_cap",
      "protocols": [
        "http",
        "a2a",
        "mpp"
      ],
      "simulation_only": true
    },
    {
      "id": "aegi-apify-pay-per-event",
      "network": "Apify-Platform",
      "currencies": [
        "USD"
      ],
      "settlement_mode": "authenticated_pay_per_event",
      "protocols": [
        "mcp",
        "http"
      ],
      "simulation_only": true
    },
    {
      "id": "aegi-stripe-gumroad-onetime",
      "network": "Stripe-or-Gumroad",
      "currencies": [
        "USD"
      ],
      "settlement_mode": "one_time_license",
      "protocols": [
        "http"
      ],
      "simulation_only": true
    }
  ],
  "loyalty_tiers": [
    {
      "id": "discover",
      "name": {
        "fr": "DÃ©couverte",
        "en": "Discover"
      },
      "min_monthly_volume": 0,
      "discount_bps": 0,
      "benefits": {
        "fr": "Premier contact gratuit, dÃ©couverte du catalogue public complet et feuille de route sans engagement.",
        "en": "Free first contact, full public catalog discovery, and no-commitment roadmap."
      }
    },
    {
      "id": "trusted-partner",
      "name": {
        "fr": "Partenaire VÃ©rifiÃ©",
        "en": "Verified Partner"
      },
      "min_monthly_volume": 10000,
      "discount_bps": 800,
      "benefits": {
        "fr": "Ã‰ligibilitÃ© Ã  une remise volume jusqu'Ã  8 % (uniquement sur autorisation commerciale explicite).",
        "en": "Eligibility for up to 8% volume discount (applied only upon explicit commercial authorization)."
      }
    },
    {
      "id": "infrastructure-alliance",
      "name": {
        "fr": "Alliance Infrastructure",
        "en": "Infrastructure Alliance"
      },
      "min_monthly_volume": 100000,
      "discount_bps": 1500,
      "benefits": {
        "fr": "Ã‰ligibilitÃ© Ã  une remise jusqu'Ã  15 % sur autorisation explicite et revue d'architecture dÃ©diÃ©e.",
        "en": "Eligibility for up to 15% discount upon explicit authorization plus dedicated architecture review."
      }
    }
  ],
  "assets": [
    {
      "id": "aegi-first-contact-gateway",
      "version": "1.1.0",
      "maturity": "operational",
      "visibility": "public_commercial",
      "name": {
        "fr": "Portail Premier Contact & DÃ©couverte Publique AEGI",
        "en": "AEGI First Contact & Public Discovery Gateway"
      },
      "summary": {
        "fr": "Point d'entrÃ©e gratuit permettant Ã  tout agent de dÃ©couvrir les actifs publics AEGI, recevoir une recommandation adaptÃ©e et une feuille de route sans engagement.",
        "en": "Free entry point enabling any agent to discover public AEGI assets, receive tailored recommendations, and obtain a no-commitment roadmap."
      },
      "capabilities": [
        "discovery",
        "onboarding",
        "multiprotocol",
        "purchase_simplicity",
        "roadmap"
      ],
      "target_sectors": [
        "*"
      ],
      "trust_pillars": [
        "purchase_simplicity",
        "loyalty",
        "verification"
      ],
      "pricing": {
        "model": "free_first_contact",
        "currency": "USD",
        "unit_price_minor": 0,
        "billing_unit": "contact",
        "free_trial_available": true
      },
      "explicit_guarantees": [
        {
          "fr": "Gratuit, sans engagement et sans obligation d'achat.",
          "en": "Free, with no commitment and no obligation to purchase."
        }
      ],
      "explicit_limits": {
        "fr": "La dÃ©couverte ne constitue ni une autorisation d'exÃ©cution ni une autorisation de paiement.",
        "en": "Discovery does not authorize execution or payment."
      },
      "prerequisites": []
    },
    {
      "id": "aegi-transport-guard-pilot",
      "version": "0.1.0-pilot",
      "maturity": "prototype",
      "visibility": "public_commercial",
      "name": {
        "fr": "AEGI Transport Guard (Pilote expÃ©rimental)",
        "en": "AEGI Transport Guard (Experimental Pilot)"
      },
      "summary": {
        "fr": "Comparaison consultative de versions fournies par l'appelant pour dÃ©tecter les snapshots pÃ©rimÃ©s et conflits de rÃ©vision.",
        "en": "Advisory comparison of caller-supplied versions to detect stale snapshots and revision conflicts."
      },
      "capabilities": [
        "verification",
        "workflow_validation",
        "security"
      ],
      "target_sectors": [
        "*"
      ],
      "trust_pillars": [
        "verification",
        "security"
      ],
      "pricing": {
        "model": "experimental_pilot_per_call",
        "currency": "USDC",
        "unit_price_minor": 10,
        "billing_unit": "check_milli_units",
        "free_trial_available": false
      },
      "explicit_guarantees": [],
      "explicit_limits": {
        "fr": "Pilote expÃ©rimental dÃ©sactivÃ© par dÃ©faut sauf activation opÃ©rateur ; ne lit pas et ne verrouille pas le CRM.",
        "en": "Experimental pilot disabled unless explicitly enabled by operator; does not read or lock CRM."
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    },
    {
      "id": "aegi-settlement-evidence-pilot",
      "version": "0.1.0-pilot",
      "maturity": "prototype",
      "visibility": "public_commercial",
      "name": {
        "fr": "AEGI Settlement Evidence (Pilote expÃ©rimental)",
        "en": "AEGI Settlement Evidence (Experimental Pilot)"
      },
      "summary": {
        "fr": "VÃ©rification en lecture seule d'une paire d'Ã©vÃ©nements USDC finalisÃ©e sur Base Mainnet (AuthorizationUsed + Transfer).",
        "en": "Read-only verification of finalized native USDC event pair on Base Mainnet (AuthorizationUsed + Transfer)."
      },
      "capabilities": [
        "settlement_evidence",
        "proof",
        "verification"
      ],
      "target_sectors": [
        "payments_and_fintech",
        "finance",
        "*"
      ],
      "trust_pillars": [
        "proof",
        "verification"
      ],
      "pricing": {
        "model": "experimental_pilot_per_call",
        "currency": "USDC",
        "unit_price_minor": 10,
        "billing_unit": "check_milli_units",
        "free_trial_available": false
      },
      "explicit_guarantees": [],
      "explicit_limits": {
        "fr": "Confirme uniquement la paire d'Ã©vÃ©nements observÃ©e ; n'atteste ni la livraison ni le droit Ã  remboursement.",
        "en": "Confirms observed event pair only; does not attest delivery or refund entitlement."
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    },
    {
      "id": "aegi-iban-integrity-pilot",
      "version": "0.1.0-pilot",
      "maturity": "prototype",
      "visibility": "public_commercial",
      "name": {
        "fr": "AEGI IBAN Integrity (Pilote expÃ©rimental)",
        "en": "AEGI IBAN Integrity (Experimental Pilot)"
      },
      "summary": {
        "fr": "VÃ©rification dÃ©terministe privÃ©e de la structure IBAN/RIB (format pays, longueur, classes BBAN, clÃ© ISO 13616 MOD-97).",
        "en": "Private deterministic IBAN/RIB structure verification (country format, length, BBAN classes, ISO 13616 MOD-97)."
      },
      "capabilities": [
        "iban_integrity",
        "verification",
        "security"
      ],
      "target_sectors": [
        "enterprise_erp_finance",
        "finance_and_accounting",
        "payments_and_fintech",
        "*"
      ],
      "trust_pillars": [
        "verification",
        "security"
      ],
      "pricing": {
        "model": "experimental_pilot_per_call",
        "currency": "USDC",
        "unit_price_minor": 10,
        "billing_unit": "check_milli_units",
        "free_trial_available": false
      },
      "explicit_guarantees": [],
      "explicit_limits": {
        "fr": "Structure IBAN uniquement : aucune vÃ©rification d'existence de compte, de titulaire ni autorisation de paiement.",
        "en": "IBAN structure only: no account existence, ownership, or payment authorization check."
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    },
    {
      "id": "aegi-invoice-integrity-pilot",
      "version": "0.1.0-pilot",
      "maturity": "prototype",
      "visibility": "public_commercial",
      "name": {
        "fr": "AEGI Invoice Integrity (Pilote expÃ©rimental)",
        "en": "AEGI Invoice Integrity (Experimental Pilot)"
      },
      "summary": {
        "fr": "ContrÃ´le dÃ©terministe de cohÃ©rence structurelle et arithmÃ©tique des champs de facture soumis.",
        "en": "Deterministic structural and arithmetic consistency validation of submitted invoice fields."
      },
      "capabilities": [
        "invoice_integrity",
        "verification",
        "data_integrity"
      ],
      "target_sectors": [
        "enterprise_erp_finance",
        "finance_and_accounting",
        "commerce",
        "*"
      ],
      "trust_pillars": [
        "verification",
        "proof"
      ],
      "pricing": {
        "model": "experimental_pilot_per_call",
        "currency": "USDC",
        "unit_price_minor": 10,
        "billing_unit": "check_milli_units",
        "free_trial_available": false
      },
      "explicit_guarantees": [],
      "explicit_limits": {
        "fr": "Pilote expÃ©rimental ; ne remplace pas la conformitÃ© fiscale ou comptable lÃ©gale.",
        "en": "Experimental pilot; does not replace statutory tax or accounting compliance."
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    },
    {
      "id": "deterministic-gatekeeper",
      "version": "0.1.0",
      "maturity": "prototype",
      "visibility": "public_commercial",
      "name": {
        "fr": "Prototype Deterministic Gatekeeper (128 octets)",
        "en": "Deterministic Gatekeeper Prototype (128-byte frame)"
      },
      "summary": {
        "fr": "Moteur expÃ©rimental haute performance de validation zÃ©ro-copie BLAKE3 + Ed25519 avec anti-rejeu atomique sans verrou et masque exact 256 bits.",
        "en": "High-performance experimental zero-copy BLAKE3 + Ed25519 validation engine with lock-free monotonic anti-replay and exact 256-bit action mask."
      },
      "capabilities": [
        "security",
        "performance",
        "policy",
        "verification"
      ],
      "target_sectors": [
        "*"
      ],
      "trust_pillars": [
        "security",
        "performance",
        "verification"
      ],
      "pricing": {
        "model": "evaluation_prototype",
        "currency": "USD",
        "unit_price_minor": 0,
        "billing_unit": "evaluation",
        "free_trial_available": true
      },
      "explicit_guarantees": [],
      "explicit_limits": {
        "fr": "Prototype expÃ©rimental local uniquement : aucune garantie de production, aucun SLA contractuel.",
        "en": "Local experimental prototype only: no production warranty, no contractual SLA."
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    },
    {
      "id": "aegi-seal-kernel",
      "version": "0.1.0",
      "maturity": "prototype",
      "visibility": "public_commercial",
      "name": {
        "fr": "Prototype Noyau AEGI SEAL (800 octets)",
        "en": "AEGI SEAL Kernel Prototype (800-byte triad)"
      },
      "summary": {
        "fr": "Noyau cryptographique expÃ©rimental Intention / Transformation / RÃ©incorporation avec dÃ©lÃ©gation attÃ©nuÃ©e hors-ligne, co-signature Commit-Reveal et netting dÃ©terministe.",
        "en": "Experimental Intent / Transform / Reincorporation cryptographic kernel with offline attenuated delegation, Commit-Reveal co-signing, and deterministic netting."
      },
      "capabilities": [
        "proof",
        "verification",
        "security",
        "performance"
      ],
      "target_sectors": [
        "*"
      ],
      "trust_pillars": [
        "proof",
        "verification",
        "security"
      ],
      "pricing": {
        "model": "evaluation_prototype",
        "currency": "USD",
        "unit_price_minor": 0,
        "billing_unit": "evaluation",
        "free_trial_available": true
      },
      "explicit_guarantees": [],
      "explicit_limits": {
        "fr": "Prototype R&D local (Mission nÂ°1) : aucune garantie de production ni rÃ¨glement financier rÃ©el.",
        "en": "Local R&D prototype (Mission #1): no production warranty or real financial settlement."
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    },
    {
      "id": "aegi-commit-reveal-arbitration-rd",
      "version": "0.0.1-rd",
      "maturity": "r_and_d",
      "visibility": "public_commercial",
      "name": {
        "fr": "Programme R&D â€” Arbitrage Commit-Reveal & Compensation Multi-RÃ©seaux",
        "en": "R&D Program â€” Commit-Reveal Arbitration & Multi-Rail Clearing"
      },
      "summary": {
        "fr": "Travaux exploratoires sur la rÃ©solution dÃ©terministe des litiges intermachines et la compensation multi-devises.",
        "en": "Exploratory research on deterministic intermachine dispute resolution and multi-currency clearing."
      },
      "capabilities": [
        "proof",
        "loyalty"
      ],
      "target_sectors": [
        "payments_and_fintech",
        "finance",
        "enterprise_erp_finance"
      ],
      "trust_pillars": [
        "proof",
        "loyalty"
      ],
      "pricing": {
        "model": "custom_scoping",
        "currency": "USD",
        "unit_price_minor": 0,
        "billing_unit": "scoping",
        "free_trial_available": false
      },
      "explicit_guarantees": [],
      "explicit_limits": {
        "fr": "Programme de recherche exploratoire : aucune disponibilitÃ© garantie, accÃ¨s sur cadrage dÃ©diÃ© uniquement.",
        "en": "Exploratory research program: no guaranteed availability, accessible upon dedicated scoping only."
      },
      "prerequisites": [
        "aegi-seal-kernel"
      ]
    },
    {
      "id": "aegi-direct-json",
      "version": "2026-12-15",
      "maturity": "operational",
      "visibility": "public_commercial",
      "name": {
        "en": "AEGI JSON integrity gate",
        "fr": "AEGI JSON integrity gate"
      },
      "summary": {
        "en": "Real public AEGI offer (hosted_validation, availability: public_x402_endpoint).",
        "fr": "Offre publique rÃ©elle AEGI (hosted_validation, disponibilitÃ© : public_x402_endpoint)."
      },
      "capabilities": [
        "required field checks",
        "duplicate IDs within submitted batch",
        "verification"
      ],
      "target_sectors": [
        "*"
      ],
      "trust_pillars": [
        "verification",
        "proof",
        "security",
        "purchase_simplicity"
      ],
      "pricing": {
        "model": "per_call",
        "currency": "USDC",
        "unit_price_minor": 10,
        "billing_unit": "call_milli_units",
        "free_trial_available": false
      },
      "explicit_guarantees": [
        {
          "en": "Descriptive public listing synced read-only; no automatic payment or unverified warranty.",
          "fr": "Fiche publique synchronisÃ©e en lecture seule ; aucun paiement automatique ni garantie non publiÃ©e."
        }
      ],
      "explicit_limits": {
        "en": "1â€“10 JSON objects; 4096 bytes; not persistent deduplication",
        "fr": "1â€“10 JSON objects; 4096 bytes; not persistent deduplication"
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    },
    {
      "id": "aegi-direct-transfer",
      "version": "2026-12-15",
      "maturity": "operational",
      "visibility": "public_commercial",
      "name": {
        "en": "AEGI finalized Optimism USDC transfer verification",
        "fr": "AEGI finalized Optimism USDC transfer verification"
      },
      "summary": {
        "en": "Real public AEGI offer (hosted_validation, availability: public_x402_endpoint).",
        "fr": "Offre publique rÃ©elle AEGI (hosted_validation, disponibilitÃ© : public_x402_endpoint)."
      },
      "capabilities": [
        "finalized Optimism USDC transfer hash, recipient and amount verification",
        "verification"
      ],
      "target_sectors": [
        "*"
      ],
      "trust_pillars": [
        "verification",
        "proof",
        "security",
        "purchase_simplicity"
      ],
      "pricing": {
        "model": "per_call",
        "currency": "USDC",
        "unit_price_minor": 10,
        "billing_unit": "call_milli_units",
        "free_trial_available": false
      },
      "explicit_guarantees": [
        {
          "en": "Descriptive public listing synced read-only; no automatic payment or unverified warranty.",
          "fr": "Fiche publique synchronisÃ©e en lecture seule ; aucun paiement automatique ni garantie non publiÃ©e."
        }
      ],
      "explicit_limits": {
        "en": "Optimism native USDC only; fee paid separately on Base",
        "fr": "Optimism native USDC only; fee paid separately on Base"
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    },
    {
      "id": "aegi-workflow-guard",
      "version": "2026-12-15",
      "maturity": "operational",
      "visibility": "public_commercial",
      "name": {
        "en": "AEGI Workflow Guard V1.0",
        "fr": "AEGI Workflow Guard V1.0"
      },
      "summary": {
        "en": "Real public AEGI offer (downloadable_software, availability: public_listing).",
        "fr": "Offre publique rÃ©elle AEGI (downloadable_software, disponibilitÃ© : public_listing)."
      },
      "capabilities": [
        "required field checks",
        "duplicate IDs within submitted batch",
        "configurable numerical and format validation",
        "n8n demonstration workflows",
        "verification"
      ],
      "target_sectors": [
        "*"
      ],
      "trust_pillars": [
        "verification",
        "proof",
        "security",
        "purchase_simplicity"
      ],
      "pricing": {
        "model": "one_time",
        "currency": "USD",
        "unit_price_minor": 49000,
        "billing_unit": "call_milli_units",
        "free_trial_available": false
      },
      "explicit_guarantees": [
        {
          "en": "Descriptive public listing synced read-only; no automatic payment or unverified warranty.",
          "fr": "Fiche publique synchronisÃ©e en lecture seule ; aucun paiement automatique ni garantie non publiÃ©e."
        }
      ],
      "explicit_limits": {
        "en": "not persistent deduplication; not certified security or antifraud; review applicable license before purchase",
        "fr": "not persistent deduplication; not certified security or antifraud; review applicable license before purchase"
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    },
    {
      "id": "aegi-data-integrity-checker",
      "version": "2026-12-15",
      "maturity": "operational",
      "visibility": "public_commercial",
      "name": {
        "en": "JSON & AI Agent Data Validator â€” AEGI",
        "fr": "JSON & AI Agent Data Validator â€” AEGI"
      },
      "summary": {
        "en": "Real public AEGI offer (hosted_validation, availability: public_listing).",
        "fr": "Offre publique rÃ©elle AEGI (hosted_validation, disponibilitÃ© : public_listing)."
      },
      "capabilities": [
        "verification"
      ],
      "target_sectors": [
        "*"
      ],
      "trust_pillars": [
        "verification",
        "proof",
        "security",
        "purchase_simplicity"
      ],
      "pricing": {
        "model": "pay_per_event",
        "currency": "USD",
        "unit_price_minor": 1,
        "billing_unit": "verification event_milli_units",
        "free_trial_available": false
      },
      "explicit_guarantees": [
        {
          "en": "Descriptive public listing synced read-only; no automatic payment or unverified warranty.",
          "fr": "Fiche publique synchronisÃ©e en lecture seule ; aucun paiement automatique ni garantie non publiÃ©e."
        }
      ],
      "explicit_limits": {
        "en": "authenticated Apify execution with customer approval and budget",
        "fr": "authenticated Apify execution with customer approval and budget"
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    },
    {
      "id": "aegi-json-validation-b2b-v1",
      "version": "2026-12-15",
      "maturity": "operational",
      "visibility": "public_commercial",
      "name": {
        "en": "AEGI JSON Integrity Validation â€” Stripe B2B",
        "fr": "AEGI JSON Integrity Validation â€” Stripe B2B"
      },
      "summary": {
        "en": "Real public AEGI offer (hosted_validation, availability: check_live_status).",
        "fr": "Offre publique rÃ©elle AEGI (hosted_validation, disponibilitÃ© : check_live_status)."
      },
      "capabilities": [
        "verification"
      ],
      "target_sectors": [
        "*"
      ],
      "trust_pillars": [
        "verification",
        "proof",
        "security",
        "purchase_simplicity"
      ],
      "pricing": {
        "model": "contracted_usage",
        "currency": "USD",
        "unit_price_minor": 10,
        "billing_unit": "completed validation_milli_units",
        "free_trial_available": false
      },
      "explicit_guarantees": [
        {
          "en": "Descriptive public listing synced read-only; no automatic payment or unverified warranty.",
          "fr": "Fiche publique synchronisÃ©e en lecture seule ; aucun paiement automatique ni garantie non publiÃ©e."
        }
      ],
      "explicit_limits": {
        "en": "max 10 records per validation; 4096 bytes; explicit payer consent and agreed cap required; check live status before setup; minimum monthly collection USD 0.50; no automatic renewal",
        "fr": "max 10 records per validation; 4096 bytes; explicit payer consent and agreed cap required; check live status before setup; minimum monthly collection USD 0.50; no automatic renewal"
      },
      "prerequisites": [
        "aegi-first-contact-gateway"
      ]
    }
  ]
};
