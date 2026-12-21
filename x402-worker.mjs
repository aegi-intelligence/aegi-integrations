import { DurableObject } from "cloudflare:workers";
import { pilotEnabled,pilotOffer,pilotOffers,pilotPaths,pilotInput,evaluatePilot,IBAN_PATH,INVOICE_PATH,canonicalInvoiceInput,hasDuplicateJsonKeys,invoiceInputLimit,evaluateInvoiceIntegrity } from "./guards/experimental/public-pilot.mjs";
import { GUARD_PATH, GUARD_URL, GUARD_MCP_RESOURCE, GUARD_DESCRIPTION, guardEnabled, guardInput, evaluateHostedGuard } from "./guards/hosted-guard.mjs";

const testPayment = {
  network: "eip155:84532", asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
  facilitator: "https://x402.org/facilitator", rpc: "https://base-sepolia-rpc.publicnode.com", amount: "1000", tokenName: "USDC",
};
const livePayment = {
  network: "eip155:8453", asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  facilitator: "https://facilitator.payai.network", rpc: "https://base-rpc.publicnode.com", amount: "10000", tokenName: "USD Coin",
};

function selectPayment(env) {
  if (env.AEGI_ENABLE_MAINNET_SETTLEMENT === "1") {
    return { ...livePayment, payTo: env.AEGI_PROD_RECIPIENT };
  }
  return { ...testPayment, ...(env.AEGI_ENABLE_MPP === "1" ? { facilitator: "https://facilitator.payai.network" } : {}), payTo: env.AEGI_TEST_RECIPIENT };
}
// Read-only marketplace discovery; no execution or settlement occurs here.
export function x402Manifest(request, env) {
  if (request.method !== "GET") return reply(405, { error: "GET required" }, { Allow: "GET" });
  const { network, asset, amount, payTo, tokenName } = selectPayment(env);
  if (network !== "eip155:8453" || !address.test(payTo ?? "") || /^0x0{40}$/i.test(payTo)) {
    return reply(503, { error: "Production payment configuration unavailable" });
  }
  return reply(200, {
    x402Version: 2,
    resources: [{
      url: transferVerification.url,
      description: transferVerification.description,
      method: "POST",
      mimeType: "application/json",
      accepts: [{
        scheme: "exact", network, asset, amount, payTo, maxTimeoutSeconds: 60,
        extra: { name: tokenName, version: "2" }
      }]
    },{
      url:directUrl,description:directDescription,method:"POST",mimeType:"application/json",
      accepts:[paymentRequirements(selectPayment(env))]
    },...pilotOffers.filter(o=>pilotEnabled(env,o.path)).map(o=>({
      url:o.url,description:o.description,method:"POST",mimeType:"application/json",
      accepts:[paymentRequirements(selectPayment(env))]
    }))]
  });
}

const directPath = "/validate-json";
// Testnet CDP is restricted to an exact Cloudflare preview hostname. No production
// metadata is attributed to a testnet purchase. Internal MCP/A2A routes are excluded.
function cdpPreviewResource(payment,request,env){
  const path=new URL(request.url).pathname;
  if(![directPath,"/verify-transfer",GUARD_PATH].includes(path))return undefined;
  if(path===GUARD_PATH&&env?.AEGI_ENABLE_CDP_GUARDS!=="1")return undefined;
  if(!(env?.AEGI_CDP_ROUTES??"/validate-json,/verify-transfer").split(",").map(x=>x.trim()).includes(path))return undefined;
  if(payment.network!=="eip155:84532"||env?.AEGI_ENABLE_CDP_TESTNET!=="1"||request.headers.get("x-aegi-ingress")!=="http")return undefined;
  const u=new URL(request.url);
  if(u.protocol!=="https:"||! /^[a-z0-9-]+-aegi-integrations\.malglaivecyril\.workers\.dev$/.test(u.hostname)||u.port)return undefined;
  return u.origin+path;
}
function guardResource(payment,request) {
  return payment.network==="eip155:8453"?GUARD_URL:new URL(GUARD_PATH,request.url).href;
}
function guardChallenge(payment,request,error="Payment required") {
  const description=payment.network==="eip155:8453"?GUARD_DESCRIPTION:"TESTNET ONLY: synthetic advisory Guard check; 0.001 test USDC. No real USDC payment or execution authority.";
  const details={x402Version:2,error,resource:{url:guardResource(payment,request),description,mimeType:"application/json"},accepts:[paymentRequirements(payment)]};
  return reply(402,details,{"PAYMENT-REQUIRED":encode(details)});
}
function pilotChallenge(payment,path,discoveryOnly=false,previewUrl=null,error="Payment required") {
  const o=pilotOffer(path);
  const details={x402Version:2,error:discoveryOnly?"Discovery only: submit valid input before signing":error,
    resource:{url:previewUrl??o.url,description:previewUrl?"PREVIEW ONLY: synthetic unsigned invoice preflight; do not sign or pay.":o.description,mimeType:"application/json"},
    accepts:[paymentRequirements(payment)],
    extensions:{bazaar:{info:{input:{type:"http",method:"POST",bodyType:"json",body:o.input_example},
      output:{type:"json",example:o.output_example}},
      schema:{$schema:"https://json-schema.org/draft/2020-12/schema",type:"object",
      properties:{input:{type:"object",properties:{type:{const:"http"},method:{const:"POST"},bodyType:{const:"json"},body:o.input_schema},
        required:["type","method","bodyType","body"]},output:{type:"object",properties:{type:{const:"json"},example:{type:"object"}},required:["type","example"]}},
      required:["input","output"]}}}};
  return reply(402,details,{"PAYMENT-REQUIRED":encode(details),...(discoveryOnly?{"AEGI-Discovery-Only":"true"}:{})});
}
async function readPilotInput(request,path,allowDiscovery=false){
  const iban=path===IBAN_PATH,invoice=path===INVOICE_PATH;
  if((iban||invoice)&&new URL(request.url).search)return {error:"URL query parameters not accepted",status:400};
  const reader=request.body?.getReader();
  if(!reader)return allowDiscovery?{discovery:true}:{error:"JSON body required",status:400};
  let raw="",size=0;const decoder=new TextDecoder("utf-8",{fatal:true});
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
      if(size>(iban?512:invoice?invoiceInputLimit:4096)){await reader.cancel();return {error:"Body too large",status:413};}raw+=decoder.decode(value,{stream:true});}
    raw+=decoder.decode();
    if(allowDiscovery&&size===0)return {discovery:true};
    if((iban||invoice)&&!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type")??""))return {error:"JSON Content-Type required",status:415};
    const body=JSON.parse(raw);
    if(invoice&&hasDuplicateJsonKeys(raw))return {error:"Duplicate JSON property",status:400};
    if(allowDiscovery&&body&&typeof body==="object"&&!Array.isArray(body)&&Object.keys(body).length===0)return {discovery:true};
    // Exactly one literal key, one JSON string, no duplicate keys or extra metadata.
    if(iban&&!/^\s*\{\s*"iban"\s*:\s*"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"\s*\}\s*$/.test(raw))
      return {error:"Invalid IBAN request",status:400};
    if(!pilotInput(path,body))return {error:"Invalid pilot input",status:400};
    if(invoice&&evaluateInvoiceIntegrity(body).status==="INDETERMINATE")return {error:"Unsupported invoice IBAN country",status:422};
    if(iban){
      const {validateIBANRequest}=await import("./guards/iban/iban-integrity.mjs");
      if(validateIBANRequest(body).status==="INDETERMINATE")return {error:"Unsupported IBAN country",status:422};
    }
    return {body};
  }catch{return {error:"Invalid JSON",status:400};}
  finally{reader.releaseLock();}
}
const directUrl = "https://aegi-integrations.malglaivecyril.workers.dev" + directPath;
const directDescription = "Deterministic JSON batch integrity check: 1–10 objects, 1–20 required top-level fields, missing/null/blank fields and duplicate nonempty string or safe integer IDs. PASS/FAIL with zero-based record and field indexes. 0.01 USDC per batch on Base mainnet; max 4096 bytes; no Apify account. GET, HEAD and unsigned empty POST are discovery only. Submit a valid batch before signing. Retry with the same signed payment and JSON input or a private random Idempotency-Key.";
const directSchema = {type:"object",additionalProperties:false,required:["records","requiredFields"],properties:{
  records:{type:"array",minItems:1,maxItems:10,items:{type:"object"}},
  requiredFields:{type:"array",minItems:1,maxItems:20,uniqueItems:true,items:{type:"string",minLength:1,maxLength:80}}
}};
const directExample = {records:[{id:"example-1",amount:25},{id:"example-2",amount:30}],requiredFields:["id","amount"]};
export const directValidation = {url:directUrl,method:"POST",protocol:"x402",x402Version:2,network:"eip155:8453",price_usdc:"0.01",
  max_records:10,max_body_bytes:4096,description:directDescription,input_schema:directSchema,input_example:directExample,
  execution_authorized:false,next_step:"Use a compatible x402 HTTP client to POST the JSON input; after explicit payment authorization, retry with PAYMENT-SIGNATURE. No Apify credential required."};
// The same shape checks gate unsigned purchase preparation and paid execution.
// Only allowlisted diagnostic codes leave this function; never echo buyer data.
function directInputError(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "expected_object";
  if (Object.keys(body).some(k=>!["records","requiredFields"].includes(k))) return "unsupported_top_level_field";
  const {records,requiredFields}=body;
  if (!Array.isArray(records)) return "records_array_required";
  if (records.length<1||records.length>10) return "records_count_out_of_range";
  if (records.some(r=>!r||typeof r!=="object"||Array.isArray(r))) return "record_object_required";
  if (!Array.isArray(requiredFields)) return "required_fields_array_required";
  if (requiredFields.length<1||requiredFields.length>20) return "required_fields_count_out_of_range";
  if (requiredFields.some(f=>typeof f!=="string"||!f.trim()||f.length>80)) return "invalid_required_field_name";
  if (new Set(requiredFields).size!==requiredFields.length) return "duplicate_required_field_name";
  return null;
}
function directInputRejected(request,code,status=400) {
  audit(request,"payment_input_rejected",{reason:"invalid_json_validation_input",input_error:code});
  return reply(status,{error:"Invalid validation batch",input_error:code,schema:directSchema,
    example:directExample,payment_authorized:false,execution_authorized:false,
    next_step:"Correct the POST input before requesting payment terms. For discovery only, use GET or HEAD /validate-json."});
}
async function readValidatedInput(request,allowDiscovery,validate) {
  const reader=request.body?.getReader();
  if(!reader)return allowDiscovery?{discovery:true}:{error:"json_body_required",status:400};
  const decoder=new TextDecoder();
  let raw="",size=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>4096){await reader.cancel();return {error:"body_too_large",status:413};}
      raw+=decoder.decode(value,{stream:true});
    }
    raw+=decoder.decode();
  } finally {reader.releaseLock();}
  if(allowDiscovery&&size===0)return {discovery:true};
  let body;
  try {body=JSON.parse(raw);} catch {return {error:"invalid_json",status:400};}
  if(allowDiscovery&&body&&typeof body==="object"&&!Array.isArray(body)&&Object.keys(body).length===0)return {discovery:true};
  const error=validate(body);
  return error?{error,status:400}:{body};
}
const readDirectInput=(request,allowDiscovery=false)=>readValidatedInput(request,allowDiscovery,directInputError);
export function validateJson(body) {
  if(directInputError(body))return null;
  const {records,requiredFields}=body;
  const issues=[], seen=new Map();
  records.forEach((r,record_index)=>{
    requiredFields.forEach((f,field_index)=>{
      const value=Object.hasOwn(r,f)?r[f]:undefined;
      if(value===undefined||value===null||(typeof value==="string"&&!value.trim()))
        issues.push({code:"required_field_empty",record_index,field_index});
    });
    if(Object.hasOwn(r,"id")&&((typeof r.id==="string"&&r.id.trim())||Number.isSafeInteger(r.id))){
      const id=typeof r.id+":"+String(r.id);
      if(seen.has(id))issues.push({code:"duplicate_id",record_index,first_record_index:seen.get(id)});
      else seen.set(id,record_index);
    }
  });
  return {status:issues.length?"FAIL":"PASS",validator:"aegi-json-integrity-v1",
    records_checked:records.length,issue_count:issues.length,issues};
}
async function digestText(text) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),
    b=>b.toString(16).padStart(2,"0")).join("");
}
function directChallenge(payment,discoveryOnly=false,resourceUrl=directUrl,error="Payment required") {
  const details={x402Version:2,error:discoveryOnly?"Discovery only: submit a valid JSON batch before authorizing payment.":error,resource:{url:resourceUrl,description:directDescription,mimeType:"application/json"},
    accepts:[paymentRequirements(payment)],extensions:{bazaar:{
      info:{input:{type:"http",method:"POST",bodyType:"json",body:directExample},
        output:{type:"json",example:{status:"PASS",validator:"aegi-json-integrity-v1",records_checked:2,issue_count:0,issues:[],verification_id:"a".repeat(64)}}},
      schema:{$schema:"https://json-schema.org/draft/2020-12/schema",type:"object",properties:{
        input:{type:"object",properties:{type:{const:"http",type:"string"},method:{type:"string",enum:["POST"]},bodyType:{const:"json",type:"string"},body:directSchema},
          required:["type","method","bodyType","body"],additionalProperties:false},
        output:{type:"object",properties:{type:{type:"string"},example:{type:"object"}},required:["type"]}
      },required:["input"]}
    }}};
  return reply(402,details,{"PAYMENT-REQUIRED":encode(details),...(discoveryOnly?{"AEGI-Discovery-Only":"true"}:{})});
}

