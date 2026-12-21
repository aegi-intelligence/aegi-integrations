import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { Buffer } from "node:buffer";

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

const { verifyTransfer, AegiPaymentJournal, readPaymentChainBlock } = await import("../x402-worker.mjs");

const origin = "https://aegi-integrations.malglaivecyril.workers.dev";
const network = "eip155:8453";
const asset = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const payTo = "0x" + "1".repeat(40);
const payer = "0x" + "3".repeat(40);
const recipient = "0x" + "7".repeat(40);
const opUsdc = "0x0b2c639c533813f4aa9d7837caf62653d097ff85";
const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const hash = (c) => "0x" + c.repeat(64);
const batch = { records: [{ id: "rpc-test-1" }], requiredFields: ["id"] };
const txHash = hash("5");
const opBlockHash = hash("6");
const opTransferBody = { transaction: txHash, recipient, amount: "1000000" };
const fakeSecretSig = "0x" + "de".repeat(65);

const freshTsHex = (offsetSec = 0) => "0x" + Math.floor(Date.now() / 1000 + offsetSec).toString(16);

function makeSql(db) {
  return {
    exec(sql, ...params) {
      const stmt = db.prepare(sql);
      if (/^\s*(SELECT|PRAGMA)/i.test(sql) || /\bRETURNING\b/i.test(sql)) {
        const rows = stmt.all(...params);
        return {
          toArray: () => rows,
          one: () => {
            if (rows.length !== 1) throw Error("expected one");
            return rows[0];
          },
        };
      }
      stmt.run(...params);
      return { toArray: () => [] };
    },
  };
}

function makeHarness(extraEnv = {}) {
  const db = new DatabaseSync(":memory:");
  const logs = [];
  const origLog = console.log;
  const origFetch = globalThis.fetch;
  console.log = (...args) => {
    const line = args.join(" ");
    try { logs.push(JSON.parse(line)); } catch { logs.push({ raw: line }); }
  };
  let instance;
  const env = {
    AEGI_ENABLE_MAINNET_SETTLEMENT: "1",
    AEGI_PROD_RECIPIENT: payTo,
    ...extraEnv,
    AEGI_PAYMENT_JOURNAL: {
      getByName() {
        return {
          fetch(req) {
            if (!instance) {
              const ctx = { storage: { sql: makeSql(db), sync: async () => {} }, waitUntil: () => {} };
              instance = new AegiPaymentJournal(ctx, env);
            }
            return instance.fetch(req);
          },
        };
      },
    },
  };
  return {
    db,
    env,
    logs,
    close() {
      globalThis.fetch = origFetch;
      console.log = origLog;
      db.close();
    },
  };
}

function makeProof({ path = "/validate-json", nonce = "2" } = {}) {
  return {
    x402Version: 2,
    resource: { url: origin + path },
    accepted: { scheme: "exact", network, asset, amount: "10000", payTo },
    payload: {
      signature: fakeSecretSig,
      authorization: {
        from: payer,
        to: payTo,
        value: "10000",
        validAfter: "0",
        validBefore: String(Math.floor(Date.now() / 1000) + 300),
        nonce: hash(nonce),
      },
    },
  };
}

const b64 = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
const postReq = (path, body, proof, extraHeaders = {}) => new Request(origin + path, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    ...(proof ? { "PAYMENT-SIGNATURE": b64(proof) } : {}),
    ...extraHeaders,
  },
  body: JSON.stringify(body),
});

function healthyBaseRpc(data, { chainId = "0x2105", block = "0x457e49b", latestNumber = block, tsOffsetSec = 0 } = {}) {
  if (data.method === "eth_chainId") return Response.json({ jsonrpc: "2.0", id: 1, result: chainId });
  if (data.method === "eth_blockNumber") return Response.json({ jsonrpc: "2.0", id: 1, result: block });
  if (data.method === "eth_getBlockByNumber" && data.params?.[0] === "latest") {
    return Response.json({ jsonrpc: "2.0", id: 1, result: { number: latestNumber, timestamp: freshTsHex(tsOffsetSec) } });
  }
  return null;
}

function healthyOptimismRpc(data, { receiptBlock = "0x10", finalizedBlock = "0x20", receipt = undefined, blockHash = opBlockHash } = {}) {
  if (data.method === "eth_chainId") return Response.json({ jsonrpc: "2.0", id: 1, result: "0xa" });
  if (data.method === "eth_getTransactionReceipt") {
    const r = receipt !== undefined ? receipt : {
      transactionHash: txHash,
      blockHash,
      blockNumber: receiptBlock,
      status: "0x1",
      logs: [{
        removed: false,
        address: opUsdc,
        blockHash,
        transactionHash: txHash,
        topics: [transferTopic, hash("9"), "0x" + "0".repeat(24) + recipient.slice(2)],
        data: "0xf4240",
        logIndex: "0x0",
      }],
    };
    return Response.json({ jsonrpc: "2.0", id: 1, result: r });
  }
  if (data.method === "eth_getBlockByNumber") {
    if (data.params?.[0] === "finalized") return Response.json({ jsonrpc: "2.0", id: 1, result: { number: finalizedBlock, hash: hash("a") } });
    return Response.json({ jsonrpc: "2.0", id: 1, result: { number: receiptBlock, hash: blockHash } });
  }
  return null;
}

function assertNoSecretsInLogs(logs) {
  const joined = JSON.stringify(logs);
  assert.ok(!joined.includes(fakeSecretSig), "signature leaked into logs");
  assert.ok(!joined.includes("PAYMENT-SIGNATURE"), "signature header leaked into logs");
}

