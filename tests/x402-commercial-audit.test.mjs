import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { Buffer } from "node:buffer";
import { generateKeyPairSync } from "node:crypto";
import { paidToolCall } from "../payments-lab/mcp-x402-adapter.mjs";
import { createCdpJournalTransport } from "../payments-lab/cdp-journal-adapter.mjs";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") {
      return {
        url: "data:text/javascript,export class DurableObject{constructor(ctx,env){this.ctx=ctx;this.env=env;}}",
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { verifyTransfer, AegiPaymentJournal, safeFacilitatorReason } = await import("../x402-worker.mjs");

const origin = "https://aegi-integrations.malglaivecyril.workers.dev";
const network = "eip155:8453";
const asset = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const payTo = "0x" + "1".repeat(40);
const hash = (c) => "0x" + c.repeat(64);
const batch = { records: [{ id: "audit-1" }], requiredFields: ["id"] };

const cdpPair = generateKeyPairSync("ed25519");
const privateJwk = cdpPair.privateKey.export({ format: "jwk" });
const publicJwk = cdpPair.publicKey.export({ format: "jwk" });
const cdpSecret = Buffer.concat([
  Buffer.from(privateJwk.d, "base64url"),
  Buffer.from(publicJwk.x, "base64url"),
]).toString("base64");

function makeSql(db) {
  return {
    exec(sql, ...params) {
      const stmt = db.prepare(sql);
      if (/^\s*(SELECT|PRAGMA)/i.test(sql) || /\bRETURNING\b/i.test(sql)) {
        const rows = stmt.all(...params);
        return { toArray: () => rows, one: () => { if (rows.length !== 1) throw Error("expected one"); return rows[0]; } };
      }
      stmt.run(...params);
      return { toArray: () => [] };
    },
  };
}

function makeJournal(config) {
  const db = new DatabaseSync(":memory:");
  let instance;
  const env = {
    ...config,
    AEGI_PAYMENT_JOURNAL: {
      getByName() {
        return {
          fetch(req) {
            if (!instance) instance = new AegiPaymentJournal({ storage: { sql: makeSql(db), sync: async () => {} } }, env);
            return instance.fetch(req);
          },
        };
      },
    },
  };
  return { db, env };
}

function makeProof({ path = "/validate-json", nonce = "2", to = payTo, acceptedPayTo = payTo, resourceUrl = origin + path } = {}) {
  return {
    x402Version: 2,
    ...(resourceUrl === undefined ? {} : { resource: { url: resourceUrl } }),
    accepted: { scheme: "exact", network, asset, amount: "10000", ...(acceptedPayTo === undefined ? {} : { payTo: acceptedPayTo }) },
    payload: {
      signature: "0x" + "aa".repeat(65),
      authorization: {
        from: "0x" + "3".repeat(40),
        to,
        value: "10000",
        validAfter: "0",
        validBefore: String(Math.floor(Date.now() / 1000) + 300),
        nonce: hash(nonce),
      },
    },
  };
}

const b64 = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
const postReq = (path, body, headers = {}) => new Request(origin + path, {
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

test("verify-transfer rejects unknown top-level fields (e.g. network) before payment terms", async () => {
  const j = makeJournal({ AEGI_ENABLE_MAINNET_SETTLEMENT: "1", AEGI_PROD_RECIPIENT: payTo });
  try {
    const body = { transaction: hash("1"), recipient: "0x" + "2".repeat(40), amount: "1000000", network: "eip155:8453" };
    const unsigned = await verifyTransfer(postReq("/verify-transfer", body), j.env);
    assert.equal(unsigned.status, 400);
    assert.equal(unsigned.headers.get("payment-required"), null);
    assert.equal((await unsigned.json()).input_error, "unsupported_top_level_field");

    const signed = await verifyTransfer(postReq("/verify-transfer", body, { "PAYMENT-SIGNATURE": b64(makeProof({ path: "/verify-transfer" })) }), j.env);
    assert.equal(signed.status, 400);
    const data = await signed.json();
    assert.equal(data.input_error, "unsupported_top_level_field");
    assert.equal(data.payment_authorized, false);
    assert.equal(j.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
  } finally {
    j.db.close();
  }
});

test("safeFacilitatorReason allows official x402 V2 error codes and blocks free text", () => {
  for (const code of [
    "invalid_exact_evm_payload_authorization_valid_before",
    "invalid_exact_evm_payload_authorization_value_mismatch",
    "invalid_exact_evm_payload_signature",
    "invalid_exact_evm_transaction_simulation_failed",
    "invalid_network",
    "invalid_payment_requirements",
  ]) {
    assert.equal(safeFacilitatorReason(code), code);
  }
  assert.equal(safeFacilitatorReason("invalid_signature: leaked 0xabc"), "unknown_or_unclassified");
});

test("PayAI HTTP 400/402/422 explicit rejection returns actionable 402 without reservation or 503", async () => {
  for (const status of [400, 402, 422]) {
    const j = makeJournal({ AEGI_ENABLE_MAINNET_SETTLEMENT: "1", AEGI_PROD_RECIPIENT: payTo });
    const old = globalThis.fetch;
    let settled = 0;
    try {
      globalThis.fetch = async (url) => {
        if (url.endsWith("/settle")) { settled++; throw Error("must not settle"); }
        return Response.json({ isValid: false, invalidReason: "invalid_exact_evm_payload_authorization_valid_before" }, { status });
      };
      const r = await verifyTransfer(postReq("/validate-json", batch, { "PAYMENT-SIGNATURE": b64(makeProof()) }), j.env);
      assert.equal(r.status, 402);
      const body = await r.json();
      assert.equal(body.error, "invalid_exact_evm_payload_authorization_valid_before");
      assert.equal(settled, 0);
      assert.equal(j.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
    } finally {
      globalThis.fetch = old;
      j.db.close();
    }
  }
});

test("PayAI HTTP 429 remains fail-closed 503 with facilitator_rate_limited reason", async () => {
  const j = makeJournal({ AEGI_ENABLE_MAINNET_SETTLEMENT: "1", AEGI_PROD_RECIPIENT: payTo });
  const old = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response("rate limited", { status: 429 });
    const r = await verifyTransfer(postReq("/validate-json", batch, { "PAYMENT-SIGNATURE": b64(makeProof()) }), j.env);
    assert.equal(r.status, 503);
    const body = await r.json();
    assert.equal(body.reason, "facilitator_rate_limited");
    assert.equal(body.settlement_started, false);
    assert.equal(j.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
  } finally {
    globalThis.fetch = old;
    j.db.close();
  }
});

test("CDP HTTP 400 explicit isValid:false returns 402; HTTP 429 returns 503 facilitator_rate_limited", async () => {
  const env = {
    AEGI_ENABLE_MAINNET_SETTLEMENT: "1",
    AEGI_ENABLE_CDP_MAINNET: "1",
    AEGI_CDP_ROUTES: "/validate-json,/verify-transfer",
    AEGI_CDP_MAINNET_ATTEMPT_CAP: "100",
    AEGI_PROD_RECIPIENT: payTo,
    CDP_API_KEY_ID: "audit-key",
    CDP_API_KEY_SECRET: cdpSecret,
  };
  const j = makeJournal(env);
  const old = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({ isValid: false, invalidReason: "invalid_exact_evm_payload_signature" }, { status: 400 });
    const rej = await verifyTransfer(postReq("/validate-json", batch, { "PAYMENT-SIGNATURE": b64(makeProof()) }), j.env);
    assert.equal(rej.status, 402);
    assert.equal((await rej.json()).error, "invalid_exact_evm_payload_signature");

    globalThis.fetch = async () => new Response("too many requests", { status: 429 });
    const rl = await verifyTransfer(postReq("/validate-json", batch, { "PAYMENT-SIGNATURE": b64(makeProof()) }), j.env);
    assert.equal(rl.status, 503);
    assert.equal((await rl.json()).reason, "facilitator_rate_limited");
    assert.equal(j.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
  } finally {
    globalThis.fetch = old;
    j.db.close();
  }
});

test("CDP mismatched accepted.payTo and resource.url return 402 instead of 503", async () => {
  const env = {
    AEGI_ENABLE_MAINNET_SETTLEMENT: "1",
    AEGI_ENABLE_CDP_MAINNET: "1",
    AEGI_CDP_ROUTES: "/validate-json,/verify-transfer",
    AEGI_CDP_MAINNET_ATTEMPT_CAP: "100",
    AEGI_PROD_RECIPIENT: payTo,
    CDP_API_KEY_ID: "audit-key",
    CDP_API_KEY_SECRET: cdpSecret,
  };
  const j = makeJournal(env);
  const old = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw Error("facilitator must not be called"); };
    const badPayTo = await verifyTransfer(postReq("/validate-json", batch, { "PAYMENT-SIGNATURE": b64(makeProof({ acceptedPayTo: "0x" + "9".repeat(40) })) }), j.env);
    assert.equal(badPayTo.status, 402);
    assert.equal((await badPayTo.json()).error, "payment_requirements_mismatch");

    const badRes = await verifyTransfer(postReq("/validate-json", batch, { "PAYMENT-SIGNATURE": b64(makeProof({ resourceUrl: origin + "/validate-json/" })) }), j.env);
    assert.equal(badRes.status, 402);
    assert.equal((await badRes.json()).error, "payment_resource_mismatch");
  } finally {
    globalThis.fetch = old;
    j.db.close();
  }
});

test("Pilot routes support bodyless HEAD discovery and advertise HEAD in OPTIONS", async () => {
  const env = {
    AEGI_ENABLE_MAINNET_SETTLEMENT: "1",
    AEGI_PROD_RECIPIENT: payTo,
    AEGI_ENABLE_TRANSPORT_GUARD_PILOT: "1",
    AEGI_ENABLE_SETTLEMENT_EVIDENCE_PILOT: "1",
    AEGI_ENABLE_IBAN_INTEGRITY_PILOT: "1",
    AEGI_ENABLE_INVOICE_INTEGRITY_PILOT: "1",
  };
  for (const path of ["/transport-guard", "/settlement-evidence", "/validate-iban", "/validate-invoice"]) {
    const head = await verifyTransfer(new Request(origin + path, { method: "HEAD" }), env);
    assert.equal(head.status, 402, path);
    assert.equal(head.headers.get("AEGI-Discovery-Only"), "true", path);
    assert.equal(await head.text(), "", path);

    const opt = await verifyTransfer(new Request(origin + path, { method: "OPTIONS" }), env);
    assert.equal(opt.status, 204, path);
    assert.ok(opt.headers.get("Access-Control-Allow-Methods").includes("HEAD"), path);
  }
});

test("Legacy X-PAYMENT header returns clear x402 V2 error message", async () => {
  const j = makeJournal({ AEGI_ENABLE_MAINNET_SETTLEMENT: "1", AEGI_PROD_RECIPIENT: payTo });
  try {
    const r = await verifyTransfer(postReq("/validate-json", batch, { "X-PAYMENT": "legacy-v1" }), j.env);
    assert.equal(r.status, 402);
    assert.equal((await r.json()).error, "Use x402 V2 PAYMENT-SIGNATURE");
  } finally {
    j.db.close();
  }
});

test("MCP adapter preserves sanitized rejection reason on signed 402", async () => {
  const proof = makeProof({ resourceUrl: "mcp://tool/validate_json_paid" });
  const env = { AEGI_ENABLE_MAINNET_SETTLEMENT: "1", AEGI_PROD_RECIPIENT: payTo };
  const fakeVerify = async () => Response.json({
    x402Version: 2,
    error: "invalid_exact_evm_payload_authorization_valid_before",
    resource: { url: origin + "/validate-json", description: "desc", mimeType: "application/json" },
    accepts: [{ scheme: "exact", network, asset, amount: "10000", payTo, maxTimeoutSeconds: 60, extra: { name: "USD Coin", version: "2" } }],
  }, { status: 402 });
  const res = await paidToolCall({
    req: new Request(origin + "/mcp", { method: "POST" }),
    env,
    name: "validate_json_paid",
    args: batch,
    meta: { "x402/payment": proof },
    verifyTransfer: fakeVerify,
    validateJson: () => ({ status: "PASS" }),
  });
  assert.equal(res.isError, true);
  assert.equal(res.structuredContent.error, "invalid_exact_evm_payload_authorization_valid_before");
});

test("recover() fails over to secondary Base RPC and checks canonical block hash", async () => {
  const j = makeJournal({ AEGI_ENABLE_MAINNET_SETTLEMENT: "1", AEGI_PROD_RECIPIENT: payTo });
  const old = globalThis.fetch;
  const tx = hash("7"), blockHash = hash("8");
  const auth = "0x" + "3".repeat(40) + ":" + hash("2");
  const ctx = { storage: { sql: makeSql(j.db), sync: async () => {} } };
  const instance = new AegiPaymentJournal(ctx, j.env);
  instance.ctx = ctx;
  j.db.prepare("INSERT INTO calls (id, input, verdict, authorization, pay_to, first_block, settlement, facilitator_provider) VALUES (?, ?, ?, ?, ?, ?, NULL, 'existing')")
    .run("id-1", "[]", JSON.stringify({ status: "PASS" }), auth, payTo.toLowerCase(), "0x10");
  const row = j.db.prepare("SELECT * FROM calls WHERE id = 'id-1'").get();
  try {
    let primaryCalls = 0, backupCalls = 0;
    globalThis.fetch = async (url, o) => {
      if (url === "https://base-rpc.publicnode.com") { primaryCalls++; return new Response("rate limit", { status: 429 }); }
      assert.equal(url, "https://mainnet.base.org");
      backupCalls++;
      const req = JSON.parse(o.body);
      if (req.method === "eth_getBlockByNumber" && req.params[0] === "finalized") return Response.json({ result: { number: "0x20" } });
      if (req.method === "eth_getLogs") return Response.json({ result: [{ removed: false, transactionHash: tx, blockHash }] });
      if (req.method === "eth_getTransactionReceipt") return Response.json({
        result: {
          status: "0x1",
          blockNumber: "0x15",
          blockHash,
          transactionHash: tx,
          logs: [{
            removed: false,
            address: asset,
            topics: [
              "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
              "0x" + "0".repeat(24) + "3".repeat(40),
              "0x" + "0".repeat(24) + "1".repeat(40),
            ],
            data: "0x2710",
          }],
        },
      });
      if (req.method === "eth_getBlockByNumber" && req.params[0] === "0x15") return Response.json({ result: { hash: blockHash } });
      throw Error("unexpected rpc " + req.method);
    };
    const recovered = await instance.recover(row);
    assert.ok(recovered);
    assert.equal(primaryCalls, 1);
    assert.ok(backupCalls >= 4);
    const decoded = JSON.parse(Buffer.from(recovered, "base64").toString("utf8"));
    assert.equal(decoded.success, true);
    assert.equal(decoded.transaction, tx);
  } finally {
    globalThis.fetch = old;
    j.db.close();
  }
});

test("already-reserved authorization retried with a different Idempotency-Key returns 409, never 402", async () => {
  const j = makeJournal({ AEGI_ENABLE_MAINNET_SETTLEMENT: "1", AEGI_PROD_RECIPIENT: payTo });
  const old = globalThis.fetch;
  try {
    const ctx = { storage: { sql: makeSql(j.db), sync: async () => {} } };
    const inst = new AegiPaymentJournal(ctx, j.env);
    inst.ctx = ctx;
    const p = makeProof({ nonce: "6" });
    const auth = p.payload.authorization.from.toLowerCase() + ":" + p.payload.authorization.nonce.toLowerCase();
    j.db.prepare("INSERT INTO calls (id, input, verdict, authorization, pay_to, first_block, settlement, facilitator_provider) VALUES (?, ?, ?, ?, ?, ?, NULL, 'existing')")
      .run("prior-id", "[]", JSON.stringify({ status: "PASS" }), auth, payTo.toLowerCase(), "0x10");
    globalThis.fetch = async () => { throw Error("facilitator must not be called for reserved authorization"); };
    const envWithInst = { ...j.env, AEGI_PAYMENT_JOURNAL: { getByName: () => ({ fetch: (req) => inst.fetch(req) }) } };
    const retry = await verifyTransfer(postReq("/validate-json", batch, {
      "PAYMENT-SIGNATURE": b64(p),
      "Idempotency-Key": "f".repeat(64),
    }), envWithInst);
    assert.equal(retry.status, 409);
    const data = await retry.json();
    assert.equal(data.status, "authorization_already_reserved");
    assert.equal(data.retry_with_new_payment, false);
  } finally {
    globalThis.fetch = old;
    j.db.close();
  }
});