const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const authorizationTopic = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const address = /^0x[0-9a-f]{40}$/i;
const hash = /^0x[0-9a-f]{64}$/i;
const topic = (value) => "0x" + value.slice(2).padStart(64, "0");
// ASCII-safe JSON preserves Unicode through standard Base64 and legacy atob/JSON.parse clients.
const encode = (value) => btoa(JSON.stringify(value).replace(/[^\x00-\x7F]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));
// Strict UTF-8 base64 decode for incoming x402 headers (handles multi-byte UTF-8 without mojibake).
function decodeBase64Json(value) {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

function reply(status, body, headers = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store", ...headers } });
}

// Discovery challenges are read-only and use the exact settlement requirements.
function paymentRequirements({ network, asset, amount, payTo, tokenName }) {
  return { scheme: "exact", network, asset, amount, payTo, maxTimeoutSeconds: 60,
    extra: { name: tokenName, version: "2" } };
}

const transferInputSchema = {type:"object",additionalProperties:false,properties:{
  transaction:{type:"string",pattern:"^0x[0-9a-fA-F]{64}$"},
  recipient:{type:"string",pattern:"^0x[0-9a-fA-F]{40}$"},
  amount:{type:"string",pattern:"^[1-9][0-9]{0,77}$",description:"Expected USDC amount in base units. 1000000 equals 1 USDC."}
},required:["transaction","recipient","amount"]};
export const transferVerification = {
  url:"https://aegi-integrations.malglaivecyril.workers.dev/verify-transfer",
  method:"POST",protocol:"x402",x402Version:2,
  description:"Verify a finalized native USDC transfer on Optimism Mainnet against its transaction hash, recipient and amount. Useful for payment and refund reconciliation. Payment for the check is separate, in Base Mainnet USDC.",
  verified_network:"eip155:10",payment_network:livePayment.network,price_usdc:"0.01",
  tags:["USDC","Optimism","verification","data-integrity","transfer","refund","reconciliation"],
  input_schema:transferInputSchema,
  input_example:{transaction:"0x"+"1".repeat(64),recipient:"0x"+"2".repeat(40),amount:"1000000"},
  execution_authorized:false,
  next_step:"POST the JSON to obtain current terms in PAYMENT-REQUIRED. After explicit payment authorization, retry the same request with PAYMENT-SIGNATURE using an x402-capable HTTP client. Read PAYMENT-RESPONSE for the receipt. An optional private random 32-byte hexadecimal Idempotency-Key can be used for recovery."
};
function paymentChallenge(payment,resourceUrl=transferVerification.url,discoveryOnly=false,error="Payment required") {
  const {description, input_schema: bodySchema} = transferVerification;
  const details = {
    x402Version: 2, error: discoveryOnly?"Discovery only: submit a valid transfer input before authorizing payment.":error,
    resource: { url: resourceUrl,
      description, mimeType: "application/json", serviceName: "AEGI Intelligence",
      tags: transferVerification.tags },
    accepts: [paymentRequirements(payment)],
    extensions: { bazaar: {
      info: { input: { type: "http", method: "POST", bodyType: "json",
        body: transferVerification.input_example },
        output: { type: "json", example: {
          status: "confirmed", matching_event: "0x0",
          transaction: "0x" + "1".repeat(64), block: 123456789,
          finalized_height: 123456999, verification_id: "a".repeat(64)
        } } },
      schema: { $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object", properties: {
          input: { type: "object", properties: {
            type: { const: "http", type: "string" }, method: { type: "string", enum: ["POST"] },
            bodyType: { const: "json", type: "string" }, body: bodySchema
          }, required: ["type", "method", "bodyType", "body"], additionalProperties: false },
          output: { type: "object", properties: { type: { type: "string" }, example: { type: "object" } }, required: ["type"] }
        }, required: ["input"] }
    } }
  };
  return reply(402, details, { "PAYMENT-REQUIRED": encode(details), ...(discoveryOnly?{"AEGI-Discovery-Only":"true"}:{}) });
}
function transferInputError(body) {
  if (!body||typeof body!=="object"||Array.isArray(body)) return "expected_object";
  if (Object.keys(body).some(k=>!["transaction","recipient","amount"].includes(k))) return "unsupported_top_level_field";
  if (typeof body.transaction!=="string"||!hash.test(body.transaction)) return "transaction_hash_required";
  if (typeof body.recipient!=="string"||!address.test(body.recipient)) return "recipient_address_required";
  if (typeof body.amount!=="string"||! /^[1-9][0-9]{0,77}$/.test(body.amount)) return "amount_base_units_required";
  return null;
}
function transferInputRejected(request,code,status=400) {
  audit(request,"payment_input_rejected",{reason:"invalid_transfer_input",input_error:code});
  return reply(status,{error:"Invalid transfer verification input",input_error:code,schema:transferInputSchema,
    example:transferVerification.input_example,payment_authorized:false,execution_authorized:false,
    next_step:"Correct the POST input before authorizing payment. GET and HEAD are discovery only."});
}

// Never persist the facilitator message: it may contain a full signed authorization.
export function safeFacilitatorReason(reason) {
  const allowed = new Set([
    "invalid_exact_evm_insufficient_balance",
    "insufficient_funds",
    "invalid_signature",
    "invalid_payload",
    "invalid_x402_version",
    "invalid_exact_evm_signature",
    "invalid_exact_evm_nonce",
    "invalid_exact_evm_valid_before",
    "invalid_exact_evm_valid_after",
    "invalid_exact_evm_payload_authorization_valid_after",
    "invalid_exact_evm_payload_authorization_valid_before",
    "invalid_exact_evm_payload_authorization_value_mismatch",
    "invalid_exact_evm_payload_authorization_from_mismatch",
    "invalid_exact_evm_payload_authorization_to_mismatch",
    "invalid_exact_evm_payload_signature",
    "invalid_exact_evm_payload_recipient_mismatch",
    "invalid_exact_evm_payload",
    "invalid_exact_evm_transaction_simulation_failed",
    "invalid_network",
    "invalid_payment_requirements",
    "invalid_scheme",
    "unsupported_scheme",
    "invalid_transaction_state",
    "unexpected_verify_error",
  ]);
  return allowed.has(reason) ? reason : "unknown_or_unclassified";
}

// Preserve explicit x402 rejection shapes on HTTP 200/400/402/422.
// Rate limits (429), auth errors (401/403), outages (5xx), malformed or
// contradictory responses always remain fail-closed (unavailable).
// A non-2xx response can NEVER authorize settlement.
async function verifyPayment(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  let result;
  try { result = await response.json(); }
  catch {
    const err = new Error(response.status === 429 ? "facilitator_rate_limited" : "facilitator_invalid_json");
    err.httpStatus = response.status;
    throw err;
  }
  if (response.ok && result?.isValid === true) return { isValid: true, http_status: response.status };
  if ((response.ok || [400, 402, 422].includes(response.status)) && result?.isValid === false) {
    return { isValid: false, http_status: response.status, invalidReason: safeFacilitatorReason(result.invalidReason) };
  }
  const err = new Error(response.status === 429 ? "facilitator_rate_limited" : "facilitator_unavailable");
  err.httpStatus = response.status;
  throw err;
}

async function post(url, body, timeoutMs = 25000) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const result = await response.json();
  if (!response.ok) throw new Error("Upstream rejected the request");
  return result;
}

async function rpc(method, params, url = "https://mainnet.optimism.io", timeoutMs = 25000) {
  const { result, error } = await post(url, { jsonrpc: "2.0", id: 1, method, params }, timeoutMs);
  if (error) throw new Error("OP Mainnet RPC failed");
  return result;
}

const PAYMENT_RPC_PROVIDER_TIMEOUT_MS = 1500;
const PAYMENT_RPC_HEDGE_DELAY_MS = 300;
const PAYMENT_RPC_TOTAL_BUDGET_MS = 2500;
const PAYMENT_BLOCK_MAX_AGE_SEC = 120;
const PAYMENT_BLOCK_MAX_FUTURE_SEC = 60;
const PAYMENT_BLOCK_DRIFT_TOLERANCE = 32n;
const PAYMENT_BLOCK_REORG_TOLERANCE = 16n;
const CANONICAL_NONZERO_HEX = /^0x[1-9a-f][0-9a-f]{0,14}$/i;
const PAYMENT_CHAIN_IDS = { "eip155:8453": "0x2105", "eip155:84532": "0x14a34" };
const PAYMENT_RPC_REASONS = new Set([
  "payment_rpc_timeout",
  "payment_rpc_redirect",
  "payment_rpc_rate_limited",
  "payment_rpc_http",
  "payment_rpc_transport",
  "payment_rpc_invalid_response",
  "payment_rpc_chain_mismatch",
  "payment_rpc_invalid_block",
  "payment_rpc_stale_block",
  "payment_rpc_incoherent_block",
  "payment_rpc_budget_exceeded",
  "payment_rpc_hedge_slow_primary",
]);

function waitSignal(ms) {
  let timer;
  const promise = new Promise((resolve) => {
    timer = setTimeout(() => resolve("timeout"), Math.max(0, ms));
  });
  return { promise, clear: () => clearTimeout(timer) };
}

// Read-only payment chain RPC helper: manual redirect rejection, bounded timeout,
// strict JSON-RPC envelope validation. Never invokes settlement.
async function paymentRpcRead(url, method, params, signal) {
  let r;
  try {
    r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      redirect: "manual",
      signal,
    });
  } catch (e) {
    if (signal.aborted || ["TimeoutError", "AbortError"].includes(e?.name)) throw new Error("payment_rpc_timeout");
    if (/redirect/i.test(e?.message ?? "")) throw new Error("payment_rpc_redirect");
    throw new Error("payment_rpc_transport");
  }
  if (r.status >= 300 && r.status < 400) throw new Error("payment_rpc_redirect");
  if (!r.ok) throw new Error(r.status === 429 ? "payment_rpc_rate_limited" : "payment_rpc_http");
  let d;
  try { d = await r.json(); } catch { throw new Error("payment_rpc_invalid_response"); }
  if (!d || typeof d !== "object" || Array.isArray(d) || d.error || !Object.hasOwn(d, "result")) {
    throw new Error("payment_rpc_invalid_response");
  }
  return d.result;
}