// Scenario 1: Primary RPC available -> secondary MUST NOT be called.
test("1. Primary Base RPC available: settles once, never calls secondary, logs primary_ok", async () => {
  const h = makeHarness();
  let primaryCalls = 0, secondaryCalls = 0, settleCalls = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settleCalls++; return Response.json({ success: true, network, transaction: hash("9") }); }
      const data = JSON.parse(o.body);
      if (url === "https://base-rpc.publicnode.com") { primaryCalls++; return healthyBaseRpc(data); }
      if (url === "https://mainnet.base.org") { secondaryCalls++; throw Error("secondary must not be called"); }
      throw Error("unexpected url " + url);
    };
    const res = await verifyTransfer(postReq("/validate-json", batch, makeProof()), h.env);
    assert.equal(res.status, 200);
    assert.ok(res.headers.get("PAYMENT-RESPONSE"));
    assert.equal(primaryCalls, 3);
    assert.equal(secondaryCalls, 0);
    assert.equal(settleCalls, 1);
    const started = h.logs.find(l => l.stage === "settlement_started");
    assert.equal(started.rpc_role, "primary");
    assert.equal(started.rpc_provider, "base-rpc.publicnode.com");
    assert.equal(started.rpc_failover_attempted, false);
    assert.equal(started.rpc_failover_outcome, "primary_ok");
    assert.equal(typeof started.rpc_elapsed_ms, "number");
    assertNoSecretsInLogs(h.logs);
  } finally { h.close(); }
});

// Scenario 2: Primary RPC unavailable (503/429), secondary available -> fails over, settles once.
test("2. Primary Base RPC unavailable (503 & 429), secondary available: fails over and settles once", async () => {
  for (const [status, expectedReason] of [[503, "payment_rpc_http"], [429, "payment_rpc_rate_limited"]]) {
    const h = makeHarness();
    let primaryCalls = 0, secondaryCalls = 0, settleCalls = 0;
    try {
      globalThis.fetch = async (url, o) => {
        if (url.endsWith("/verify")) return Response.json({ isValid: true });
        if (url.endsWith("/settle")) { settleCalls++; return Response.json({ success: true, network, transaction: hash("9") }); }
        const data = JSON.parse(o.body);
        if (url === "https://base-rpc.publicnode.com") { primaryCalls++; return new Response("upstream down", { status }); }
        if (url === "https://mainnet.base.org") { secondaryCalls++; return healthyBaseRpc(data); }
        throw Error("unexpected url " + url);
      };
      const res = await verifyTransfer(postReq("/validate-json", batch, makeProof()), h.env);
      assert.equal(res.status, 200);
      assert.ok(primaryCalls >= 1);
      assert.equal(secondaryCalls, 3);
      assert.equal(settleCalls, 1);
      const started = h.logs.find(l => l.stage === "settlement_started");
      assert.equal(started.rpc_role, "secondary");
      assert.equal(started.rpc_provider, "mainnet.base.org");
      assert.equal(started.rpc_failover_attempted, true);
      assert.equal(started.rpc_failover_reason, expectedReason);
      assert.equal(started.rpc_failover_outcome, "secondary_ok");
      assertNoSecretsInLogs(h.logs);
    } finally { h.close(); }
  }
});

// Scenario 3: Primary RPC timeout -> strict timeout aborts primary, fails over within global budget.
test("3. Primary Base RPC timeout: aborts cleanly and fails over to secondary within budget", async () => {
  const origFetch = globalThis.fetch;
  let primaryAborted = false, secondaryCalls = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url === "https://base-rpc.publicnode.com") {
        return new Promise((_, reject) => {
          o.signal.addEventListener("abort", () => { primaryAborted = true; reject(Object.assign(new Error("aborted"), { name: "AbortError" })); });
        });
      }
      if (url === "https://mainnet.base.org") {
        secondaryCalls++;
        return healthyBaseRpc(JSON.parse(o.body));
      }
      throw Error("unexpected " + url);
    };
    const t0 = Date.now();
    const res = await readPaymentChainBlock(network, "https://base-rpc.publicnode.com", {
      providerTimeoutMs: 80,
      totalBudgetMs: 500,
    });
    const elapsed = Date.now() - t0;
    assert.equal(res.ok, true);
    assert.equal(primaryAborted, true);
    assert.equal(secondaryCalls, 3);
    assert.equal(res.meta.rpc_role, "secondary");
    assert.equal(res.meta.rpc_failover_attempted, true);
    assert.equal(res.meta.rpc_failover_reason, "payment_rpc_timeout");
    assert.equal(res.meta.rpc_failover_outcome, "secondary_ok");
    assert.ok(elapsed < 450, "must complete well within global budget");
  } finally { globalThis.fetch = origFetch; }

  // End-to-end verifyTransfer with primary throwing TimeoutError -> settles once via secondary
  const h = makeHarness();
  let settleCalls = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settleCalls++; return Response.json({ success: true, network, transaction: hash("9") }); }
      if (url === "https://base-rpc.publicnode.com") {
        throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
      }
      if (url === "https://mainnet.base.org") return healthyBaseRpc(JSON.parse(o.body));
      throw Error("unexpected " + url);
    };
    const r = await verifyTransfer(postReq("/validate-json", batch, makeProof()), h.env);
    assert.equal(r.status, 200);
    assert.equal(settleCalls, 1);
    const started = h.logs.find(l => l.stage === "settlement_started");
    assert.equal(started.rpc_failover_reason, "payment_rpc_timeout");
    assert.equal(started.rpc_failover_outcome, "secondary_ok");
  } finally { h.close(); }
});

// Scenario 4: Malformed RPC response (bad JSON, JSON-RPC error, redirect, non-hex block).
test("4. Malformed Base RPC response: triggers failover; fails closed if all malformed", async () => {
  const malformedReplies = [
    () => new Response("<html>502 Bad Gateway</html>", { status: 200 }),
    () => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "internal" } }),
    () => Response.json({ jsonrpc: "2.0", id: 1 }),
    () => new Response(null, { status: 302, headers: { Location: "https://evil.invalid/rpc" } }),
    (data) => data.method === "eth_blockNumber" ? Response.json({ jsonrpc: "2.0", id: 1, result: "not-a-hex" }) : healthyBaseRpc(data),
  ];
  for (const makeBad of malformedReplies) {
    const h = makeHarness();
    let settleCalls = 0;
    try {
      globalThis.fetch = async (url, o) => {
        if (url.endsWith("/verify")) return Response.json({ isValid: true });
        if (url.endsWith("/settle")) { settleCalls++; return Response.json({ success: true, network, transaction: hash("9") }); }
        const data = JSON.parse(o.body);
        if (url === "https://base-rpc.publicnode.com") return makeBad(data);
        if (url === "https://mainnet.base.org") return healthyBaseRpc(data);
        throw Error("unexpected " + url);
      };
      const r = await verifyTransfer(postReq("/validate-json", batch, makeProof()), h.env);
      assert.equal(r.status, 200);
      assert.equal(settleCalls, 1);
      const started = h.logs.find(l => l.stage === "settlement_started");
      assert.equal(started.rpc_role, "secondary");
      assert.equal(started.rpc_failover_attempted, true);
    } finally { h.close(); }
  }
});

