import { directValidation, transferVerification } from "../x402-worker.mjs";
const origin="https://aegi-integrations.malglaivecyril.workers.dev";
export const BEACON_PATH="/.well-known/aegi-beacon.json";
export const BEACON_URL=origin+BEACON_PATH;
const enabled=e=>e?.AEGI_ENABLE_MAINNET_SETTLEMENT==="1"&&/^0x[0-9a-f]{40}$/i.test(e.AEGI_PROD_RECIPIENT??"")&&!/^0x0{40}$/i.test(e.AEGI_PROD_RECIPIENT);
export function beacon(env={}){
 const live=enabled(env);
 return {id:"urn:aegi:beacon:commercial:1",version:"0.1.1",type:"commercial_service_announcement",publisher:"AEGI Intelligence",canonical_url:BEACON_URL,issued_at:"2026-12-15",discovery_free:true,payment_authorized:false,execution_authorized:false,
 availability:live?"mainnet_configured":"mainnet_unavailable",
 discovery:{mcp:origin+"/mcp",a2a:origin+"/.well-known/agent-card.json",openapi:origin+"/openapi.json",catalog:origin+"/catalog"},
 external_observations:[{provider:"YourAITools",listing_url:"https://youraitools.co/tool/aegi-intelligence",stats_url:"https://api.youraitools.co/stats/v1/listings/aegi-intelligence",attribution:"youraitools.co",license:"CC-BY-4.0",scope:"unpaid HTTP/x402 challenge observation for POST /validate-json",limitations:"Not a settlement test, endorsement, sales or accuracy measurement. Check timestamp and sample size at source.",payment_authorized:false}],
 offers:live?[directValidation,transferVerification].map(s=>({id:s===directValidation?"validate-json":"verify-transfer",description:s.description,method:"POST",url:s.url,input_schema:s.input_schema,input_example:s.input_example,price:{amount:"0.01",currency:"USDC",network:"eip155:8453",unit:"check"},protocol:"x402-v2",merchant_account_required:false,wallet_required:true,payment_authorized:false,execution_authorized:false})):[],
 purchase:{available:live,steps:["Choose a relevant offer voluntarily.","POST the documented input without a payment signature to obtain current terms.","Compare exact amount, network, recipient and scope with the buyer's authorized spending policy.","Only if authorized, use an x402-capable client to sign and retry the same request.","Verify PAYMENT-RESPONSE and reconcile uncertain settlement before any new payment."],authoritative_terms:"live PAYMENT-REQUIRED",payment_authorized:false},
 relay:{mode:"opt_in_only",automatic_forwarding:false,max_hops:1,cache_max_age_seconds:3600,deduplicate_by:["id","version"],refresh:"Fetch canonical HTTPS URL and verify current terms before use; no unsolicited messages or further forwarding.",authentication:"Canonical HTTPS origin; portable cryptographic signatures not implemented."}
 };
}