// Staggered hedged read-only failover for pre-settlement eth_blockNumber.
// Queries secondary ONLY if primary fails/invalidates or exceeds hedgeDelayMs.
// Strictly read-only: never invokes or races settlement.
export async function readPaymentChainBlock(network, primaryUrl, opts = {}) {
  const expectedChainId = PAYMENT_CHAIN_IDS[network];
  const nowFn = opts.now ?? Date.now;
  const startedAt = nowFn();
  if (!expectedChainId || typeof primaryUrl !== "string") {
    return {
      ok: false,
      reason: "payment_rpc_chain_mismatch",
      meta: {
        rpc_role: "none",
        rpc_failover_attempted: false,
        rpc_failover_outcome: "failed",
        rpc_final_failure_reason: "payment_rpc_chain_mismatch",
        rpc_elapsed_ms: 0,
      },
    };
  }
  const sources = network === "eip155:8453"
    ? [...new Set([primaryUrl, "https://mainnet.base.org"])]
    : [primaryUrl];
  const providerTimeoutMs = opts.providerTimeoutMs ?? PAYMENT_RPC_PROVIDER_TIMEOUT_MS;
  const totalBudgetMs = opts.totalBudgetMs ?? PAYMENT_RPC_TOTAL_BUDGET_MS;
  const hedgeDelayMs = Math.min(opts.hedgeDelayMs ?? PAYMENT_RPC_HEDGE_DELAY_MS, providerTimeoutMs);
  const deadline = startedAt + totalBudgetMs;
  const lastObservedBlock = opts.lastObservedBlock ?? null;
  const lastObservedAtMs = opts.lastObservedAtMs ?? null;

  function startProvider(index) {
    const url = sources[index];
    const role = index === 0 ? "primary" : "secondary";
    const provider = new URL(url).hostname;
    const remaining = deadline - nowFn();
    if (remaining <= 0) {
      return {
        index, role, provider,
        cancel: () => {},
        promise: Promise.resolve({ ok: false, index, role, provider, reason: "payment_rpc_budget_exceeded" }),
      };
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error("payment_rpc_timeout")), Math.min(providerTimeoutMs, remaining));
    const promise = (async () => {
      try {
        const [chainId, blockHex, latestBlock] = await Promise.all([
          paymentRpcRead(url, "eth_chainId", [], ac.signal),
          paymentRpcRead(url, "eth_blockNumber", [], ac.signal),
          paymentRpcRead(url, "eth_getBlockByNumber", ["latest", false], ac.signal),
        ]);
        if (typeof chainId !== "string" || chainId.toLowerCase() !== expectedChainId) {
          throw new Error("payment_rpc_chain_mismatch");
        }
        if (typeof blockHex !== "string" || !CANONICAL_NONZERO_HEX.test(blockHex)) {
          throw new Error("payment_rpc_invalid_block");
        }
        if (!latestBlock || typeof latestBlock !== "object"
          || typeof latestBlock.number !== "string" || !CANONICAL_NONZERO_HEX.test(latestBlock.number)
          || typeof latestBlock.timestamp !== "string" || !CANONICAL_NONZERO_HEX.test(latestBlock.timestamp)) {
          throw new Error("payment_rpc_invalid_block");
        }
        const blockNum = BigInt(blockHex);
        const latestNum = BigInt(latestBlock.number);
        const drift = blockNum >= latestNum ? blockNum - latestNum : latestNum - blockNum;
        if (drift > PAYMENT_BLOCK_DRIFT_TOLERANCE) {
          throw new Error("payment_rpc_incoherent_block");
        }
        const nowSec = Math.floor(nowFn() / 1000);
        const blockTs = Number(BigInt(latestBlock.timestamp));
        const ageSec = nowSec - blockTs;
        if (!Number.isFinite(blockTs) || ageSec > PAYMENT_BLOCK_MAX_AGE_SEC) {
          throw new Error("payment_rpc_stale_block");
        }
        if (ageSec < -PAYMENT_BLOCK_MAX_FUTURE_SEC) {
          throw new Error("payment_rpc_incoherent_block");
        }
        const effectiveBlock = blockNum <= latestNum ? blockNum : latestNum;
        if (lastObservedBlock !== null) {
          if (effectiveBlock + PAYMENT_BLOCK_REORG_TOLERANCE < lastObservedBlock) {
            throw new Error("payment_rpc_stale_block");
          }
          if (lastObservedAtMs !== null) {
            const elapsedSec = Math.max(0, (nowFn() - lastObservedAtMs) / 1000);
            const maxAdvance = BigInt(Math.ceil(elapsedSec * 50)) + 10000n;
            if (effectiveBlock > lastObservedBlock + maxAdvance) {
              throw new Error("payment_rpc_incoherent_block");
            }
          }
        }
        return { ok: true, index, role, provider, blockHex: "0x" + effectiveBlock.toString(16), blockNum: effectiveBlock };
      } catch (err) {
        const reason = PAYMENT_RPC_REASONS.has(err?.message) ? err.message : "payment_rpc_transport";
        return { ok: false, index, role, provider, reason };
      } finally {
        clearTimeout(timer);
      }
    })();
    return { index, role, provider, promise, cancel: () => { clearTimeout(timer); ac.abort(); } };
  }

  const p0 = startProvider(0);
  if (sources.length === 1) {
    const r0 = await p0.promise;
    if (r0.ok) {
      return {
        ok: true, blockHex: r0.blockHex, blockNum: r0.blockNum,
        meta: { rpc_role: "primary", rpc_provider: r0.provider, rpc_failover_attempted: false, rpc_failover_outcome: "primary_ok", rpc_elapsed_ms: Math.max(0, nowFn() - startedAt) },
      };
    }
    return {
      ok: false, reason: r0.reason,
      meta: { rpc_role: "none", rpc_failover_attempted: false, rpc_failover_reason: r0.reason, rpc_failover_outcome: "failed", rpc_final_failure_reason: r0.reason, rpc_elapsed_ms: Math.max(0, nowFn() - startedAt) },
    };
  }

  const hedge = waitSignal(hedgeDelayMs);
  const firstEvent = await Promise.race([
    p0.promise.then((res) => ({ kind: "p0", res })),
    hedge.promise.then(() => ({ kind: "hedge" })),
  ]);
  hedge.clear();

  // Nominal fast path: primary succeeded before hedgeDelayMs -> secondary NEVER called.
  if (firstEvent.kind === "p0" && firstEvent.res.ok) {
    return {
      ok: true,
      blockHex: firstEvent.res.blockHex,
      blockNum: firstEvent.res.blockNum,
      meta: {
        rpc_role: "primary",
        rpc_provider: firstEvent.res.provider,
        rpc_failover_attempted: false,
        rpc_failover_outcome: "primary_ok",
        rpc_elapsed_ms: Math.max(0, nowFn() - startedAt),
      },
    };
  }

  // Primary failed early -> immediate failover to secondary.
  if (firstEvent.kind === "p0" && !firstEvent.res.ok) {
    const primaryReason = firstEvent.res.reason;
    const p1 = startProvider(1);
    const r1 = await p1.promise;
    if (r1.ok) {
      return {
        ok: true,
        blockHex: r1.blockHex,
        blockNum: r1.blockNum,
        meta: {
          rpc_role: "secondary",
          rpc_provider: r1.provider,
          rpc_failover_attempted: true,
          rpc_failover_reason: primaryReason,
          rpc_failover_outcome: "secondary_ok",
          rpc_elapsed_ms: Math.max(0, nowFn() - startedAt),
        },
      };
    }
    return {
      ok: false,
      reason: r1.reason,
      meta: {
        rpc_role: "none",
        rpc_failover_attempted: true,
        rpc_failover_reason: primaryReason,
        rpc_failover_outcome: "failed",
        rpc_final_failure_reason: r1.reason,
        rpc_elapsed_ms: Math.max(0, nowFn() - startedAt),
      },
    };
  }

  // Primary still in flight after hedgeDelayMs -> fire read-only secondary in parallel and take first valid result.
  const p1 = startProvider(1);
  let r0 = null, r1 = null;
  const winner = await new Promise((resolve) => {
    let settled = false;
    const finish = (val) => { if (!settled) { settled = true; resolve(val); } };
    p0.promise.then((res) => {
      r0 = res;
      if (res.ok) { p1.cancel(); finish(res); }
      else if (r1) finish(null);
    });
    p1.promise.then((res) => {
      r1 = res;
      if (res.ok) { p0.cancel(); finish(res); }
      else if (r0) finish(null);
    });
  });

  if (winner) {
    const primaryReason = r0 && !r0.ok ? r0.reason : "payment_rpc_hedge_slow_primary";
    return {
      ok: true,
      blockHex: winner.blockHex,
      blockNum: winner.blockNum,
      meta: {
        rpc_role: winner.role,
        rpc_provider: winner.provider,
        rpc_failover_attempted: true,
        rpc_failover_reason: primaryReason,
        rpc_failover_outcome: winner.index === 0 ? "primary_ok" : "secondary_ok",
        rpc_elapsed_ms: Math.max(0, nowFn() - startedAt),
      },
    };
  }

  const primaryReason = r0?.reason ?? "payment_rpc_timeout";
  const finalReason = r1?.reason ?? primaryReason;
  return {
    ok: false,
    reason: finalReason,
    meta: {
      rpc_role: "none",
      rpc_failover_attempted: true,
      rpc_failover_reason: primaryReason,
      rpc_failover_outcome: "failed",
      rpc_final_failure_reason: finalReason,
      rpc_elapsed_ms: Math.max(0, nowFn() - startedAt),
    },
  };
}

// Read-only evidence RPC: staggered hedged failover by complete snapshot, never by
// combining receipts/finality from different providers. No payment retry.
// Qualified free archive-capable endpoints (2026-12-20): publicnode.com replaced after
// returning HTTP 403 on finalized eth_getTransactionReceipt.
const optimismSources=["https://mainnet.optimism.io","https://optimism.gateway.tenderly.co","https://optimism.drpc.org/"];
const OPTIMISM_PROVIDER_TIMEOUT_MS = 2500;
const OPTIMISM_HEDGE_DELAY_MS = 500;
const OPTIMISM_TOTAL_BUDGET_MS = 5000;
const OPTIMISM_ROLES = ["primary", "secondary", "tertiary"];
const OPTIMISM_INDETERMINATE_PRIORITY = {
  transaction_not_found: 1,
  transaction_not_finalized: 2,
  canonical_block_mismatch: 3,
  ambiguous_matching_transfers: 4,
};
async function optimismRead(url,method,params,signal){
  let r;
  try { r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}),redirect:"manual",signal}); }
  catch (e) { const failure=new Error("optimism_rpc_transport"); failure.transport_detail=signal.aborted||["TimeoutError","AbortError"].includes(e?.name)?"timeout_or_abort":/redirect/i.test(e?.message??"")?"redirect":/subrequest|limit/i.test(e?.message??"")?"runtime_limit":/illegal invocation/i.test(e?.message??"")?"runtime_binding":"network_or_runtime"; throw failure; }
  // Workers compatibility date predates fetch_redirect_error. Manual mode
  // plus explicit rejection prevents following any redirect on every runtime.
  if(r.status>=300&&r.status<400){const failure=new Error("optimism_rpc_transport");failure.transport_detail="redirect";throw failure;}
  if(!r.ok)throw new Error(r.status===429?"optimism_rpc_rate_limited":"optimism_rpc_http");
  let d;try{d=await r.json()}catch{throw new Error("optimism_rpc_invalid_response")}
  if(!d||d.error||!Object.hasOwn(d,"result"))throw new Error("optimism_rpc_invalid_response");
  return d.result;
}
// Qualification only. Fixed read-only RPC methods, no payment or stored data.
export async function optimismDiagnostic(transaction){
  const checks=await Promise.all(optimismSources.map(async url=>{
    const methods=[];
    async function run(method,params){
      const start=Date.now();
      try{
        const result=await optimismRead(url,method,params,AbortSignal.timeout(6000));
        methods.push({method,status:result==null?"null":"ok",elapsed_ms:Date.now()-start});
        return result;
      }catch(e){methods.push({method,status:evidenceReason(e),...(e?.transport_detail?{transport_detail:e.transport_detail}:{}),elapsed_ms:Date.now()-start});return null;}
    }
    const chain=await run("eth_chainId",[]);
    const finalized=await run("eth_getBlockByNumber",["finalized",false]);
    const receipt=transaction?await run("eth_getTransactionReceipt",[transaction]):null;
    const block=receipt&&/^0x[0-9a-f]+$/i.test(receipt.blockNumber??"")?await run("eth_getBlockByNumber",[receipt.blockNumber,false]):null;
    return {provider:new URL(url).hostname,chain_ok:chain==="0xa",finalized_block_present:!!finalized?.number,receipt_present:!!receipt,canonical_block_match:!!block?.hash&&block.hash===receipt?.blockHash,methods};
  }));
  return {checks,payment_executed:false};
}
const optimismReasons=new Set(["optimism_rpc_transport","optimism_rpc_rate_limited","optimism_rpc_http","optimism_rpc_invalid_response","optimism_rpc_invalid_evidence","optimism_chain_mismatch"]);
function evidenceReason(error){return optimismReasons.has(error?.message)?error.message:"optimism_rpc_invalid_evidence";}
async function verdictAt([transaction, recipient, amount], url, signal) {
  const [chain, receipt, finalized] = await Promise.all([
    optimismRead(url, "eth_chainId", [], signal),
    optimismRead(url, "eth_getTransactionReceipt", [transaction], signal),
    optimismRead(url, "eth_getBlockByNumber", ["finalized", false], signal),
  ]);
  if (typeof chain !== "string" || chain.toLowerCase() !== "0xa") throw new Error("optimism_chain_mismatch");
  if (!finalized || typeof finalized !== "object" || typeof finalized.number !== "string" || !CANONICAL_NONZERO_HEX.test(finalized.number)) {
    throw new Error("optimism_rpc_invalid_evidence");
  }
  if (receipt === null) return { unavailable: "transaction_not_found" };
  if (typeof receipt !== "object") throw new Error("optimism_rpc_invalid_evidence");
  if (typeof receipt.transactionHash!=="string"||!hash.test(receipt.transactionHash)||
      typeof receipt.blockNumber!=="string"||!CANONICAL_NONZERO_HEX.test(receipt.blockNumber)||
      !hash.test(receipt.blockHash??"")||!["0x0","0x1"].includes(receipt.status)||
      !Array.isArray(receipt.logs)) throw new Error("optimism_rpc_invalid_evidence");
  if (receipt.transactionHash.toLowerCase() !== transaction) throw new Error("optimism_rpc_invalid_evidence");
  if (BigInt(receipt.blockNumber) > BigInt(finalized.number)) return { unavailable: "transaction_not_finalized" };
  const block = await optimismRead(url, "eth_getBlockByNumber", [receipt.blockNumber, false], signal);
  if (!block || typeof block !== "object" || typeof block.hash !== "string" || !hash.test(block.hash)) {
    throw new Error("optimism_rpc_invalid_evidence");
  }
  if (block.number !== undefined && (typeof block.number !== "string" || !CANONICAL_NONZERO_HEX.test(block.number) || BigInt(block.number) !== BigInt(receipt.blockNumber))) {
    throw new Error("optimism_rpc_invalid_evidence");
  }
  if (block.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) return { unavailable: "canonical_block_mismatch" };
  const evidence = { transaction, block: Number(receipt.blockNumber), finalized_height: Number(finalized.number) };
  if (receipt.status !== "0x1") return { verdict: { status: "mismatch", reason: "transaction reverted", ...evidence } };
  const matches = receipt.logs.filter((log) => !log.removed
    && typeof log.address === "string" && log.address.toLowerCase() === "0x0b2c639c533813f4aa9d7837caf62653d097ff85"
    && (!log.blockHash || log.blockHash.toLowerCase() === receipt.blockHash.toLowerCase())
    && (!log.transactionHash || log.transactionHash.toLowerCase() === receipt.transactionHash.toLowerCase())
    && Array.isArray(log.topics) && log.topics.length === 3
    && typeof log.topics[0] === "string" && log.topics[0].toLowerCase() === transferTopic
    && typeof log.topics[2] === "string" && log.topics[2].toLowerCase() === topic(recipient)
    && typeof log.data === "string" && /^0x[0-9a-f]+$/i.test(log.data)
    && BigInt(log.data) === BigInt(amount));
  if (matches.length > 1) return { unavailable: "ambiguous_matching_transfers", terminal: true };
  return {
    verdict: matches.length === 1
      ? { status: "confirmed", matching_event: matches[0].logIndex, ...evidence }
      : { status: "mismatch", matching_events: 0, ...evidence },
  };
}