// Scenario 5: Response from wrong network (e.g. Ethereum 0x1 or Base Sepolia 0x14a34).
test("5. Wrong chain ID on Base RPC: fails over to valid Base Mainnet 0x2105; fails closed if all wrong", async () => {
  // Primary returns Ethereum Mainnet (0x1), secondary returns Base Mainnet (0x2105)
  const h1 = makeHarness();
  let settles1 = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settles1++; return Response.json({ success: true, network, transaction: hash("9") }); }
      const data = JSON.parse(o.body);
      if (url === "https://base-rpc.publicnode.com") return healthyBaseRpc(data, { chainId: "0x1" });
      if (url === "https://mainnet.base.org") return healthyBaseRpc(data, { chainId: "0x2105" });
      throw Error("unexpected " + url);
    };
    const r = await verifyTransfer(postReq("/validate-json", batch, makeProof()), h1.env);
    assert.equal(r.status, 200);
    assert.equal(settles1, 1);
    const started = h1.logs.find(l => l.stage === "settlement_started");
    assert.equal(started.rpc_failover_reason, "payment_rpc_chain_mismatch");
    assert.equal(started.rpc_role, "secondary");
  } finally { h1.close(); }

  // Both providers return wrong chain ID -> fail-closed 503, zero settlement, zero DO reservation
  const h2 = makeHarness();
  let settles2 = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settles2++; throw Error("must not settle on wrong chain"); }
      return healthyBaseRpc(JSON.parse(o.body), { chainId: "0x14a34" });
    };
    const r = await verifyTransfer(postReq("/validate-json", batch, makeProof()), h2.env);
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { status: "indeterminate", reason: "payment_chain_block_unavailable", settlement_started: false });
    assert.equal(settles2, 0);
    assert.equal(h2.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
    const failed = h2.logs.find(l => l.stage === "payment_request_failed");
    assert.equal(failed.rpc_final_failure_reason, "payment_rpc_chain_mismatch");
  } finally { h2.close(); }
});

// Scenario 6: Incoherent or stale/obsolete block number (stale timestamp, height drift, zero block, monotonic regression).
test("6. Incoherent or obsolete block number: rejected and failed over; fails closed when no fresh coherent source exists", async () => {
  const cases = [
    ["stale timestamp (-600s)", { tsOffsetSec: -600 }, "payment_rpc_stale_block"],
    ["future timestamp (+300s)", { tsOffsetSec: 300 }, "payment_rpc_incoherent_block"],
    ["drift between eth_blockNumber and latest.number", { block: "0x457e49b", latestNumber: "0x457e400" }, "payment_rpc_incoherent_block"],
    ["zero block 0x0", { block: "0x0" }, "payment_rpc_invalid_block"],
  ];
  for (const [label, badOpts, expectedReason] of cases) {
    const h = makeHarness();
    let settleCalls = 0;
    try {
      globalThis.fetch = async (url, o) => {
        if (url.endsWith("/verify")) return Response.json({ isValid: true });
        if (url.endsWith("/settle")) { settleCalls++; return Response.json({ success: true, network, transaction: hash("9") }); }
        const data = JSON.parse(o.body);
        if (url === "https://base-rpc.publicnode.com") return healthyBaseRpc(data, badOpts);
        if (url === "https://mainnet.base.org") return healthyBaseRpc(data);
        throw Error("unexpected " + url);
      };
      const r = await verifyTransfer(postReq("/validate-json", batch, makeProof()), h.env);
      assert.equal(r.status, 200, label);
      assert.equal(settleCalls, 1, label);
      const started = h.logs.find(l => l.stage === "settlement_started");
      assert.equal(started.rpc_role, "secondary", label);
      assert.equal(started.rpc_failover_reason, expectedReason, label);
    } finally { h.close(); }
  }

  // Monotonic regression against previously observed block in AegiPaymentJournal
  const h = makeHarness();
  let callIndex = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) return Response.json({ success: true, network, transaction: hash(callIndex === 1 ? "9" : "a") });
      const data = JSON.parse(o.body);
      if (callIndex === 1) {
        return healthyBaseRpc(data, { block: "0x457e500" });
      }
      // Second call: primary regresses by 100 blocks (beyond 16-block tolerance), secondary stays fresh at 0x457e505
      if (url === "https://base-rpc.publicnode.com") return healthyBaseRpc(data, { block: "0x457e49c" });
      if (url === "https://mainnet.base.org") return healthyBaseRpc(data, { block: "0x457e505" });
      throw Error("unexpected " + url);
    };
    callIndex = 1;
    assert.equal((await verifyTransfer(postReq("/validate-json", batch, makeProof({ nonce: "1" })), h.env)).status, 200);
    callIndex = 2;
    const r2 = await verifyTransfer(postReq("/validate-json", batch, makeProof({ nonce: "2" })), h.env);
    assert.equal(r2.status, 200);
    const started2 = h.logs.filter(l => l.stage === "settlement_started")[1];
    assert.equal(started2.rpc_role, "secondary");
    assert.equal(started2.rpc_failover_reason, "payment_rpc_stale_block");
  } finally { h.close(); }
});

