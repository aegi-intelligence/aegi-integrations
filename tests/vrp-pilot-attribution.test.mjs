import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import * as vrpWasmNs from "../vrp/vrp_wasm.wasm";
import vrpCatalog from "../vrp/p03_aegi_catalog_synced.mjs";
import { AegiVrpWorkerPlugin } from "../vrp/integrations/aegi-adapter/vrp-worker-plugin.mjs";

// Charge `AegiPaymentJournal` depuis `x402-worker.mjs` avec un SQLite réel en mémoire
// (même harnais que `tests/cdp-journal-integration.test.mjs`).
const originalX402 = await readFile(new URL("../x402-worker.mjs", import.meta.url), "utf8");
const patchedX402 = originalX402
  .replace(
    'import { DurableObject } from "cloudflare:workers";',
    "class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }"
  )
  .replace(
    '"./guards/hosted-guard.mjs"',
    JSON.stringify(new URL("../guards/hosted-guard.mjs", import.meta.url).href)
  )
  .replace(
    '"./payments-lab/cdp-journal-adapter.mjs"',
    JSON.stringify(new URL("../payments-lab/cdp-journal-adapter.mjs", import.meta.url).href)
  )
  .replace(
    '"./guards/experimental/public-pilot.mjs"',
    JSON.stringify(new URL("../guards/experimental/public-pilot.mjs", import.meta.url).href)
  );
const { AegiPaymentJournal } = await import(
  "data:text/javascript;base64," + Buffer.from(patchedX402).toString("base64")
);

function makeSqliteStorage() {
  const db = new DatabaseSync(":memory:");
  return {
    sync: async () => {},
    sql: {
      exec(query, ...params) {
        const stmt = db.prepare(query);
        if (/^\s*(SELECT|PRAGMA)/i.test(query) || /\bRETURNING\b/i.test(query)) {
          const rows = stmt.all(...params);
          return { toArray: () => rows, one: () => rows[0] };
        }
        stmt.run(...params);
        return { toArray: () => [], one: () => undefined };
      },
    },
  };
}

const ADMIN_KEY = "a7f3c9104b6d8e215c0a3e79b2d4f6810a2c4e6891b3d5f72468ace013579bdf";
const PAY_TO = "0x" + "1".repeat(40);
const PAYER = "0x" + "2".repeat(40);
const origin = "https://aegi-integrations.malglaivecyril.workers.dev";
const batch = { records: [{ id: "rec-1" }], requiredFields: ["id"] };
const hash = (c) => "0x" + c.repeat(64);
const encode = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

function makeProof(network, amount, nonceChar) {
  const asset =
    network === "eip155:8453"
      ? "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"
      : "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
  return encode({
    x402Version: 2,
    resource: { url: `${origin}/validate-json` },
    accepted: {
      scheme: "exact",
      network,
      amount,
      asset,
      payTo: PAY_TO,
      maxTimeoutSeconds: 60,
      extra: { name: "USD Coin", version: "2" },
    },
    payload: {
      authorization: {
        from: PAYER,
        to: PAY_TO,
        value: amount,
        nonce: hash(nonceChar),
      },
      signature: "0x" + "ab".repeat(65),
    },
  });
}