async function verdict(input, opts = {}){
  const startedAt = Date.now();
  const providerTimeoutMs = opts.providerTimeoutMs ?? OPTIMISM_PROVIDER_TIMEOUT_MS;
  const hedgeDelayMs = Math.min(opts.hedgeDelayMs ?? OPTIMISM_HEDGE_DELAY_MS, providerTimeoutMs);
  const totalBudgetMs = opts.totalBudgetMs ?? OPTIMISM_TOTAL_BUDGET_MS;
  const deadline = startedAt + totalBudgetMs;
  const active = [];
  let lastRpcReason = null;
  let primaryReason = null;
  let bestIndeterminate = null;
  let terminalIndeterminate = false;
  let attempted = 0;

  function recordFailure(index, outcome) {
    if (outcome.unavailable) {
      if (index === 0 && !primaryReason) primaryReason = outcome.unavailable;
      if (!bestIndeterminate || OPTIMISM_INDETERMINATE_PRIORITY[outcome.unavailable] > OPTIMISM_INDETERMINATE_PRIORITY[bestIndeterminate]) {
        bestIndeterminate = outcome.unavailable;
      }
      if (outcome.terminal) terminalIndeterminate = true;
    } else if (outcome.rpcError) {
      if (index === 0 && !primaryReason) primaryReason = outcome.rpcError;
      lastRpcReason = outcome.rpcError;
    }
  }

  function startOpProvider(index) {
    const url = optimismSources[index];
    const provider = new URL(url).hostname;
    const role = OPTIMISM_ROLES[index] ?? "secondary";
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return {
        index, role, provider,
        cancel: () => {},
        promise: Promise.resolve({ index, role, provider, rpcError: "optimism_rpc_transport" }),
      };
    }
    attempted++;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error("optimism_rpc_transport")), Math.min(providerTimeoutMs, remaining));
    const cancel = () => { clearTimeout(timer); ac.abort(); };
    active.push(cancel);
    const promise = verdictAt(input, url, ac.signal)
      .then((out) => ({ index, role, provider, ...out }))
      .catch((err) => ({ index, role, provider, rpcError: evidenceReason(err) }))
      .finally(() => clearTimeout(timer));
    return { index, role, provider, promise, cancel };
  }

  function cancelAll() { for (const c of active) c(); }

  function buildSuccess(win) {
    cancelAll();
    return {
      verdict: win.verdict,
      meta: {
        evidence_rpc_role: win.role,
        evidence_rpc_provider: win.provider,
        evidence_failover_attempted: attempted > 1,
        ...(attempted > 1 ? { evidence_failover_reason: primaryReason ?? "optimism_rpc_hedge_slow_primary" } : {}),
        evidence_failover_outcome: win.index === 0 ? "primary_ok" : "failover_ok",
        evidence_elapsed_ms: Math.max(0, Date.now() - startedAt),
      },
    };
  }

  // Stage 0: start primary provider alone (zero extra RPC calls when primary responds within hedgeDelayMs).
  const p0 = startOpProvider(0);
  const h0 = waitSignal(hedgeDelayMs);
  const ev0 = await Promise.race([
    p0.promise.then((res) => ({ kind: "p0", res })),
    h0.promise.then(() => ({ kind: "hedge" })),
  ]);
  h0.clear();

  if (ev0.kind === "p0") {
    if (ev0.res.verdict) return buildSuccess(ev0.res);
    recordFailure(0, ev0.res);
    if (!terminalIndeterminate && optimismSources.length > 1) {
      // Primary finished without conclusive verdict -> try secondary (hedged to tertiary if secondary stalls).
      const p1 = startOpProvider(1);
      const h1 = waitSignal(hedgeDelayMs);
      const ev1 = await Promise.race([
        p1.promise.then((res) => ({ kind: "p1", res })),
        h1.promise.then(() => ({ kind: "hedge" })),
      ]);
      h1.clear();
      if (ev1.kind === "p1") {
        if (ev1.res.verdict) return buildSuccess(ev1.res);
        recordFailure(1, ev1.res);
        if (!terminalIndeterminate && optimismSources.length > 2) {
          const p2 = startOpProvider(2);
          const r2 = await p2.promise;
          if (r2.verdict) return buildSuccess(r2);
          recordFailure(2, r2);
        }
      } else {
        // Secondary stalled > hedgeDelayMs -> launch tertiary in parallel with secondary.
        const p2 = startOpProvider(2);
        let r1 = null, r2 = null;
        const win12 = await new Promise((resolve) => {
          let done = false;
          const fin = (v) => { if (!done) { done = true; resolve(v); } };
          p1.promise.then((res) => { r1 = res; if (res.verdict) fin(res); else { recordFailure(1, res); if (r2 || terminalIndeterminate) fin(null); } });
          p2.promise.then((res) => { r2 = res; if (res.verdict) fin(res); else { recordFailure(2, res); if (r1 || terminalIndeterminate) fin(null); } });
        });
        if (win12) return buildSuccess(win12);
      }
    }
  } else {
    // Primary stalled > hedgeDelayMs -> launch secondary in parallel; if neither resolves within another hedge window, launch tertiary.
    const p1 = startOpProvider(1);
    let r0 = null, r1 = null, p2 = null, r2 = null;
    const h2 = waitSignal(hedgeDelayMs * 2);
    const win = await new Promise((resolve) => {
      let done = false;
      const fin = (v) => { if (!done) { done = true; h2.clear(); resolve(v); } };
      const maybeFinish = () => {
        if (terminalIndeterminate) { fin(null); return; }
        if (r0 && r1 && (!p2 || r2)) fin(null);
      };
      const launchP2 = () => {
        if (done || p2 || terminalIndeterminate || optimismSources.length < 3) return;
        p2 = startOpProvider(2);
        p2.promise.then((res) => {
          r2 = res;
          if (res.verdict) fin(res);
          else { recordFailure(2, res); maybeFinish(); }
        });
      };
      h2.promise.then(() => { if (!done && !r0?.verdict && !r1?.verdict) launchP2(); });
      p0.promise.then((res) => {
        r0 = res;
        if (res.verdict) fin(res);
        else { recordFailure(0, res); if (r1) launchP2(); maybeFinish(); }
      });
      p1.promise.then((res) => {
        r1 = res;
        if (res.verdict) fin(res);
        else { recordFailure(1, res); if (r0) launchP2(); maybeFinish(); }
      });
    });
    if (win) return buildSuccess(win);
  }

  cancelAll();
  const elapsedMs = Math.max(0, Date.now() - startedAt);
  if (bestIndeterminate) {
    return {
      verdict: null,
      unavailableReason: bestIndeterminate,
      meta: {
        evidence_rpc_role: "none",
        evidence_failover_attempted: attempted > 1,
        ...(primaryReason ? { evidence_failover_reason: primaryReason } : {}),
        evidence_failover_outcome: "indeterminate",
        evidence_final_failure_reason: bestIndeterminate,
        evidence_elapsed_ms: elapsedMs,
      },
    };
  }
  const finalReason = lastRpcReason ?? "optimism_rpc_transport";
  const failure = new Error(finalReason);
  failure.rpcMeta = {
    evidence_rpc_role: "none",
    evidence_failover_attempted: attempted > 1,
    ...(primaryReason ? { evidence_failover_reason: primaryReason } : {}),
    evidence_failover_outcome: "failed",
    evidence_final_failure_reason: finalReason,
    evidence_elapsed_ms: elapsedMs,
  };
  throw failure;
}

// Qualification is evidence-based and per request, not a persistent agent identity.
export function qualifyBuyer(request, stage = "", network = "", recovered = false) {
  const bot = request.cf?.botManagement;
  const identity = bot?.signedAgent === true ? "cloudflare_signed_agent" :
    bot?.verifiedBot === true ? "cloudflare_verified_bot" : "unknown";
  const declared = (request.headers.get("AEGI-Payment-Protocol") || "").trim().toLowerCase();
  const proofPresent = ["/verify-transfer",directPath,GUARD_PATH,...pilotPaths].includes(new URL(request.url).pathname) &&
    Boolean(request.headers.get("PAYMENT-SIGNATURE"));
  const signal = proofPresent ? "x402_proof_present_unverified" :
    declared === "x402" ? "x402_self_declared" :
    declared === "ap2" ? "ap2_self_declared" : "none";
  const source = /^AEGI-controlled-[a-z-]+\/[0-9.]+$/.test(request.headers.get("User-Agent") || "")
    ? "self_declared_control" : "unattributed";
  let buyer_class = identity === "unknown" ? "A0" : "A1";
  let qualification_evidence = identity === "unknown" ? "no_verified_signal" : identity;
  if (signal !== "none") { buyer_class = "A2"; qualification_evidence = signal; }
  // These stages are generated only by server-side verification, not caller headers.
  // Never treat testnet, recovered responses, or an unverified proof as a new sale.
  if (network === "eip155:8453" && stage === "payment_verified") {
    buyer_class = "A3"; qualification_evidence = "facilitator_verified_operation";
  }
  if (network === "eip155:8453" && (stage === "settlement_recorded" || (stage === "paid_response_returned" && !recovered))) {
    buyer_class = "A4"; qualification_evidence = stage === "paid_response_returned" ? "paid_response_delivered" : "facilitator_settlement_recorded";
  }
  return { buyer_class, qualification_evidence, identity_status: identity,
    payment_signal: signal, source, qualification_version: "1",
    ...(network === "eip155:84532" ? { testnet: true } : {}) };
}