// Scenario 7: All Base RPCs unavailable -> fail-closed 503, zero settlement, zero DO reservation.
test("7. All Base RPCs unavailable: fail-closed 503 payment_chain_block_unavailable, zero settlement", async () => {
  const h = makeHarness();
  let primaryCalls = 0, secondaryCalls = 0, settleCalls = 0;
  try {
    globalThis.fetch = async (url) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settleCalls++; throw Error("must not settle"); }
      if (url === "https://base-rpc.publicnode.com") { primaryCalls++; return new Response("503", { status: 503 }); }
      if (url === "https://mainnet.base.org") { secondaryCalls++; return new Response("429", { status: 429 }); }
      throw Error("unexpected " + url);
    };
    const r = await verifyTransfer(postReq("/validate-json", batch, makeProof()), h.env);
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { status: "indeterminate", reason: "payment_chain_block_unavailable", settlement_started: false });
    assert.ok(primaryCalls >= 1);
    assert.ok(secondaryCalls >= 1);
    assert.equal(settleCalls, 0);
    assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
    const failed = h.logs.find(l => l.stage === "payment_request_failed");
    assert.equal(failed.reason, "payment_chain_block_unavailable");
    assert.equal(failed.rpc_role, "none");
    assert.equal(failed.rpc_failover_attempted, true);
    assert.equal(failed.rpc_failover_reason, "payment_rpc_http");
    assert.equal(failed.rpc_failover_outcome, "failed");
    assert.equal(failed.rpc_final_failure_reason, "payment_rpc_rate_limited");
    assertNoSecretsInLogs(h.logs);
  } finally { h.close(); }
});

// Scenario 8: Nonexistent Optimism transaction -> distinct transaction_not_found, 503, zero settlement.
test("8. Optimism nonexistent transaction: returns distinct 503 transaction_not_found without settling", async () => {
  const h = makeHarness();
  let settleCalls = 0;
  const seenOptimismHosts = new Set();
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settleCalls++; throw Error("must not settle"); }
      const data = JSON.parse(o.body);
      if (url === "https://base-rpc.publicnode.com" || url === "https://mainnet.base.org") return healthyBaseRpc(data);
      seenOptimismHosts.add(new URL(url).hostname);
      return healthyOptimismRpc(data, { receipt: null });
    };
    const r = await verifyTransfer(postReq("/verify-transfer", opTransferBody, makeProof({ path: "/verify-transfer" })), h.env);
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { status: "indeterminate", reason: "transaction_not_found", settlement_started: false });
    assert.equal(settleCalls, 0);
    assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
    assert.equal(seenOptimismHosts.size, 3);
    const ev = h.logs.find(l => l.stage === "transfer_evidence_unavailable");
    assert.equal(ev.reason, "transaction_not_found");
    assert.equal(ev.evidence_final_failure_reason, "transaction_not_found");
    assertNoSecretsInLogs(h.logs);
  } finally { h.close(); }
});

// Scenario 9: Unfinalized Optimism transaction -> distinct transaction_not_finalized, finality preserved; lagging primary recovers via secondary.
test("9. Optimism unfinalized transaction: returns distinct 503 transaction_not_finalized without settling; lagging primary fails over", async () => {
  // All providers report receipt.blockNumber (0x25) > finalized.number (0x20) -> MUST NOT settle
  const h1 = makeHarness();
  let settles1 = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settles1++; throw Error("must not settle unfinalized tx"); }
      return healthyOptimismRpc(JSON.parse(o.body), { receiptBlock: "0x25", finalizedBlock: "0x20" });
    };
    const r = await verifyTransfer(postReq("/verify-transfer", opTransferBody, makeProof({ path: "/verify-transfer" })), h1.env);
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { status: "indeterminate", reason: "transaction_not_finalized", settlement_started: false });
    assert.equal(settles1, 0);
    assert.equal(h1.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
  } finally { h1.close(); }

  // Provider 1 lags on finalized (0x15 < 0x20), Provider 2 has finalized (0x25 >= 0x20) -> no unjustified refusal
  const h2 = makeHarness();
  let settles2 = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settles2++; return Response.json({ success: true, network, transaction: hash("9") }); }
      const data = JSON.parse(o.body);
      if (url === "https://base-rpc.publicnode.com") return healthyBaseRpc(data);
      if (url === "https://mainnet.optimism.io") return healthyOptimismRpc(data, { receiptBlock: "0x20", finalizedBlock: "0x15" });
      if (url === "https://optimism.gateway.tenderly.co") return healthyOptimismRpc(data, { receiptBlock: "0x20", finalizedBlock: "0x25" });
      throw Error("unexpected " + url);
    };
    const r = await verifyTransfer(postReq("/verify-transfer", opTransferBody, makeProof({ path: "/verify-transfer" })), h2.env);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).status, "confirmed");
    assert.equal(settles2, 1);
    const ready = h2.logs.find(l => l.stage === "verification_result_ready");
    assert.equal(ready.evidence_rpc_role, "secondary");
    assert.equal(ready.evidence_failover_reason, "transaction_not_finalized");
    assert.equal(ready.evidence_failover_outcome, "failover_ok");
  } finally { h2.close(); }
});

// Scenario 10: Valid and finalized Optimism transaction (plus failover when primary returns null finalized).
test("10. Valid and finalized Optimism transaction: confirms and settles once (including failover on null finalized)", async () => {
  const h = makeHarness();
  let settleCalls = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settleCalls++; return Response.json({ success: true, network, transaction: hash("9") }); }
      const data = JSON.parse(o.body);
      if (url === "https://base-rpc.publicnode.com") return healthyBaseRpc(data);
      if (url === "https://mainnet.optimism.io") {
        if (data.method === "eth_getBlockByNumber" && data.params?.[0] === "finalized") {
          return Response.json({ jsonrpc: "2.0", id: 1, result: null });
        }
        return healthyOptimismRpc(data);
      }
      if (url === "https://optimism.gateway.tenderly.co") return healthyOptimismRpc(data);
      throw Error("unexpected " + url);
    };
    const r = await verifyTransfer(postReq("/verify-transfer", opTransferBody, makeProof({ path: "/verify-transfer" })), h.env);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.status, "confirmed");
    assert.equal(body.transaction, txHash);
    assert.equal(body.block, 16);
    assert.equal(body.finalized_height, 32);
    assert.equal(settleCalls, 1);
    const ready = h.logs.find(l => l.stage === "verification_result_ready");
    assert.equal(ready.evidence_rpc_role, "secondary");
    assert.equal(ready.evidence_failover_reason, "optimism_rpc_invalid_evidence");
    assert.equal(ready.evidence_failover_outcome, "failover_ok");
  } finally { h.close(); }
});