test("Option B: live manual purchase declarations rejected 403, Kill-Switch & consent revocation work", async () => {
  const logs = [];
  const plugin = await AegiVrpWorkerPlugin.create(
    vrpWasmNs,
    vrpCatalog,
    null,
    "vrp-pilot:v1:aegi",
    (l) => logs.push(JSON.parse(l))
  );
  const liveEnv = {
    AEGI_ENABLE_FIRST_CONTACT_VRP: "1",
    AEGI_VRP_LIVE_MODE: "1",
    AEGI_VRP_ADMIN_KEY: ADMIN_KEY,
  };

  // 1. Flag OFF -> strictement neutre (null -> 404 dans worker.mjs)
  const offRes = await plugin.handleFetch(
    new Request(`${origin}/vrp/first-contact`, { method: "POST", body: "{}" }),
    { AEGI_ENABLE_FIRST_CONTACT_VRP: "0" }
  );
  assert.equal(offRes, null);

  // 2. Offre compacte émet un jeton d'attribution signé par le serveur (`X-VRP-Attribution-Token`)
  const offerRes = await plugin.handleFetch(
    new Request(`${origin}/vrp/first-contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-VRP-Channel": "agent_x402_mcp" },
      body: JSON.stringify({ agent_id: "buyer-01", needs: ["verification", "proof"] }),
    }),
    liveEnv
  );
  assert.equal(offerRes.status, 200);
  const attrToken = offerRes.headers.get("x-vrp-attribution-token");
  assert.ok(attrToken && attrToken.startsWith("vrp1."), "jeton d'attribution signé attendu");
  assert.ok(!JSON.stringify(logs).includes(attrToken), "le jeton signé ne doit jamais être journalisé");

  // 3. En mode live, toute tentative de déclarer manuellement un règlement/signature est rejetée (403)
  const manualConv = await plugin.handleFetch(
    new Request(`${origin}/vrp/admin/conversion`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-VRP-Admin-Key": ADMIN_KEY },
      body: JSON.stringify({ agent_id: "buyer-01", asset_id: "aegi-direct-json", simulation_only: false }),
    }),
    liveEnv
  );
  assert.equal(manualConv.status, 403);

  const manualStage = await plugin.handleFetch(
    new Request(`${origin}/vrp/admin/stage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-VRP-Admin-Key": ADMIN_KEY },
      body: JSON.stringify({ stage: "purchase_settled", agent_id: "buyer-01", simulation_only: false }),
    }),
    liveEnv
  );
  assert.equal(manualStage.status, 403);

  // 4. Kill-Switch : mauvaise clé -> 403, clé valide -> 503 immédiat, révocation consentement -> 410
  const badKill = await plugin.handleFetch(
    new Request(`${origin}/vrp/admin/kill-switch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-VRP-Admin-Key": "wrong" },
      body: JSON.stringify({ active: true }),
    }),
    liveEnv
  );
  assert.equal(badKill.status, 403);

  const okKill = await plugin.handleFetch(
    new Request(`${origin}/vrp/admin/kill-switch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-VRP-Admin-Key": ADMIN_KEY },
      body: JSON.stringify({ active: true, reason: "test_halt" }),
    }),
    liveEnv
  );
  assert.equal(okKill.status, 200);

  const blockedByKill = await plugin.handleFetch(
    new Request(`${origin}/vrp/first-contact`, { method: "POST", body: "{}" }),
    liveEnv
  );
  assert.equal(blockedByKill.status, 503);

  await plugin.handleFetch(
    new Request(`${origin}/vrp/admin/kill-switch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-VRP-Admin-Key": ADMIN_KEY },
      body: JSON.stringify({ active: false }),
    }),
    liveEnv
  );

  // Révocation consentement -> HTTP 410
  await plugin.handleFetch(
    new Request(`${origin}/vrp/consent/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent_id: "buyer-optout" }),
    }),
    liveEnv
  );
  const afterOptOut = await plugin.handleFetch(
    new Request(`${origin}/vrp/first-contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent_id: "buyer-optout" }),
    }),
    liveEnv
  );
  assert.equal(afterOptOut.status, 410);
});

test("Option B: AegiPaymentJournal attributes ONLY verified server-signed tokens, zero double-count, repeat_purchase & testnet=simulation", async () => {
  const plugin = await AegiVrpWorkerPlugin.create(vrpWasmNs, vrpCatalog, null, "vrp-pilot:v1:aegi", () => {});
  const envMainnet = {
    AEGI_ENABLE_MAINNET_SETTLEMENT: "1",
    AEGI_PROD_RECIPIENT: PAY_TO,
    AEGI_ENABLE_FIRST_CONTACT_VRP: "1",
    AEGI_VRP_LIVE_MODE: "1",
    AEGI_VRP_ADMIN_KEY: ADMIN_KEY,
  };

  const offerRes = await plugin.handleFetch(
    new Request(`${origin}/vrp/first-contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-VRP-Channel": "agent_x402_mcp" },
      body: JSON.stringify({ agent_id: "solvable-agent-1", needs: ["verification"] }),
    }),
    envMainnet
  );
  const validToken = offerRes.headers.get("x-vrp-attribution-token");
  const journeyId = offerRes.headers.get("x-vrp-journey-id");
  assert.ok(validToken && journeyId);

  // Mock global fetch pour le facilitateur x402 (verify + settle déterministes sans réseau)
  const origFetch = globalThis.fetch;
  const origLog = console.log;
  const vrpEvents = [];
  let txCounter = 1;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.endsWith("/verify")) {
      return Response.json({ isValid: true });
    }
    if (u.endsWith("/settle")) {
      const tx = "0x" + String(txCounter++).padStart(64, "0");
      return Response.json({ success: true, network: "eip155:8453", transaction: tx });
    }
    const rpc = JSON.parse(opts?.body || "{}");
    const nowHex = "0x" + Math.floor(Date.now() / 1000).toString(16);
    if (rpc.method === "eth_chainId") return Response.json({ result: "0x2105" });
    if (rpc.method === "eth_blockNumber") return Response.json({ result: "0x100" });
    if (rpc.method === "eth_getBlockByNumber" && rpc.params?.[0] === "latest") return Response.json({ result: { number: "0x100", timestamp: nowHex } });
    throw new Error(`unexpected fetch ${u}`);
  };
  console.log = (line) => {
    try {
      const parsed = JSON.parse(line);
      if (parsed?.event === "vrp_stage") vrpEvents.push(parsed);
    } catch {
      /* ignore non-JSON */
    }
  };

  try {
    const storage = makeSqliteStorage();
    const journal = new AegiPaymentJournal({ storage, waitUntil: () => {} }, envMainnet);

    // CAS 1 : Client usurpant un simple `X-VRP-Journey-Id` SANS jeton signé -> 0 attribution VRP !
    const spoofReq = new Request(`${origin}/validate-json`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": makeProof("eip155:8453", "10000", "a"),
        "X-VRP-Journey-Id": "jrn_spoofed_client",
      },
      body: JSON.stringify(batch),
    });
    const spoofRes = await journal.fetch(spoofReq);
    assert.equal(spoofRes.status, 200, "le paiement légitime n'est jamais bloqué");
    assert.equal(vrpEvents.length, 0, "un header client non signé ne prouve JAMAIS l'attribution VRP");

    // CAS 2 : 1er règlement réel avec jeton d'attribution vérifié -> purchase_signature_received + purchase_settled (mode=live)
    const sig1 = makeProof("eip155:8453", "10000", "b");
    const req1 = new Request(`${origin}/validate-json`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": sig1,
        "X-VRP-Attribution-Token": validToken,
      },
      body: JSON.stringify(batch),
    });
    const res1 = await journal.fetch(req1);
    assert.equal(res1.status, 200);
    assert.equal(vrpEvents.filter((e) => e.stage === "purchase_settled").length, 1);
    assert.equal(vrpEvents.find((e) => e.stage === "purchase_settled").mode, "live");
    assert.equal(vrpEvents.find((e) => e.stage === "purchase_settled").journey_id, journeyId);

    // CAS 3 : Rejeu (retry/recovery) du même paiement -> ZERO double comptabilisation !
    const replayReq1 = new Request(`${origin}/validate-json`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": sig1,
        "X-VRP-Attribution-Token": validToken,
      },
      body: JSON.stringify(batch),
    });
    const replayRes1 = await journal.fetch(replayReq1);
    assert.equal(replayRes1.status, 200);
    const replayBody = await replayRes1.json();
    assert.equal(replayBody.recovered, true);
    assert.equal(
      vrpEvents.filter((e) => e.stage === "purchase_settled").length,
      1,
      "aucune double comptabilisation sur replay"
    );
    assert.equal(vrpEvents.filter((e) => e.stage === "repeat_purchase").length, 0);

    // CAS 4 : 2e règlement distinct pour le même parcours -> repeat_purchase (mode=live)
    const req2 = new Request(`${origin}/validate-json`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": makeProof("eip155:8453", "10000", "c"),
        "X-VRP-Attribution-Token": validToken,
      },
      body: JSON.stringify(batch),
    });
    const res2 = await journal.fetch(req2);
    assert.equal(res2.status, 200);
    assert.equal(vrpEvents.filter((e) => e.stage === "repeat_purchase").length, 1);
    assert.equal(vrpEvents.find((e) => e.stage === "repeat_purchase").mode, "live");

    // CAS 5 : Aucune fuite de secret ou de signature dans les événements émis
    const dumped = JSON.stringify(vrpEvents);
    assert.ok(!dumped.includes(ADMIN_KEY));
    assert.ok(!dumped.includes(validToken));
    assert.ok(!dumped.includes("abababab"));

    // CAS 6 : Testnet Base Sepolia (`eip155:84532`) -> mode STRICTEMENT "simulation" (jamais "live")
    const envTestnet = {
      AEGI_ENABLE_MAINNET_SETTLEMENT: "0",
      AEGI_TEST_RECIPIENT: PAY_TO,
      AEGI_VRP_ADMIN_KEY: ADMIN_KEY,
    };
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.endsWith("/verify")) return Response.json({ isValid: true });
      if (u.endsWith("/settle")) {
        return Response.json({
          success: true,
          network: "eip155:84532",
          transaction: "0x" + "9".repeat(64),
        });
      }
      const rpc = JSON.parse(opts?.body || "{}");
      const nowHex = "0x" + Math.floor(Date.now() / 1000).toString(16);
      if (rpc.method === "eth_chainId") return Response.json({ result: "0x14a34" });
      if (rpc.method === "eth_blockNumber") return Response.json({ result: "0x100" });
      if (rpc.method === "eth_getBlockByNumber" && rpc.params?.[0] === "latest") return Response.json({ result: { number: "0x100", timestamp: nowHex } });
      throw new Error(`unexpected fetch ${u}`);
    };
    const testnetJournal = new AegiPaymentJournal({ storage: makeSqliteStorage(), waitUntil: () => {} }, envTestnet);
    const reqTest = new Request(`${origin}/validate-json`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": makeProof("eip155:84532", "1000", "d"),
        "X-VRP-Attribution-Token": validToken,
      },
      body: JSON.stringify(batch),
    });
    const resTest = await testnetJournal.fetch(reqTest);
    assert.equal(resTest.status, 200);
    const testnetSettled = vrpEvents.filter(
      (e) => e.stage === "purchase_settled" && e.mode === "simulation"
    );
    assert.equal(testnetSettled.length, 1, "le testnet doit toujours être journalisé en mode simulation");
  } finally {
    globalThis.fetch = origFetch;
    console.log = origLog;
  }
});