// Server-generated per-request correlation; never log payment signatures, keys, payloads or customer data.
function audit(request, stage, details = {}) {
  const ingress = request.headers.get("x-aegi-ingress") || "http";
  console.log(JSON.stringify({ event: "payment_stage", route: [directPath,GUARD_PATH,...pilotPaths].includes(new URL(request.url).pathname) ? new URL(request.url).pathname : "/verify-transfer",
    attempt_id: request.headers.get("x-aegi-attempt-id"), ingress, stage, ...details,
    ...qualifyBuyer(request, stage, details.network, details.recovered === true) }));
}
// Public HTTP API only: explicit wallet proof or private recovery key, never ambient
// cookies or browser credentials. Do not apply this policy to private dashboards.
const paymentCors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, AEGI-Discovery-Only",
};
function withPaymentCors(response) {
  const headers = new Headers(response.headers);
  headers.delete("X-AEGI-Recovered");
  for (const [name, value] of Object.entries(paymentCors)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
function paymentPreflight(request) {
  const path=new URL(request.url).pathname;
  const methods = [directPath,"/verify-transfer",...pilotPaths].includes(path) ? "GET, HEAD, POST, OPTIONS" : "POST, OPTIONS";
  return new Response(null, {status:204, headers:{
    ...paymentCors,
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Content-Type, PAYMENT-SIGNATURE, Idempotency-Key, AEGI-Payment-Protocol, X-PAYMENT",
    "Access-Control-Max-Age": "300",
    "Cache-Control": "no-store"
  }});
}
export async function verifyTransfer(request, env, internalAttemptId) {
  if (request.method === "OPTIONS") return paymentPreflight(request);
  const headers = new Headers(request.headers);
  headers.set("x-aegi-attempt-id", internalAttemptId ?? crypto.randomUUID());
  headers.set("x-aegi-ingress",internalAttemptId?"internal":"http");
  const tracked = new Request(request, { headers });
  const signed = Boolean(tracked.headers.get("PAYMENT-SIGNATURE"));
  // Header presence is a diagnostic only, never proof or authorization.
  const legacy = Boolean(tracked.headers.get("X-PAYMENT"));
  const protocol_hint = signed && legacy ? "both" : signed ? "v2_header" : legacy ? "legacy_header" : "none";
  const http_method=["GET","HEAD","POST","PUT","PATCH","DELETE"].includes(tracked.method)?tracked.method:"other";
  const signals={signed,protocol_hint,http_method};
  const activeNetwork = selectPayment(env).network;
  audit(tracked, "payment_request_received", { ...signals, network: activeNetwork, browser_origin_present: tracked.headers.has("Origin"), method: tracked.method === "POST" ? "POST" : "other" });
  try {
    const response = await verifyTransferInner(tracked, env);
    const discovery_only=response.headers.get("AEGI-Discovery-Only")==="true";
    const recovered=response.headers.get("X-AEGI-Recovered")==="1";
    if (response.status === 402) audit(tracked, "payment_challenge_issued", { ...signals, network: activeNetwork, discovery_only });
    if (response.status === 200 && response.headers.has("PAYMENT-RESPONSE"))
      audit(tracked, "paid_response_returned", { network: activeNetwork, recovered });
    audit(tracked, "payment_request_finished", { status: response.status, ...signals, network: activeNetwork, discovery_only, ...(recovered ? { recovered: true } : {}) });
    return withPaymentCors(tracked.method==="HEAD"?new Response(null,{status:response.status,headers:response.headers}):response);
  } catch {
    audit(tracked, "payment_request_failed", { reason: "worker_or_journal_unavailable" });
    const failure=reply(503, { status: "indeterminate", reason: "worker or journal unavailable" });
    return withPaymentCors(tracked.method==="HEAD"?new Response(null,{status:failure.status,headers:failure.headers}):failure);
  }
}
async function verifyTransferInner(request, env) {
  const path=new URL(request.url).pathname;
  const direct = path === directPath;
  const guard = path === GUARD_PATH;
  const pilot = pilotPaths.includes(path);
  const u=new URL(request.url);
  if(path===INVOICE_PATH&&env.AEGI_ENABLE_INVOICE_PREVIEW_PROBE==="1"&&env.AEGI_ENABLE_MAINNET_SETTLEMENT==="0"&&u.protocol==="https:"&&!u.port&&/^[a-z0-9-]+-aegi-integrations\.malglaivecyril\.workers\.dev$/.test(u.hostname)){
    if(u.search)return reply(400,{error:"URL query parameters not accepted",payment_authorized:false});
    if(request.headers.has("PAYMENT-SIGNATURE")||request.headers.has("Idempotency-Key"))return reply(403,{error:"Unsigned preview only; do not sign or pay",payment_authorized:false});
    if(!["GET","POST"].includes(request.method))return reply(405,{error:"POST required"},{Allow:"GET, POST, OPTIONS"});
    const payment=selectPayment(env);
    if(payment.network!=="eip155:84532"||!address.test(payment.payTo??"")||/^0x0{40}$/i.test(payment.payTo))return reply(503,{error:"Preview unavailable"});
    if(request.method==="POST"){const parsed=await readPilotInput(request,path,true);if(parsed.error)return reply(parsed.status,{error:parsed.error,payment_authorized:false});}
    return pilotChallenge(payment,path,true,u.origin+path);
  }
  if(pilot&&!pilotEnabled(env,path)&&!(request.method==="POST"&&(request.headers.has("PAYMENT-SIGNATURE")||/^[0-9a-f]{64}$/.test(request.headers.get("Idempotency-Key")??""))))return reply(404,{error:"unknown route"});
  if(guard&&!guardEnabled(env))return reply(404,{error:"unknown route"});
  const publicDiscovery=direct||path==="/verify-transfer";
  if (request.method !== "POST" && !(publicDiscovery&&["GET","HEAD"].includes(request.method)) && !(pilot&&["GET","HEAD"].includes(request.method))) return reply(405, { error: "POST required" }, { Allow: (publicDiscovery||pilot) ? "GET, HEAD, POST, OPTIONS" : "POST, OPTIONS" });
  const payment = selectPayment(env);
  const { payTo, network } = payment;
  if (!address.test(payTo ?? "") || /^0x0{40}$/i.test(payTo)) {
    return reply(503, { error: "Payment recipient unavailable" });
  }
  // GET and HEAD are discovery only: never forward credentials or execute a paid operation.
  const resourceUrl=cdpPreviewResource(payment,request,env);
  if (publicDiscovery&&["GET","HEAD"].includes(request.method)) return direct?directChallenge(payment,true,resourceUrl):paymentChallenge(payment,resourceUrl,true);
  if((path===IBAN_PATH||path===INVOICE_PATH)&&new URL(request.url).search)return reply(400,{error:"URL query parameters not accepted",payment_authorized:false});
  if (pilot && ["GET","HEAD"].includes(request.method)) return pilotChallenge(payment,path,true);
  // An unsigned discovery probe must not require private operation credentials.
  // Retain unsigned recovery of an existing operation with its private key.
  if (!request.headers.get("PAYMENT-SIGNATURE") && !/^[0-9a-f]{64}$/.test(request.headers.get("Idempotency-Key") ?? "")) {
    const legacyV1=request.headers.has("X-PAYMENT");
    const challengeErr=legacyV1?"Use x402 V2 PAYMENT-SIGNATURE":"Payment required";
    if(direct){
      if(request.headers.has("Idempotency-Key"))return directInputRejected(request,"invalid_idempotency_key");
      // This unsigned purchase request terminates here; no journal, payment
      // facilitator or paid verdict is invoked. GET remains discovery-only.
      // x402scan/AgentCash may probe with a bodyless POST or {}. These
      // return metadata only, not a validated purchase; signed retries
      // always require a real batch and never inherit this exception.
      const parsed=await readDirectInput(request,true);
      if(parsed.discovery)return directChallenge(payment,true,resourceUrl);
      if(parsed.error)return directInputRejected(request,parsed.error,parsed.status);
      audit(request,"payment_input_preflight_passed");
    }else if(path==="/verify-transfer"){
      if(request.headers.has("Idempotency-Key"))return transferInputRejected(request,"invalid_idempotency_key");
      const parsed=await readValidatedInput(request,true,transferInputError);
      if(parsed.discovery)return paymentChallenge(payment,resourceUrl,true);
      if(parsed.error)return transferInputRejected(request,parsed.error,parsed.status);
      audit(request,"payment_input_preflight_passed");
    }
    if(pilot){
      if(request.headers.has("Idempotency-Key"))return reply(400,{error:"Invalid idempotency key"});
      const parsed=await readPilotInput(request,path,true);
      if(parsed.error)return reply(parsed.status,{error:parsed.error,payment_authorized:false});
      return pilotChallenge(payment,path,parsed.discovery===true,null,challengeErr);
    }
    return guard?guardChallenge(payment,request,challengeErr):direct?directChallenge(payment,false,resourceUrl,challengeErr):paymentChallenge(payment,resourceUrl,false,challengeErr);
  }
  return env.AEGI_PAYMENT_JOURNAL.getByName(network).fetch(request);
}

// Optional owner-only notification. Never part of the payment decision.
async function sendSaleBell(env, {network,amount,path,source}) {
  if(network!=="eip155:8453"||source==="self_declared_control"||
    !/^[1-9][0-9]{0,20}$/.test(env.TELEGRAM_CHAT_ID??"")||
    !/^[0-9]+:[A-Za-z0-9_-]+$/.test(env.TELEGRAM_BOT_TOKEN??"")||
    !/^[1-9][0-9]{0,20}$/.test(amount??"")) return;
  const service=pilotOffer(path)?.title??(path===directPath?"JSON Validation":path===GUARD_PATH?"Hosted Guard":"USDC Transfer Verification");
  const units=BigInt(amount), decimal=(units%1000000n).toString().padStart(6,"0").replace(/0+$/,"");
  const price=(units/1000000n).toString()+(decimal?"."+decimal:"");
  let outcome="failed";
  try {
    const response=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/sendMessage",{
      method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text:"AEGI BELL — Nouvelle vente enregistrée\n+"+price+" USDC\n"+service+" — Base mainnet\nRèglement x402 confirmé par le facilitateur et enregistré."}),
      signal:AbortSignal.timeout(3000)
    });
    if(response.ok&&(await response.json()).ok===true)outcome="sent";
  }catch{/* Never log URL, token, chat ID or exception. */}
  console.log(JSON.stringify({event:"aegi_bell",channel:"telegram",outcome,service}));
}

// Option B — Micro-raccordement VRP : corrélation cryptographiquement vérifiée des règlements
// réels du journal de paiement sans modifier les conditions de paiement ni faire confiance à un
// simple identifiant fourni par le client (`X-VRP-Journey-Id` seul est strictement ignoré).
const VRP_PATH_ASSET_MAP = {
  "/validate-json": "aegi-direct-json",
  "/verify-transfer": "aegi-direct-transfer",
  "/transport-guard": "aegi-transport-guard-pilot",
  "/settlement-evidence": "aegi-settlement-evidence-pilot",
  "/validate-iban": "aegi-iban-integrity-pilot",
  "/validate-invoice": "aegi-invoice-integrity-pilot",
};
async function verifyVrpAttributionHeader(request, env) {
  try {
    const secret = env?.AEGI_VRP_ATTRIBUTION_KEY || env?.AEGI_VRP_ADMIN_KEY;
    const token = request.headers.get("X-VRP-Attribution-Token");
    if (typeof secret !== "string" || secret.length < 32 || typeof token !== "string") return null;
    const parts = token.trim().split(".");
    if (parts.length !== 5 || parts[0] !== "vrp1") return null;
    const [, journeyId, tsStr, channel, providedMac] = parts;
    if (!/^[a-zA-Z0-9._:-]{1,64}$/.test(journeyId) || !/^[a-zA-Z0-9._:-]{1,64}$/.test(channel)) return null;
    if (!/^\d{10,12}$/.test(tsStr) || !/^[0-9a-f]{32}$/.test(providedMac)) return null;
    if (/netrust|confidential/i.test(journeyId + channel)) return null;
    const nowSec = Math.floor(Date.now() / 1000), issuedAt = Number(tsStr);
    if (!Number.isSafeInteger(issuedAt) || issuedAt > nowSec + 60 || nowSec - issuedAt > 7 * 86400) return null;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(`vrp1|${journeyId}|${issuedAt}|${channel}`));
    const expectedMac = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
    let diff = 0;
    for (let i = 0; i < 32; i++) diff |= expectedMac.charCodeAt(i) ^ providedMac.charCodeAt(i);
    return diff === 0 ? { journey_id: journeyId, channel } : null;
  } catch { return null; }
}
async function emitVerifiedVrpPaymentStage(sql, request, env, { stageHint, callId, network, path, amountBaseUnits }) {
  try {
    const verified = await verifyVrpAttributionHeader(request, env);
    if (!verified) return;
    const mode = network === "eip155:8453" ? "live" : "simulation";
    const assetId = VRP_PATH_ASSET_MAP[path] || "aegi-x402-service";
    let stage = "purchase_signature_received";
    if (stageHint === "settled") {
      if (!callId) return;
      sql.exec("CREATE TABLE IF NOT EXISTS vrp_verified_attributions (call_id TEXT PRIMARY KEY, journey_id TEXT NOT NULL, settled_at INTEGER NOT NULL)");
      const inserted = sql.exec("INSERT OR IGNORE INTO vrp_verified_attributions (call_id, journey_id, settled_at) VALUES (?, ?, ?) RETURNING call_id", callId, verified.journey_id, Math.floor(Date.now() / 1000)).toArray();
      if (!inserted.length) return; // Zéro double comptabilisation par call_id
      const n = Number(sql.exec("SELECT COUNT(*) AS n FROM vrp_verified_attributions WHERE journey_id = ?", verified.journey_id).toArray()[0]?.n ?? 1);
      stage = n <= 1 ? "purchase_settled" : "repeat_purchase";
    }
    const amt = Number(amountBaseUnits);
    console.log(JSON.stringify({
      event: "vrp_stage",
      schema_version: "vrp-obs/1.0",
      stage,
      journey_id: verified.journey_id,
      protocol: "x402",
      channel: verified.channel,
      mode,
      tenant_id: "aegi",
      asset_id: assetId,
      ...(Number.isSafeInteger(amt) && amt >= 0 ? { currency: "USDC", value_minor: amt } : {}),
      ts_ms: Date.now(),
    }));
  } catch { /* Best-effort observability: never affect payment settlement or response. */ }
}