// Scenario 11: Replay of an already-settled proof -> recovered 200, zero new settle/verify/RPC; alt key -> 409.
test("11. Replay of already-settled proof: recovers without second debit, verify, or Base RPC call", async () => {
  const h = makeHarness();
  let verifyCalls = 0, settleCalls = 0, baseRpcCalls = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) { verifyCalls++; return Response.json({ isValid: true }); }
      if (url.endsWith("/settle")) { settleCalls++; return Response.json({ success: true, network, transaction: hash("9") }); }
      baseRpcCalls++;
      return healthyBaseRpc(JSON.parse(o.body));
    };
    const p = makeProof({ nonce: "b" });
    const first = await verifyTransfer(postReq("/validate-json", batch, p), h.env);
    assert.equal(first.status, 200);
    const originalReceipt = first.headers.get("PAYMENT-RESPONSE");
    assert.ok(originalReceipt);

    const replay = await verifyTransfer(postReq("/validate-json", batch, p), h.env);
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).recovered, true);
    assert.equal(replay.headers.get("PAYMENT-RESPONSE"), originalReceipt);

    const altKey = await verifyTransfer(postReq("/validate-json", batch, p, { "Idempotency-Key": "e".repeat(64) }), h.env);
    assert.equal(altKey.status, 409);
    assert.equal((await altKey.json()).status, "authorization_already_reserved");

    assert.equal(verifyCalls, 1);
    assert.equal(settleCalls, 1);
    assert.equal(baseRpcCalls, 3);
  } finally { h.close(); }
});

// Scenario 12: Uncertain settlement -> never retries debit on replay even when RPC failover occurred.
test("12. Uncertain settlement: never triggers a second debit attempt on retry", async () => {
  const h = makeHarness();
  let settleCalls = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settleCalls++; throw new Error("facilitator_timeout"); }
      const data = JSON.parse(o.body);
      if (url === "https://base-rpc.publicnode.com") {
        // Primary Base RPC fails during pre-settlement (triggers failover to secondary) and during recover()
        return new Response("down", { status: 503 });
      }
      if (url === "https://mainnet.base.org") {
        const base = healthyBaseRpc(data);
        if (base) return base;
        if (data.method === "eth_getBlockByNumber" && data.params?.[0] === "finalized") {
          return Response.json({ jsonrpc: "2.0", id: 1, result: { number: "0x457e49b" } });
        }
        if (data.method === "eth_getLogs") return Response.json({ jsonrpc: "2.0", id: 1, result: [] });
      }
      throw Error("unexpected " + url);
    };
    const p = makeProof({ nonce: "c" });
    const first = await verifyTransfer(postReq("/validate-json", batch, p), h.env);
    assert.equal(first.status, 503);
    assert.equal(settleCalls, 1);
    assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 1);
    assert.equal(h.db.prepare("SELECT settlement FROM calls").get().settlement, null);

    // Retry with same proof must run read-only recover() and return 409 without calling /settle again
    const retry = await verifyTransfer(postReq("/validate-json", batch, p), h.env);
    assert.equal(retry.status, 409);
    assert.deepEqual(await retry.json(), { status: "settlement_pending_review" });
    assert.equal(settleCalls, 1);
    assertNoSecretsInLogs(h.logs);
  } finally { h.close(); }
});

// P0-B.1: Staggered hedged read on Base (slow primary > hedgeDelayMs -> secondary wins and cancels primary)
test("13. P0-B Base staggered hedge: slow primary triggers secondary after hedgeDelayMs and aborts losing primary", async () => {
  const origFetch = globalThis.fetch;
  let primaryAborted = false, secondaryCalls = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url === "https://base-rpc.publicnode.com") {
        return new Promise((_, reject) => {
          o.signal.addEventListener("abort", () => {
            primaryAborted = true;
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          });
        });
      }
      if (url === "https://mainnet.base.org") {
        secondaryCalls++;
        return healthyBaseRpc(JSON.parse(o.body));
      }
      throw Error("unexpected " + url);
    };
    const t0 = Date.now();
    const res = await readPaymentChainBlock(network, "https://base-rpc.publicnode.com", {
      hedgeDelayMs: 40,
      providerTimeoutMs: 1500,
      totalBudgetMs: 2500,
    });
    const elapsed = Date.now() - t0;
    assert.equal(res.ok, true);
    assert.equal(primaryAborted, true);
    assert.equal(secondaryCalls, 3);
    assert.equal(res.meta.rpc_role, "secondary");
    assert.equal(res.meta.rpc_failover_attempted, true);
    assert.equal(res.meta.rpc_failover_reason, "payment_rpc_hedge_slow_primary");
    assert.equal(res.meta.rpc_failover_outcome, "secondary_ok");
    assert.ok(elapsed < 400, `hedged failover should finish fast (took ${elapsed}ms, far below 1500ms timeout)`);
  } finally { globalThis.fetch = origFetch; }
});