test("Discovery routes: VRP invisible when flag=0, discoverable across ALL existing routes when flag=1, and followable end-to-end", async () => {
  // Charge worker.mjs avec un hook ESM synchrone pour `cloudflare:workers` (et fallback `mppx` si node_modules absent).
  const { registerHooks } = await import("node:module");
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "cloudflare:workers") {
        return {
          shortCircuit: true,
          url: "data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }",
        };
      }
      if (specifier === "./payments-lab/mpp-worker-route.mjs") {
        return {
          shortCircuit: true,
          url: "data:text/javascript,export async function workerMpp() { return new Response('mpp-stub', { status: 501 }); }",
        };
      }
      return nextResolve(specifier, context);
    },
  });
  let worker;
  try {
    ({ default: worker } = await import(new URL("../worker.mjs?vrp-discovery-test=1", import.meta.url).href));
  } finally {
    hooks.deregister();
  }

  const envOff = {
    AEGI_ENABLE_MAINNET_SETTLEMENT: "1",
    AEGI_PROD_RECIPIENT: PAY_TO,
    AEGI_ENABLE_FIRST_CONTACT_VRP: "0",
    AEGI_VRP_ADMIN_KEY: ADMIN_KEY,
  };
  const envOn = {
    ...envOff,
    AEGI_ENABLE_FIRST_CONTACT_VRP: "1",
    AEGI_VRP_LIVE_MODE: "0",
  };

  const getRoutes = [
    "/",
    "/.well-known/aegi-discovery.json",
    "/catalog",
    "/openapi.json",
    "/llms.txt",
    "/.well-known/agent-card.json",
    "/.well-known/agent.json",
    "/.well-known/aegi-beacon.json",
  ];

  // 1. Flag OFF : aucune fuite VRP sur les routes de découverte existantes, /vrp/* renvoie 404
  for (const route of getRoutes) {
    const res = await worker.fetch(new Request(`${origin}${route}`, { method: "GET" }), envOff);
    assert.equal(res.status, 200, `flag=0 ${route} doit rester 200`);
    const text = await res.text();
    assert.ok(!text.includes("/vrp/first-contact"), `flag=0 ${route} ne doit pas exposer /vrp/first-contact`);
    assert.ok(!text.includes("first-contact-vrp"), `flag=0 ${route} ne doit pas exposer first-contact-vrp`);
    assert.ok(!/netrust/i.test(text), `aucune mention NETRUST sur ${route}`);
  }
  const offVrpRes = await worker.fetch(
    new Request(`${origin}/vrp/first-contact`, { method: "POST", body: "{}" }),
    envOff
  );
  assert.equal(offVrpRes.status, 404, "flag=0 /vrp/first-contact doit rester 404");

  // 2. Flag ON : TOUTES les routes de découverte existantes annoncent First Contact VRP
  const discoveredEndpoints = new Set();
  for (const route of getRoutes) {
    const res = await worker.fetch(new Request(`${origin}${route}`, { method: "GET" }), envOn);
    assert.equal(res.status, 200, `flag=1 ${route} doit renvoyer 200`);
    const text = await res.text();
    assert.ok(
      text.includes("/vrp/first-contact") || text.includes("first-contact-vrp"),
      `flag=1 ${route} doit annoncer First Contact VRP`
    );
    assert.ok(!/netrust/i.test(text), `aucune mention NETRUST sur ${route}`);
    assert.ok(!text.includes(ADMIN_KEY), `aucune fuite de clé admin sur ${route}`);

    if (route === "/" || route === "/.well-known/aegi-discovery.json") {
      const json = JSON.parse(text);
      assert.equal(json.operations.first_contact_vrp.url, "/vrp/first-contact");
      assert.equal(json.operations.first_contact_vrp.free_first_contact, true);
      assert.equal(json.operations.first_contact_vrp.payment_authorized, false);
      discoveredEndpoints.add(json.operations.first_contact_vrp.url);
    } else if (route === "/catalog") {
      const json = JSON.parse(text);
      const vrpSvc = json.services.find((s) => s.id === "aegi-intelligence/first-contact-vrp");
      assert.ok(vrpSvc, "/catalog doit lister aegi-intelligence/first-contact-vrp");
      assert.equal(vrpSvc.free_first_contact, true);
      assert.equal(vrpSvc.payment_authorized, false);
      discoveredEndpoints.add(new URL(vrpSvc.endpoint).pathname);
    } else if (route === "/openapi.json") {
      const json = JSON.parse(text);
      assert.ok(json.paths["/vrp/first-contact"]?.post, "/openapi.json doit documenter POST /vrp/first-contact");
      discoveredEndpoints.add("/vrp/first-contact");
    } else if (route === "/.well-known/agent-card.json" || route === "/.well-known/agent.json") {
      const json = JSON.parse(text);
      assert.ok(
        json.skills.some((s) => s.id === "first-contact-vrp"),
        `${route} doit exposer la skill first-contact-vrp`
      );
    } else if (route === "/.well-known/aegi-beacon.json") {
      const json = JSON.parse(text);
      assert.equal(json.discovery.first_contact_vrp, `${origin}/vrp/first-contact`);
      assert.equal(json.discovery.vrp_mcp, `${origin}/vrp/mcp`);
    }
  }

  // 3. Route MCP existante (`POST /mcp` -> `list_services`) découvre également VRP lorsque flag=1
  const mcpRes = await worker.fetch(
    new Request(`${origin}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_services", arguments: {} },
      }),
    }),
    envOn
  );
  assert.equal(mcpRes.status, 200);
  const mcpText = await mcpRes.text();
  assert.ok(mcpText.includes("aegi-intelligence/first-contact-vrp"), "/mcp list_services doit exposer VRP");

  // 4. Suivi bout-en-bout : un agent qui suit l'URL découverte `/vrp/first-contact` obtient une offre gratuite valide + jeton signé
  assert.ok(discoveredEndpoints.has("/vrp/first-contact"));
  const followRes = await worker.fetch(
    new Request(`${origin}/vrp/first-contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-VRP-Channel": "discovery_inbound" },
      body: JSON.stringify({ agent_id: "discovering-agent-01", needs: ["verification", "proof"], detail_mode: "compact" }),
    }),
    envOn
  );
  assert.equal(followRes.status, 200);
  assert.ok(followRes.headers.get("x-vrp-attribution-token")?.startsWith("vrp1."));
  const followJson = await followRes.json();
  const followSem = followJson.semantic;
  assert.equal(followSem.semantic_version, "vrp-sem/1.0");
  assert.equal(followSem.terms.payment_required_now, false);
  assert.equal(followSem.terms.purchase_obligation, false);
  assert.equal(followSem.proofs.confidential_assets_disclosed, false);
  assert.equal(followSem.consent.purchase_authorization, "none");
  assert.equal(followSem.consent.relation_accept_implies_purchase, false);
});