export class AegiPaymentJournal extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.payment = selectPayment(env);
    this.guardEnv=env;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY, input TEXT NOT NULL, verdict TEXT NOT NULL,
      authorization TEXT NOT NULL UNIQUE, pay_to TEXT NOT NULL, first_block TEXT NOT NULL, settlement TEXT, facilitator_provider TEXT NOT NULL DEFAULT 'existing'
    )`);
    // Additive migration: preserve every existing authorization, verdict and receipt.
    if(!this.sql.exec("PRAGMA table_info(calls)").toArray().some(c=>c.name==="facilitator_provider"))this.sql.exec("ALTER TABLE calls ADD COLUMN facilitator_provider TEXT NOT NULL DEFAULT 'existing'");
    this.lastObservedBlock = null;
    this.lastObservedBlockAtMs = null;
    // In-memory guard against accidental double-debit when a buyer retries with a NEW nonce
    // after an in-flight/uncertain or undelivered (client-disconnected) settlement.
    // Delivered purchases are immediately cleared so legitimate recurring purchases are never blocked.
    this.pendingOrUndeliveredOps = new Map();
    for (const row of this.sql.exec("SELECT first_block FROM calls ORDER BY rowid DESC LIMIT 20").toArray()) {
      if (typeof row.first_block === "string" && CANONICAL_NONZERO_HEX.test(row.first_block)) {
        const n = BigInt(row.first_block);
        if (this.lastObservedBlock === null || n > this.lastObservedBlock) this.lastObservedBlock = n;
      }
    }
  }

  prunePendingOps(nowMs = Date.now()) {
    for (const [k, v] of this.pendingOrUndeliveredOps) {
      if (nowMs - v.createdAtMs > 120000) this.pendingOrUndeliveredOps.delete(k);
    }
    while (this.pendingOrUndeliveredOps.size > 256) {
      const oldest = this.pendingOrUndeliveredOps.keys().next().value;
      if (oldest === undefined) break;
      this.pendingOrUndeliveredOps.delete(oldest);
    }
  }

  async operationFingerprint(payer, path, body, input) {
    if (path === IBAN_PATH || path === INVOICE_PATH) {
      const table = path === IBAN_PATH ? "iban_commitment_key" : "invoice_commitment_key";
      const exists = this.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name=?", table).toArray().length > 0;
      if (!exists) return null;
      const row = this.sql.exec(`SELECT secret FROM ${table} WHERE singleton=1`).toArray()[0];
      if (!row || !/^[a-f0-9]{64}$/.test(row.secret)) return null;
      const key = await crypto.subtle.importKey("raw", Uint8Array.from(row.secret.match(/../g), (b) => parseInt(b, 16)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const payload = path === IBAN_PATH ? body.iban : canonicalInvoiceInput(body);
      const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(JSON.stringify(["aegi-op-guard-v1", payer, path, payload])));
      return payer + ":" + path + ":hmac:" + Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
    }
    return payer + ":" + path + ":" + await digestText(path + ":" + JSON.stringify(input ?? body));
  }

  // Private keyed commitment, never an externally computable IBAN fingerprint.
  // The key stays in this DO's storage trust boundary. Existing rows cannot be
  // recovered if the key is lost; never silently rotate or regenerate it then.
  async ibanCommitment(id,body,existing) {
    this.sql.exec("CREATE TABLE IF NOT EXISTS iban_commitment_key (singleton INTEGER PRIMARY KEY CHECK(singleton=1), secret TEXT NOT NULL)");
    let row=this.sql.exec("SELECT secret FROM iban_commitment_key WHERE singleton=1").toArray()[0];
    if(!row){
      if(existing||this.sql.exec("SELECT id FROM calls WHERE input LIKE ? LIMIT 1",'["/validate-iban:v1","hmac_sha256:%').toArray().length)throw Error("iban_commitment_key_missing");
      const secret=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
      this.sql.exec("INSERT OR IGNORE INTO iban_commitment_key (singleton,secret) VALUES (1,?)",secret);
      row=this.sql.exec("SELECT secret FROM iban_commitment_key WHERE singleton=1").one();
    }
    if(!/^[a-f0-9]{64}$/.test(row.secret))throw Error("iban_commitment_key_invalid");
    const key=await crypto.subtle.importKey("raw",Uint8Array.from(row.secret.match(/../g),b=>parseInt(b,16)),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const mac=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(JSON.stringify(["aegi-iban-input-v1",id,body.iban])));
    return JSON.stringify([IBAN_PATH+":v1","hmac_sha256:"+Array.from(new Uint8Array(mac),b=>b.toString(16).padStart(2,"0")).join("")]);
  }

  async invoiceCommitment(id,body,existing) {
    this.sql.exec("CREATE TABLE IF NOT EXISTS invoice_commitment_key (singleton INTEGER PRIMARY KEY CHECK(singleton=1), secret TEXT NOT NULL)");
    let row=this.sql.exec("SELECT secret FROM invoice_commitment_key WHERE singleton=1").toArray()[0];
    if(!row){
      if(existing||this.sql.exec("SELECT id FROM calls WHERE input LIKE ? LIMIT 1",'["/validate-invoice:v1","hmac_sha256:%').toArray().length)throw Error("invoice_commitment_key_missing");
      const secret=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
      this.sql.exec("INSERT OR IGNORE INTO invoice_commitment_key (singleton,secret) VALUES (1,?)",secret);
      row=this.sql.exec("SELECT secret FROM invoice_commitment_key WHERE singleton=1").one();
    }
    if(!/^[a-f0-9]{64}$/.test(row.secret))throw Error("invoice_commitment_key_invalid");
    const key=await crypto.subtle.importKey("raw",Uint8Array.from(row.secret.match(/../g),b=>parseInt(b,16)),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const mac=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(JSON.stringify(["aegi-invoice-input-v1",id,canonicalInvoiceInput(body)])));
    return JSON.stringify([INVOICE_PATH+":v1","hmac_sha256:"+Array.from(new Uint8Array(mac),b=>b.toString(16).padStart(2,"0")).join("")]);
  }

  async recover(row) {
    const { network, asset, rpc: paymentRpc, amount } = this.payment;
    const [payer, nonce] = row.authorization.split(":");
    const rpcSources = network === "eip155:8453"
      ? [paymentRpc, "https://mainnet.base.org"]
      : [paymentRpc];
    const startBlock = BigInt(row.first_block);
    const deadlineMs = Date.now() + 20000;
    const rpcCall = (method, params, source) => {
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) throw Error("recover_deadline_exceeded");
      return rpc(method, params, source, Math.min(6000, remaining));
    };
    // Scan up to 6 bounded windows of 5,000 blocks (30,000 blocks = ~100 min on Base 0.2s blocks)
    // with automatic 1,000-block fallback, read-only RPC failover and a 6s/request, 20s total deadline
    // so transient 429/5xx or hanging RPCs never exceed edge/client timeouts.
    for (const sourceRpc of rpcSources) {
      if (Date.now() >= deadlineMs) break;
      let finalBlock;
      try { finalBlock = await rpcCall("eth_getBlockByNumber", ["finalized", false], sourceRpc); }
      catch { continue; }
      if (!finalBlock || !/^0x[0-9a-f]+$/i.test(finalBlock.number ?? "")) continue;
      const finalizedNum = BigInt(finalBlock.number);
      if (finalizedNum < startBlock) return null;
      let used = null;
      const scanRange = async (fromStart, windowCount, stride) => {
        for (let w = 0; w < windowCount; w++) {
          const fromNum = fromStart + BigInt(w) * stride;
          if (fromNum > finalizedNum) break;
          const limit = fromNum + stride - 1n;
          const toBlock = finalizedNum <= limit ? finalBlock.number : "0x" + limit.toString(16);
          const logs = await rpcCall("eth_getLogs", [{
            address: asset, fromBlock: "0x" + fromNum.toString(16), toBlock,
            topics: [authorizationTopic, topic(payer), nonce],
          }], sourceRpc);
          if (Array.isArray(logs) && logs.length > 0) return logs;
        }
        return null;
      };
      try {
        used = await scanRange(startBlock, 6, 5000n);
      } catch {
        try { used = await scanRange(startBlock, 3, 1000n); }
        catch { used = undefined; }
      }
      if (used === undefined) continue;
      if (!used || used.length !== 1 || used[0].removed) return null;
      let receipt, canonical;
      try {
        receipt = await rpcCall("eth_getTransactionReceipt", [used[0].transactionHash], sourceRpc);
        if (!receipt?.blockNumber || !/^0x[0-9a-f]+$/i.test(receipt.blockNumber)) return null;
        canonical = await rpcCall("eth_getBlockByNumber", [receipt.blockNumber, false], sourceRpc);
      } catch { continue; }
      if (receipt?.status !== "0x1"
        || typeof receipt.blockHash !== "string" || typeof used[0].blockHash !== "string"
        || receipt.blockHash.toLowerCase() !== used[0].blockHash.toLowerCase()
        || typeof canonical?.hash !== "string" || canonical.hash.toLowerCase() !== receipt.blockHash.toLowerCase()
        || typeof receipt.transactionHash !== "string" || typeof used[0].transactionHash !== "string"
        || receipt.transactionHash.toLowerCase() !== used[0].transactionHash.toLowerCase()) return null;
      const matches = receipt.logs.filter((log) => !log.removed
        && typeof log.address === "string" && log.address.toLowerCase() === asset
        && Array.isArray(log.topics) && log.topics.length === 3
        && typeof log.topics[0] === "string" && log.topics[0].toLowerCase() === transferTopic
        && typeof log.topics[1] === "string" && log.topics[1].toLowerCase() === topic(payer)
        && typeof log.topics[2] === "string" && log.topics[2].toLowerCase() === topic(row.pay_to)
        && typeof log.data === "string" && /^0x[0-9a-f]+$/i.test(log.data)
        && BigInt(log.data) === BigInt(amount));
      if (matches.length !== 1) return null;
      const header = encode({ success: true, network, payer, transaction: receipt.transactionHash });
      this.sql.exec("UPDATE calls SET settlement = ? WHERE id = ? AND settlement IS NULL", header, row.id);
      await this.ctx.storage.sync();
      return this.sql.exec("SELECT settlement FROM calls WHERE id = ?", row.id).one().settlement;
    }
    return null;
  }

  async fetch(request) {
    // This route is reachable only through the authenticated preview diagnostic.
    if(new URL(request.url).pathname==="/__internal/optimism-probe"){
      if(request.method!=="GET"||this.payment.network!=="eip155:84532"||this.guardEnv.AEGI_ENABLE_CDP_TESTNET!=="1")return reply(404,{error:"unknown route"});
      const tx=new URL(request.url).searchParams.get("tx");
      if(tx!==null&&!hash.test(tx))return reply(400,{error:"invalid transaction"});
      return reply(200,await optimismDiagnostic(tx));
    }
    try {
      return await this.verify(request);
    } catch {
      audit(request, "payment_request_failed", { reason: "upstream_or_storage_unavailable" });
      return reply(503, { status: "indeterminate", reason: "upstream or storage unavailable" });
    }
  }

  async verify(request) {
    const signature = request.headers.get("PAYMENT-SIGNATURE");
    const path=new URL(request.url).pathname;
    const direct = path===directPath, guard=path===GUARD_PATH,pilot=pilotPaths.includes(path);
    const pilotDisabled=pilot&&!pilotEnabled(this.guardEnv,path);
    if(guard&&!guardEnabled(this.guardEnv))return reply(404,{error:"unknown route"});
    const resourceUrl=cdpPreviewResource(this.payment,request,this.guardEnv);
    const challenge = (error="Payment required") => pilot?pilotChallenge(this.payment,path,false,null,error):guard?guardChallenge(this.payment,request,error):direct?directChallenge(this.payment,false,resourceUrl,error):paymentChallenge(this.payment,resourceUrl,false,error);
    const suppliedKey = request.headers.get("Idempotency-Key");
    const validKey = /^[0-9a-f]{64}$/.test(suppliedKey ?? "");
    if (signature) {
      audit(request, "payment_signature_received");
      await emitVerifiedVrpPaymentStage(this.sql, request, this.guardEnv, { stageHint: "signature", network: this.payment.network, path });
    }
    if (suppliedKey !== null && !validKey) {
      audit(request, "payment_input_rejected", { reason: "invalid_idempotency_key" });
      return direct?reply(400,{error:"Optional Idempotency-Key must be 32 random bytes in lowercase hex",input_error:"invalid_idempotency_key",payment_authorized:false}):!signature ? challenge() : reply(400, { error: "Optional Idempotency-Key must be 32 random bytes in lowercase hex" });
    }
    if (!validKey && (!signature || signature.length > 8192)) return challenge();
    // Standard clients need no custom header. Signed-proof retries use a separate
    // digest domain; unsigned recovery still requires a private caller-supplied key.
    const key = validKey ? suppliedKey : "aegi-x402-signed-proof-v1:" + signature;
    let body;
    if(direct){
      const parsed=await readDirectInput(request);
      if(parsed.error)return directInputRejected(request,parsed.error,parsed.status);
      body=parsed.body;
    }else if(pilot){
      const parsed=await readPilotInput(request,path);
      if(parsed.error)return reply(parsed.status,{error:parsed.error,payment_authorized:false});
      body=parsed.body;
    }else{
      const reader = request.body?.getReader();
      if (!reader) return !signature ? challenge() : reply(400, { error: "JSON body required" });
      const decoder = new TextDecoder();
      let raw = "";
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 4096) {
          await reader.cancel();
          return reply(413, { error: "Body too large" });
        }
        raw += decoder.decode(value, { stream: true });
      }
      try { body = JSON.parse(raw + decoder.decode()); } catch { return !signature ? challenge() : reply(400, { error: "Invalid JSON" }); }
    }
    const directResult=direct?validateJson(body):null;
    if(guard&&!guardInput(body)){audit(request,"payment_input_rejected",{reason:"invalid_guard_input"});return !signature?challenge():reply(400,{error:"Invalid authenticated guard input"});}
    const transferErr = !direct && !guard && !pilot ? transferInputError(body) : null;
    if (transferErr) {
      if (!signature) { audit(request, "payment_input_rejected", { reason: "invalid_transfer_input", input_error: transferErr }); return challenge(); }
      return transferInputRejected(request, transferErr, 400);
    }
    const { transaction, recipient, amount } = body ?? {};
    const id = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))),
      (byte) => byte.toString(16).padStart(2, "0")).join("");
    const input = direct || guard || pilot ? null : [transaction.toLowerCase(), recipient.toLowerCase(), amount];
    // Preserve legacy rows and shared authorization uniqueness. Never persist raw JSON records.
    const previous = this.sql.exec("SELECT * FROM calls WHERE id = ?", id).toArray()[0];
    const iban=path===IBAN_PATH,invoice=path===INVOICE_PATH,privateInput=iban||invoice;
    let serialized = privateInput?null:direct || guard || pilot ? JSON.stringify([pilot?path+":v1":guard?"guard-check-v1":"validate-json-v1",await digestText(id+":"+JSON.stringify(body))]) : JSON.stringify(input);
    if(iban&&previous){
      if(!previous.input.startsWith('["/validate-iban:v1","hmac_sha256:'))return reply(409,{error:"Request key already used"});
      serialized=await this.ibanCommitment(id,body,true);
    }
    if(invoice&&previous){
      if(!previous.input.startsWith('["/validate-invoice:v1","hmac_sha256:'))return reply(409,{error:"Request key already used"});
      serialized=await this.invoiceCommitment(id,body,true);
    }
    if (previous) {
      if (previous.input !== serialized) { audit(request, "payment_conflict", { reason: "retry_input_mismatch" }); return reply(409, { error: "Request key already used" }); }
      const settlement = previous.settlement ?? await this.recover(previous);
      if (!settlement) { audit(request, "settlement_pending_review"); return reply(409, { status: "settlement_pending_review" }); }
      for (const [k, v] of this.pendingOrUndeliveredOps) {
        if (v.id === previous.id) this.pendingOrUndeliveredOps.delete(k);
      }
      audit(request, "paid_response_recovered", { network: this.payment.network, recovered: true });
      return reply(200, { ...JSON.parse(previous.verdict), verification_id: id, recovered: true },
        { "PAYMENT-RESPONSE": settlement, "X-AEGI-Recovered": "1" });
    }

    if(pilotDisabled)return reply(404,{error:"unknown route; no new settlements"});
    const { network, asset, payTo, facilitator, rpc: paymentRpc } = this.payment;
    const requirements = paymentRequirements(this.payment);
    if (!signature || signature.length > 8192) return challenge();
    let proof;
    try { proof = decodeBase64Json(signature); } catch { audit(request, "payment_verification_failed", { reason: "malformed_signature" }); return challenge("malformed_signature"); }
    const authorization = proof?.payload?.authorization;
    if (proof?.x402Version !== 2 || !authorization || !address.test(authorization.from ?? "")
      || !hash.test(authorization.nonce ?? "") || typeof authorization.to !== "string"
      || authorization.to.toLowerCase() !== payTo.toLowerCase() || authorization.value !== requirements.amount
      || proof.accepted?.network !== network || proof.accepted?.scheme !== "exact"
      || typeof proof.accepted?.asset !== "string" || proof.accepted.asset.toLowerCase() !== asset
      || (proof.accepted?.payTo !== undefined && (typeof proof.accepted.payTo !== "string" || proof.accepted.payTo.toLowerCase() !== payTo.toLowerCase()))
      || proof.accepted.amount !== requirements.amount) { audit(request, "payment_verification_failed", { reason: "payment_requirements_mismatch" }); return challenge("payment_requirements_mismatch"); }

    if(pilot&&(typeof proof.accepted?.payTo!=="string"||proof.accepted.payTo.toLowerCase()!==payTo.toLowerCase()||(proof.resource!=null&&proof.resource.url!==pilotOffer(path).url))){audit(request,"payment_verification_failed",{reason:"pilot_resource_mismatch"});return challenge("payment_resource_mismatch");}
    // Never return a 402 challenge for an authorization already reserved or
    // awaiting confirmation (even if retried under a different Idempotency-Key),
    // so automated clients are not prompted to sign a second payment.
    const existingAuthId=authorization.from.toLowerCase()+":"+authorization.nonce.toLowerCase();
    if(this.sql.exec("SELECT id FROM calls WHERE authorization = ?",existingAuthId).toArray().length){
      audit(request,"payment_conflict",{reason:"authorization_already_reserved"});
      return reply(409,{status:"authorization_already_reserved",retry_with_new_payment:false});
    }
    this.prunePendingOps();
    const opKey = await this.operationFingerprint(authorization.from.toLowerCase(), path, body, input);
    const pendingOp = opKey ? this.pendingOrUndeliveredOps.get(opKey) : null;
    if (pendingOp) {
      if (pendingOp.status === "undelivered_settled") {
        audit(request, "payment_conflict", { reason: "prior_payment_undelivered_for_operation" });
        return reply(409, {
          status: "prior_payment_undelivered_for_operation",
          retry_with_new_payment: false,
          recovery_hint: "Prior payment for this operation settled after client disconnect. Retry with the original PAYMENT-SIGNATURE or Idempotency-Key.",
        });
      }
      audit(request, "payment_conflict", { reason: "prior_settlement_pending_review" });
      return reply(409, {
        status: "prior_settlement_pending_review",
        retry_with_new_payment: false,
        recovery_hint: "A settlement for this operation is already in flight or pending review. Retry with the original PAYMENT-SIGNATURE or Idempotency-Key.",
      });
    }
    // Durable SQLite anti-double-debit guard for deterministic inputs (/verify-transfer):
    // survives DO eviction and >120s TTL without blocking legitimate recurring settled purchases.
    if (!direct && !guard && !pilot && serialized) {
      const durableUncertain = this.sql.exec(
        "SELECT id FROM calls WHERE input = ? AND settlement IS NULL AND authorization LIKE ? LIMIT 1",
        serialized, authorization.from.toLowerCase() + ":%",
      ).toArray();
      if (durableUncertain.length) {
        audit(request, "payment_conflict", { reason: "prior_settlement_pending_review" });
        return reply(409, {
          status: "prior_settlement_pending_review",
          retry_with_new_payment: false,
          recovery_hint: "A prior settlement for this operation is still pending confirmation. Retry with the original PAYMENT-SIGNATURE or Idempotency-Key.",
        });
      }
    }
    if(privateInput){
      // Forward only the standard EIP-3009 authorization, bounded signature and
      // server-owned resource / payment terms. Never forward arbitrary metadata.
      const sig=proof.payload.signature;
      if(typeof sig!=="string"||!/^0x(?:[a-fA-F0-9]{2}){65,2048}$/.test(sig)||
         ![authorization.validAfter,authorization.validBefore].every(v=>typeof v==="string"&&/^[0-9]{1,20}$/.test(v)))
        return challenge();
      proof={x402Version:2,resource:{url:pilotOffer(path).url,description:pilotOffer(path).description,mimeType:"application/json"},
        accepted:requirements,payload:{signature:sig,authorization:{from:authorization.from,to:authorization.to,value:authorization.value,
          validAfter:authorization.validAfter,validBefore:authorization.validBefore,nonce:authorization.nonce}}};
    }
    if(guard&&proof.resource!=null&&![guardResource(this.payment,request),GUARD_MCP_RESOURCE].includes(proof.resource.url)){audit(request,"payment_verification_failed",{reason:"guard_resource_mismatch"});return challenge();}
    // Guard pilot checks are evaluated before any settlement; invalid or stale
    // authenticated inputs are never billed. Recovery above does not re-evaluate.
    const guardResult=guard?await evaluateHostedGuard(body,this.guardEnv):null;
    if(guard&&(!guardResult||!["PASS","FAIL"].includes(guardResult.status))){audit(request,"guard_input_unavailable");return reply(422,{status:"INCOMPLETE",reason:"authenticated guard inputs unavailable",execution_authorized:false});}
    // Pre-facilitator EIP-3009 signature shape and time-window checks (runs after guard input
    // evaluation so expired/forged guard inputs always return 422, and before /verify to prevent
    // wasted facilitator calls and A3->A4 expiry failures).
    const rawSig = proof.payload?.signature;
    if (rawSig !== undefined) {
      if (typeof rawSig !== "string" || rawSig.length === 0 || rawSig.length > 4100
        || (rawSig.startsWith("0x") && !/^0x(?:[a-fA-F0-9]{2}){65,2048}$/.test(rawSig))) {
        audit(request, "payment_verification_failed", { reason: "invalid_exact_evm_payload_signature" });
        return challenge("invalid_exact_evm_payload_signature");
      }
    }
    const nowSecBig = BigInt(Math.floor(Date.now() / 1000));
    if (authorization.validAfter !== undefined) {
      if (typeof authorization.validAfter !== "string" || !/^[0-9]{1,20}$/.test(authorization.validAfter)
        || BigInt(authorization.validAfter) > nowSecBig + 60n) {
        audit(request, "payment_verification_failed", { reason: "invalid_exact_evm_payload_authorization_valid_after" });
        return challenge("invalid_exact_evm_payload_authorization_valid_after");
      }
    }
    if (authorization.validBefore !== undefined) {
      if (typeof authorization.validBefore !== "string" || !/^[0-9]{1,20}$/.test(authorization.validBefore)
        || BigInt(authorization.validBefore) <= nowSecBig
        || (authorization.validAfter !== undefined && BigInt(authorization.validBefore) <= BigInt(authorization.validAfter))) {
        audit(request, "payment_verification_failed", { reason: "invalid_exact_evm_payload_authorization_valid_before" });
        return challenge("invalid_exact_evm_payload_authorization_valid_before");
      }
    }
    const payment = { x402Version: 2, paymentPayload: proof, paymentRequirements: requirements };
    // Optional operator cap counts all CDP mainnet reservations, including uncertain
    // settlements. No automatic reset and no retry of irreversible settlement.
    const capValue=this.guardEnv.AEGI_CDP_MAINNET_ATTEMPT_CAP;
    const cdpCap=typeof capValue==="string"&&/^[1-9][0-9]{0,2}$/.test(capValue)?Number(capValue):0;
    const capApplies=network==="eip155:8453"&&capValue!==undefined;
    const cdpCapReached=()=>capApplies&&(cdpCap===0||Number(this.sql.exec("SELECT COUNT(*) AS n FROM calls WHERE facilitator_provider = 'cdp'").toArray()[0].n)>=cdpCap);
    let provider="existing", transport;
    // Default remains PayAI in production. No client header can enable CDP:
    // the outer wrapper overwrites ingress, and both flags are operator-only.
    if(this.guardEnv.AEGI_ENABLE_CDP_MAINNET==="1"||this.guardEnv.AEGI_ENABLE_CDP_TESTNET==="1"){
      const {journalProvider,canonicalCdpResource,createCdpJournalTransport}=await import("./payments-lab/cdp-journal-adapter.mjs");
      const ingress=request.headers.get("x-aegi-ingress");
      provider=journalProvider(this.guardEnv,{network,path,ingress,requestUrl:request.url});
      // Switch only BEFORE verify, never after any settlement has been attempted.
      if(provider==="cdp"&&cdpCapReached())provider="existing";
      if(provider==="cdp"){
        if(typeof proof.accepted?.payTo!=="string"||proof.accepted.payTo.toLowerCase()!==payTo.toLowerCase()){
          audit(request,"payment_verification_failed",{reason:"payment_requirements_mismatch",facilitator_provider:provider});
          return challenge("payment_requirements_mismatch");
        }
        const terms=await challenge().json();
        let canonicalResource;
        try{
          canonicalResource=canonicalCdpResource({network,path,ingress,requestUrl:request.url,proofResource:proof.resource,challengeResource:terms.resource});
        }catch{
          audit(request,"payment_verification_failed",{reason:"payment_resource_mismatch",facilitator_provider:provider});
          return challenge("payment_resource_mismatch");
        }
        transport=createCdpJournalTransport(this.guardEnv,{network,path,requirements,canonicalResource,bazaar:network==="eip155:8453"&&ingress==="http"?terms.extensions?.bazaar:undefined});
      }
    }
    audit(request, "facilitator_verify_started",{facilitator_provider:provider});
    let verified;
    try { verified = transport?await transport.verify(proof):await verifyPayment(facilitator + "/verify", payment); }
    catch (error) {
      const httpStatus=Number.isInteger(error?.httpStatus)?error.httpStatus:undefined;
      const reason=httpStatus===429?"facilitator_rate_limited":"facilitator_unavailable";
      audit(request, "payment_verification_failed", { reason, facilitator_provider:provider, ...(httpStatus?{facilitator_http_status:httpStatus}:{}) });
      return reply(503,{status:"indeterminate",reason:httpStatus===429?"facilitator_rate_limited":"facilitator_verify_unavailable",settlement_started:false});
    }
    if (!verified || verified.isValid !== true) {
      const facilitatorReason=safeFacilitatorReason(verified?.invalidReason);
      const httpStatus=Number.isInteger(verified?.http_status)?verified.http_status:undefined;
      audit(request, "payment_verification_failed", { reason: "facilitator_rejected", facilitator_reason: facilitatorReason, facilitator_provider:provider, ...(httpStatus?{facilitator_http_status:httpStatus}:{}) });
      return challenge(facilitatorReason==="unknown_or_unclassified"?"Payment not accepted":facilitatorReason);
    }
    audit(request, "payment_verified", { network });
    if (request.signal?.aborted) {
      audit(request, "payment_aborted_before_settlement", { reason: "client_disconnected" });
      return reply(499, { status: "aborted", reason: "client_disconnected", settlement_started: false });
    }

    const blockOpts = { lastObservedBlock: this.lastObservedBlock, lastObservedAtMs: this.lastObservedBlockAtMs };
    let result, evidenceMeta = {}, blockCheck;
    if (!pilot && !guard && !direct) {
      // Independent read-only checks on Optimism (evidence) and Base (first_block) run in parallel after A3.
      const [opSettled, baseSettled] = await Promise.allSettled([
        verdict(input),
        readPaymentChainBlock(network, paymentRpc, blockOpts),
      ]);
      if (opSettled.status === "rejected") {
        const reason = evidenceReason(opSettled.reason);
        audit(request, "transfer_evidence_unavailable", { reason, ...(opSettled.reason?.rpcMeta ?? {}) });
        return reply(503, { status: "indeterminate", reason, settlement_started: false });
      }
      const evaluated = opSettled.value;
      evidenceMeta = evaluated.meta ?? {};
      if (!evaluated.verdict) {
        const reason = evaluated.unavailableReason ?? "transfer evidence unavailable";
        audit(request, "transfer_evidence_unavailable", { reason, ...evidenceMeta });
        return reply(503, { status: "indeterminate", reason, settlement_started: false });
      }
      result = evaluated.verdict;
      blockCheck = baseSettled.status === "fulfilled" ? baseSettled.value : { ok: false, reason: "payment_rpc_transport", meta: { rpc_role: "none", rpc_failover_attempted: false, rpc_failover_outcome: "failed", rpc_final_failure_reason: "payment_rpc_transport", rpc_elapsed_ms: 0 } };
    } else if (pilot) {
      const [pilotSettled, baseSettled] = await Promise.allSettled([
        evaluatePilot(path, body),
        readPaymentChainBlock(network, paymentRpc, blockOpts),
      ]);
      if (pilotSettled.status === "rejected") {
        const reason = evidenceReason(pilotSettled.reason);
        audit(request, "transfer_evidence_unavailable", { reason });
        return reply(503, { status: "indeterminate", reason, settlement_started: false });
      }
      result = pilotSettled.value;
      if (!result) {
        audit(request, "transfer_evidence_unavailable", { reason: "not_found_or_not_finalized" });
        return reply(503, { status: "indeterminate", reason: "transfer evidence unavailable", settlement_started: false });
      }
      blockCheck = baseSettled.status === "fulfilled" ? baseSettled.value : { ok: false, reason: "payment_rpc_transport", meta: { rpc_role: "none", rpc_failover_attempted: false, rpc_failover_outcome: "failed", rpc_final_failure_reason: "payment_rpc_transport", rpc_elapsed_ms: 0 } };
    } else {
      result = guard ? guardResult : directResult;
      if (!result) {
        audit(request, "transfer_evidence_unavailable", { reason: "not_found_or_not_finalized" });
        return reply(503, { status: "indeterminate", reason: "transfer evidence unavailable", settlement_started: false });
      }
      blockCheck = await readPaymentChainBlock(network, paymentRpc, blockOpts);
    }
    audit(request, "verification_result_ready", { verdict: result.status, ...evidenceMeta });

    const paymentId = [authorization.from.toLowerCase(), authorization.nonce.toLowerCase()].join(":");
    if (!blockCheck.ok) {
      audit(request, "payment_request_failed", { reason: "payment_chain_block_unavailable", ...blockCheck.meta });
      return reply(503, { status: "indeterminate", reason: "payment_chain_block_unavailable", settlement_started: false });
    }
    const firstBlock = blockCheck.blockHex;
    if (this.lastObservedBlock === null || blockCheck.blockNum > this.lastObservedBlock) {
      this.lastObservedBlock = blockCheck.blockNum;
    }
    this.lastObservedBlockAtMs = Date.now();
    if(guard){
      const checkedAtMs=Date.now();
      const fresh=await evaluateHostedGuard(body,this.guardEnv,checkedAtMs);
      if(!["PASS","FAIL"].includes(fresh.status))return reply(422,{status:"INCOMPLETE",reason:"authenticated guard inputs unavailable",execution_authorized:false});
      result={...fresh,evaluated_at_ms:checkedAtMs};
    }
    if(iban)serialized=await this.ibanCommitment(id,body,false);
    if(invoice)serialized=await this.invoiceCommitment(id,body,false);
    // Final pre-reservation guards: never reserve or trigger irreversible settlement if buyer already left
    // or if the EIP-3009 authorization expired during pre-settlement RPC reads (prevents A3->A4 rupture).
    if (request.signal?.aborted) {
      audit(request, "payment_aborted_before_settlement", { reason: "client_disconnected" });
      return reply(499, { status: "aborted", reason: "client_disconnected", settlement_started: false });
    }
    if (authorization.validBefore !== undefined && BigInt(authorization.validBefore) <= BigInt(Math.floor(Date.now() / 1000))) {
      audit(request, "payment_aborted_before_settlement", { reason: "authorization_expired_before_settlement" });
      return challenge("invalid_exact_evm_payload_authorization_valid_before");
    }
    // No await between this cap check and the synchronous unique reservation.
    // Concurrent requests cannot exceed the operator's cap.
    if(provider==="cdp"&&cdpCapReached())return reply(503,{status:"indeterminate",reason:"cdp_pilot_cap_reached",settlement_started:false});
    const reserved = this.sql.exec(
      "INSERT OR IGNORE INTO calls (id, input, verdict, authorization, pay_to, first_block, facilitator_provider) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
      id, serialized, JSON.stringify(result), paymentId, payTo.toLowerCase(), firstBlock, provider,
    ).toArray();
    if (!reserved.length) { audit(request, "payment_conflict", { reason: "authorization_or_key_already_reserved" }); return reply(409, { status: "request_already_in_progress" }); }

    const activeOpKey = opKey ?? await this.operationFingerprint(authorization.from.toLowerCase(), path, body, input);
    if (activeOpKey) this.pendingOrUndeliveredOps.set(activeOpKey, { status: "in_flight", id, createdAtMs: Date.now() });

    // Commit the reservation before requesting an irreversible settlement.
    await this.ctx.storage.sync();
    audit(request, "settlement_started",{facilitator_provider:provider,...blockCheck.meta});
    let settled;
    try { settled = transport?await transport.settle(proof):await post(facilitator + "/settle", payment); }
    catch (error) { audit(request, "settlement_failed", { reason: "facilitator_response_unavailable", uncertain: true }); throw error; }
    if (settled.success !== true || settled.network !== network || !hash.test(settled.transaction ?? "")) {
      audit(request, "settlement_failed", { reason: "settlement_unconfirmed", uncertain: true });
      return reply(409, { status: "settlement_pending_review" });
    }
    audit(request, "settlement_reported_success", { network, amount_base_units: requirements.amount, transaction: settled.transaction, facilitator_provider:provider });
    const header = encode(privateInput?{success:true,network,payer:authorization.from.toLowerCase(),transaction:settled.transaction}:settled);
    this.sql.exec("UPDATE calls SET settlement = ? WHERE id = ?", header, id);
    await this.ctx.storage.sync();
    audit(request, "settlement_recorded", { network, amount_base_units: requirements.amount, transaction: settled.transaction });
    if (activeOpKey) {
      if (request.signal?.aborted) {
        audit(request, "paid_response_client_disconnected", { network, undelivered: true });
        this.pendingOrUndeliveredOps.set(activeOpKey, { status: "undelivered_settled", id, createdAtMs: Date.now() });
      } else {
        this.pendingOrUndeliveredOps.delete(activeOpKey);
      }
    }
    // This branch is reached only for a newly recorded settlement; replay returns above.
    await emitVerifiedVrpPaymentStage(this.sql, request, this.guardEnv, { stageHint: "settled", callId: id, network, path, amountBaseUnits: requirements.amount });
    // Best-effort notification, no payment retry, no dependency of the response on Telegram.
    try {
      if(typeof this.ctx.waitUntil==="function"){
        this.ctx.waitUntil(sendSaleBell(this.guardEnv,{network,amount:requirements.amount,path,source:qualifyBuyer(request).source}).catch(()=>{}));
      }
    } catch {/* Notification failure must not change paid response. */}
    return reply(200, { ...result, verification_id: id }, { "PAYMENT-RESPONSE": header });
  }
}