// P0-B.2 & P0-B.3: Cross-chain parallelization on /verify-transfer (Optimism + Base run concurrently after A3)
test("14. P0-B cross-chain parallelization: Optimism evidence and Base block read run concurrently after A3", async () => {
  const h = makeHarness();
  let settleCalls = 0;
  const events = [];
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) { settleCalls++; return Response.json({ success: true, network, transaction: hash("9") }); }
      const data = JSON.parse(o.body);
      if (url === "https://mainnet.optimism.io") {
        events.push("op_start");
        await new Promise((r) => setTimeout(r, 60));
        events.push("op_end");
        return healthyOptimismRpc(data);
      }
      if (url === "https://base-rpc.publicnode.com") {
        events.push("base_start");
        await new Promise((r) => setTimeout(r, 60));
        events.push("base_end");
        return healthyBaseRpc(data);
      }
      throw Error("unexpected " + url);
    };
    const t0 = Date.now();
    const r = await verifyTransfer(postReq("/verify-transfer", opTransferBody, makeProof({ path: "/verify-transfer", nonce: "d" })), h.env);
    const elapsed = Date.now() - t0;
    assert.equal(r.status, 200);
    assert.equal(settleCalls, 1);
    // Base MUST have started BEFORE Optimism ended (proving concurrency!)
    const firstBaseStart = events.indexOf("base_start");
    const firstOpEnd = events.indexOf("op_end");
    assert.ok(firstBaseStart !== -1 && firstOpEnd !== -1 && firstBaseStart < firstOpEnd, "Base RPC must run concurrently with Optimism RPC");
    assert.ok(elapsed < 500);
  } finally { h.close(); }
});

// P0-C (Cases 1..6): Pre-settlement abort, in-settlement disconnect, recovery, new-nonce guard, and legitimate recurring purchase
test("15. P0-C Case 1: client disconnect BEFORE settlement aborts with 499, zero DO row, zero /settle", async () => {
  const h = makeHarness();
  let settleCalls = 0;
  const ac = new AbortController();
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) {
        await new Promise((r) => setTimeout(r, 30));
        ac.abort(); // client disconnects while /verify completes (before reservation & before /settle)
        return Response.json({ isValid: true });
      }
      if (url.endsWith("/settle")) { settleCalls++; throw Error("must NEVER settle after pre-settlement disconnect"); }
      return healthyBaseRpc(JSON.parse(o.body));
    };
    const req = new Request(origin + "/validate-json", {
      method: "POST",
      headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": b64(makeProof({ nonce: "e" })) },
      body: JSON.stringify(batch),
      signal: ac.signal,
    });
    const r = await verifyTransfer(req, h.env);
    assert.equal(r.status, 499);
    assert.deepEqual(await r.json(), { status: "aborted", reason: "client_disconnected", settlement_started: false });
    assert.equal(settleCalls, 0);
    assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
  } finally { h.close(); }
});

test("16. P0-C Cases 2-6: disconnect during settle blocks naive new-nonce double-debit, allows same-proof recovery AND allows legitimate recurring purchases", async () => {
  const h = makeHarness();
  let verifyCalls = 0, settleCalls = 0;
  const ac = new AbortController();
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) { verifyCalls++; return Response.json({ isValid: true }); }
      if (url.endsWith("/settle")) {
        settleCalls++;
        if (settleCalls === 1) {
          await new Promise((r) => setTimeout(r, 30));
          ac.abort(); // Case 2: client disconnects DURING /settle
        }
        return Response.json({ success: true, network, transaction: hash(String(settleCalls)) });
      }
      return healthyBaseRpc(JSON.parse(o.body));
    };

    // Case 2 & 3: Settlement completes and persists A4 despite client disconnect
    const proof1 = makeProof({ nonce: "1" });
    const firstReq = new Request(origin + "/validate-json", {
      method: "POST",
      headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": b64(proof1) },
      body: JSON.stringify(batch),
      signal: ac.signal,
    });
    const r1 = await verifyTransfer(firstReq, h.env);
    assert.equal(r1.status, 200);
    assert.equal(settleCalls, 1);
    assert.ok(h.logs.some((l) => l.stage === "paid_response_client_disconnected" && l.undelivered === true));

    // Case 5a: Naive agent retries the EXACT SAME operation with a BRAND NEW nonce after timeout -> BLOCKED 409, zero double debit!
    const proof2NewNonce = makeProof({ nonce: "2" });
    const rNaive = await verifyTransfer(postReq("/validate-json", batch, proof2NewNonce), h.env);
    assert.equal(rNaive.status, 409);
    const naiveBody = await rNaive.json();
    assert.equal(naiveBody.status, "prior_payment_undelivered_for_operation");
    assert.equal(naiveBody.retry_with_new_payment, false);
    assert.equal(verifyCalls, 1, "must block before calling /verify");
    assert.equal(settleCalls, 1, "must NOT double-debit");

    // Case 4: Compliant client retries with the ORIGINAL proof -> recovers 200 OK without second debit AND clears undelivered lock!
    const rRec = await verifyTransfer(postReq("/validate-json", batch, proof1), h.env);
    assert.equal(rRec.status, 200);
    assert.equal((await rRec.json()).recovered, true);
    assert.equal(settleCalls, 1);

    // Case 6: Legitimate recurring purchase (same payer, same input, NEW nonce, after previous purchase was delivered/recovered) -> ALLOWED!
    const proof3Legit = makeProof({ nonce: "3" });
    const rLegit1 = await verifyTransfer(postReq("/validate-json", batch, proof3Legit), h.env);
    assert.equal(rLegit1.status, 200);
    assert.equal(settleCalls, 2);

    // Second consecutive legitimate recurring purchase (previous delivered cleanly without disconnect) -> ALLOWED!
    const proof4Legit = makeProof({ nonce: "4" });
    const rLegit2 = await verifyTransfer(postReq("/validate-json", batch, proof4Legit), h.env);
    assert.equal(rLegit2.status, 200);
    assert.equal(settleCalls, 3);
  } finally { h.close(); }
});

test("17. P0-C Case 5b: uncertain settlement blocks naive new-nonce retry for the same operation without blocking different inputs", async () => {
  const h = makeHarness();
  let settleCalls = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) {
        settleCalls++;
        if (settleCalls === 1) throw new Error("settle_timeout");
        return Response.json({ success: true, network, transaction: hash("9") });
      }
      return healthyBaseRpc(JSON.parse(o.body));
    };
    // First attempt -> uncertain settlement (503)
    const r1 = await verifyTransfer(postReq("/validate-json", batch, makeProof({ nonce: "1" })), h.env);
    assert.equal(r1.status, 503);
    assert.equal(settleCalls, 1);

    // Same operation with brand-new nonce -> blocked 409 prior_settlement_pending_review, zero extra settle!
    const rSameOpNewNonce = await verifyTransfer(postReq("/validate-json", batch, makeProof({ nonce: "2" })), h.env);
    assert.equal(rSameOpNewNonce.status, 409);
    assert.equal((await rSameOpNewNonce.json()).status, "prior_settlement_pending_review");
    assert.equal(settleCalls, 1);

    // Legitimate purchase for a DIFFERENT input by the same payer -> ALLOWED!
    const otherBatch = { records: [{ id: "different-op-2" }], requiredFields: ["id"] };
    const rDiffOp = await verifyTransfer(postReq("/validate-json", otherBatch, makeProof({ nonce: "3" })), h.env);
    assert.equal(rDiffOp.status, 200);
    assert.equal(settleCalls, 2);
  } finally { h.close(); }
});

test("18. Lot 2: pre-facilitator EIP-3009 signature shape and validAfter/validBefore checks reject expired/malformed proofs before /verify", async () => {
  const h = makeHarness();
  let fetchCalls = 0;
  try {
    globalThis.fetch = async () => { fetchCalls++; throw Error("facilitator must not be called"); };
    const nowSec = Math.floor(Date.now() / 1000);

    // Expired validBefore
    const pExpired = makeProof({ nonce: "1" });
    pExpired.payload.authorization.validBefore = String(nowSec - 5);
    const rExp = await verifyTransfer(postReq("/validate-json", batch, pExpired), h.env);
    assert.equal(rExp.status, 402);
    assert.equal((await rExp.json()).error, "invalid_exact_evm_payload_authorization_valid_before");

    // Far-future validAfter (> now + 60s)
    const pFuture = makeProof({ nonce: "2" });
    pFuture.payload.authorization.validAfter = String(nowSec + 180);
    pFuture.payload.authorization.validBefore = String(nowSec + 300);
    const rFut = await verifyTransfer(postReq("/validate-json", batch, pFuture), h.env);
    assert.equal(rFut.status, 402);
    assert.equal((await rFut.json()).error, "invalid_exact_evm_payload_authorization_valid_after");

    // Inverted window (validBefore <= validAfter)
    const pInv = makeProof({ nonce: "3" });
    pInv.payload.authorization.validAfter = String(nowSec + 30);
    pInv.payload.authorization.validBefore = String(nowSec + 30);
    const rInv = await verifyTransfer(postReq("/validate-json", batch, pInv), h.env);
    assert.equal(rInv.status, 402);
    assert.equal((await rInv.json()).error, "invalid_exact_evm_payload_authorization_valid_before");

    // Malformed 0x signature (too short)
    const pBadSig = makeProof({ nonce: "4" });
    pBadSig.payload.signature = "0xdeadbeef";
    const rSig = await verifyTransfer(postReq("/validate-json", batch, pBadSig), h.env);
    assert.equal(rSig.status, 402);
    assert.equal((await rSig.json()).error, "invalid_exact_evm_payload_signature");

    assert.equal(fetchCalls, 0);
    assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
  } finally { h.close(); }
});

test("19. Lot 2: A3->A4 pre-settlement expiration guard aborts before DO reservation and /settle if auth expires during RPC", async () => {
  const h = makeHarness();
  let verifyCalls = 0, settleCalls = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) { verifyCalls++; return Response.json({ isValid: true }); }
      if (url.endsWith("/settle")) { settleCalls++; throw Error("must not settle expired auth"); }
      // Delay Base RPC slightly past validBefore
      await new Promise((r) => setTimeout(r, 1150));
      return healthyBaseRpc(JSON.parse(o.body));
    };
    const p = makeProof({ nonce: "5" });
    p.payload.authorization.validBefore = String(Math.floor(Date.now() / 1000) + 1);
    const r = await verifyTransfer(postReq("/validate-json", batch, p), h.env);
    assert.equal(r.status, 402);
    assert.equal((await r.json()).error, "invalid_exact_evm_payload_authorization_valid_before");
    assert.equal(verifyCalls, 1);
    assert.equal(settleCalls, 0);
    assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM calls").get().n, 0);
    assert.ok(h.logs.some((l) => l.stage === "payment_aborted_before_settlement" && l.reason === "authorization_expired_before_settlement"));
  } finally { h.close(); }
});

test("20. Lot 2: recover() scans 30,000-block bounded window (~100 min at 0.2s/block on Base Mainnet)", async () => {
  const h = makeHarness();
  const tx = hash("a"), blkHash = hash("b");
  const auth = payer.toLowerCase() + ":" + hash("c");
  const ctx = { storage: { sql: makeSql(h.db), sync: async () => {} } };
  const inst = new AegiPaymentJournal(ctx, h.env);
  inst.ctx = ctx;
  const startBlk = 0x10000;
  const settleBlk = startBlk + 12000; // > old 3,000-block limit, within 30,000-block window
  const finalBlk = startBlk + 15000;
  h.db.prepare("INSERT INTO calls (id, input, verdict, authorization, pay_to, first_block, settlement, facilitator_provider) VALUES (?, ?, ?, ?, ?, ?, NULL, 'existing')")
    .run("rec-02s", "[]", JSON.stringify({ status: "PASS" }), auth, payTo.toLowerCase(), "0x" + startBlk.toString(16));
  const row = h.db.prepare("SELECT * FROM calls WHERE id = 'rec-02s'").get();
  try {
    globalThis.fetch = async (url, o) => {
      const req = JSON.parse(o.body);
      if (req.method === "eth_getBlockByNumber" && req.params[0] === "finalized") return Response.json({ result: { number: "0x" + finalBlk.toString(16) } });
      if (req.method === "eth_getLogs") {
        const from = Number(req.params[0].fromBlock), to = Number(req.params[0].toBlock);
        if (settleBlk >= from && settleBlk <= to) {
          return Response.json({ result: [{ removed: false, transactionHash: tx, blockHash: blkHash }] });
        }
        return Response.json({ result: [] });
      }
      if (req.method === "eth_getTransactionReceipt") {
        return Response.json({
          result: {
            status: "0x1", blockNumber: "0x" + settleBlk.toString(16), blockHash: blkHash, transactionHash: tx,
            logs: [{
              removed: false, address: asset,
              topics: [transferTopic, "0x" + "0".repeat(24) + payer.slice(2), "0x" + "0".repeat(24) + payTo.slice(2)],
              data: "0x2710",
            }],
          },
        });
      }
      if (req.method === "eth_getBlockByNumber" && req.params[0] === "0x" + settleBlk.toString(16)) {
        return Response.json({ result: { hash: blkHash } });
      }
      throw Error("unexpected rpc " + req.method);
    };
    const recovered = await inst.recover(row);
    assert.ok(recovered);
    const decoded = JSON.parse(Buffer.from(recovered, "base64").toString("utf8"));
    assert.equal(decoded.transaction, tx);
  } finally { h.close(); }
});

test("21. Lot 2/4: durable SQLite anti-double-debit blocks new-nonce /verify-transfer retry across DO eviction while settlement IS NULL", async () => {
  const h = makeHarness();
  let verifyCalls = 0, settleCalls = 0;
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) { verifyCalls++; return Response.json({ isValid: true }); }
      if (url.endsWith("/settle")) { settleCalls++; throw new Error("settle_timeout"); }
      const d = JSON.parse(o.body);
      if (url.includes("optimism")) return healthyOptimismRpc(d);
      return healthyBaseRpc(d);
    };
    // Initial uncertain settlement leaves row with settlement = NULL in SQLite
    const r1 = await verifyTransfer(postReq("/verify-transfer", opTransferBody, makeProof({ path: "/verify-transfer", nonce: "1" })), h.env);
    assert.equal(r1.status, 503);
    assert.equal(settleCalls, 1);

    // Simulate DO eviction/restart: fresh AegiPaymentJournal instance over same SQLite DB (in-memory pendingOrUndeliveredOps is empty!)
    const freshInst = new AegiPaymentJournal({ storage: { sql: makeSql(h.db), sync: async () => {} } }, h.env);
    const evictedEnv = { ...h.env, AEGI_PAYMENT_JOURNAL: { getByName: () => ({ fetch: (req) => freshInst.fetch(req) }) } };

    // Retry with BRAND NEW nonce for same (payer, opTransferBody) -> blocked 409 prior_settlement_pending_review before /verify!
    const r2 = await verifyTransfer(postReq("/verify-transfer", opTransferBody, makeProof({ path: "/verify-transfer", nonce: "2" })), evictedEnv);
    assert.equal(r2.status, 409);
    const b2 = await r2.json();
    assert.equal(b2.status, "prior_settlement_pending_review");
    assert.equal(b2.retry_with_new_payment, false);
    assert.equal(verifyCalls, 1);
    assert.equal(settleCalls, 1);
  } finally { h.close(); }
});

test("22. Lot 3: attribution, attempt_id correlation, ingress, A0-A4 progression, and recovered replay non-A4 isolation", async () => {
  const h = makeHarness();
  try {
    globalThis.fetch = async (url, o) => {
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      if (url.endsWith("/settle")) return Response.json({ success: true, network, transaction: hash("e") });
      return healthyBaseRpc(JSON.parse(o.body));
    };

    // Unsigned 402 challenge -> NEVER A3 or A4
    const r402 = await verifyTransfer(postReq("/validate-json", batch), h.env);
    assert.equal(r402.status, 402);
    const chLogs = h.logs.filter((l) => l.event === "payment_stage");
    assert.ok(chLogs.length >= 2);
    const chAttempt = chLogs[0].attempt_id;
    assert.ok(chLogs.every((l) => l.attempt_id === chAttempt && l.ingress === "http" && l.buyer_class === "A0"));

    // New mainnet paid call -> A2 (received/sig) -> A3 (verified) -> A4 (settlement_recorded & paid_response_returned)
    h.logs.length = 0;
    const p = makeProof({ nonce: "9" });
    const rPaid = await verifyTransfer(postReq("/validate-json", batch, p), h.env);
    assert.equal(rPaid.status, 200);
    assert.equal(rPaid.headers.get("X-AEGI-Recovered"), null);
    const paidLogs = h.logs.filter((l) => l.event === "payment_stage");
    const paidAttempt = paidLogs[0].attempt_id;
    assert.ok(paidLogs.every((l) => l.attempt_id === paidAttempt && l.ingress === "http"));
    assert.equal(paidLogs.find((l) => l.stage === "payment_verified")?.buyer_class, "A3");
    assert.equal(paidLogs.find((l) => l.stage === "settlement_recorded")?.buyer_class, "A4");
    const delivered = paidLogs.find((l) => l.stage === "paid_response_returned");
    assert.equal(delivered?.buyer_class, "A4");
    assert.equal(delivered?.recovered, false);
    assert.equal(delivered?.network, network);

    // Recovered replay -> recovered: true, NEVER elevated to A4, X-AEGI-Recovered stripped from HTTP response
    h.logs.length = 0;
    const rRec = await verifyTransfer(postReq("/validate-json", batch, p), h.env);
    assert.equal(rRec.status, 200);
    assert.equal(rRec.headers.get("X-AEGI-Recovered"), null);
    const recDelivered = h.logs.find((l) => l.stage === "paid_response_returned");
    assert.equal(recDelivered?.recovered, true);
    assert.notEqual(recDelivered?.buyer_class, "A4");

    // Internal ingress (MCP/A2A) propagates attempt_id and logs ingress: "internal"
    h.logs.length = 0;
    const internalId = "11111111-2222-4333-8444-555555555555";
    const rInt = await verifyTransfer(postReq("/validate-json", batch), h.env, internalId);
    assert.equal(rInt.status, 402);
    assert.ok(h.logs.every((l) => l.attempt_id === internalId && l.ingress === "internal"));
  } finally { h.close(); }
});
