/**
 * AEGI Integrations — Plugin non invasif First Contact VRP (Mission P0.3 + Observabilité `vrp_stage`).
 *
 * - Instrumentation structurée `vrp_stage` pour Cloudflare Observability (10 étapes canoniques,
 *   zéro secret, zéro signature brute, zéro donnée confidentielle).
 * - Isolation stricte du journal de paiement x402 (`vrp-pilot:` uniquement, zéro accès à `eip155:*`).
 * - Persistance Edge durable, révocation consentement (410), Passport consenti, anti-rejeu (409),
 *   Kill-Switch (403/503) et KPI temps réel (`GET /vrp/admin/metrics`).
 */

import { WasmVrpBridge } from "../../js/vrp_bridge.mjs";
import { MemoryVrpEdgeStore, verifyExternalAdminKey } from "./vrp-edge-store.mjs";
import { assertIsolatedVrpNamespace, VrpMetricsTracker } from "./vrp-durable-object.mjs";
import {
  createJourneyId,
  emitVrpStage,
  issueVrpAttributionToken,
} from "./vrp-observability.mjs";

export const VRP_PREFIX = "/vrp";
const MAX_BODY_BYTES = 16_384;
const JOURNAL_ONLY_LIVE_STAGES = new Set([
  "purchase_signature_received",
  "purchase_settled",
  "repeat_purchase",
]);

export class AegiVrpWorkerPlugin {
  constructor(
    wasmBridge,
    tenantId = "aegi",
    edgeStore = null,
    namespace = "vrp-pilot:v1:aegi",
    logSink = (line) => console.log(line)
  ) {
    this.namespace = assertIsolatedVrpNamespace(namespace);
    this.bridge = wasmBridge;
    this.tenantId = tenantId;
    this.store = edgeStore || new MemoryVrpEdgeStore();
    this.metrics = new VrpMetricsTracker(this.store);
    this.logSink = logSink;
    this.settledCountByAgent = new Map();
  }

  static async create(
    wasmBytes,
    tenantConfigJson,
    edgeStore = null,
    namespace = "vrp-pilot:v1:aegi",
    logSink = (line) => console.log(line)
  ) {
    const parsed =
      typeof tenantConfigJson === "string" ? JSON.parse(tenantConfigJson) : tenantConfigJson;
    const tenantId = parsed?.identity?.tenant_id || "aegi";
    const bridge = await WasmVrpBridge.fromBytes(wasmBytes, tenantConfigJson);
    return new AegiVrpWorkerPlugin(bridge, tenantId, edgeStore, namespace, logSink);
  }

  resolveMode(env, explicitSimulation = false) {
    if (explicitSimulation) return "simulation";
    return env?.AEGI_VRP_LIVE_MODE === "1" ? "live" : "simulation";
  }

  emitStage(env, fields, explicitSimulation = false) {
    return emitVrpStage(
      {
        tenant_id: this.tenantId,
        mode: this.resolveMode(env, explicitSimulation),
        ...fields,
      },
      this.logSink
    );
  }

  async handleFetch(request, env = { AEGI_ENABLE_FIRST_CONTACT_VRP: "1" }) {
    if (env?.AEGI_ENABLE_FIRST_CONTACT_VRP !== "1") {
      return null;
    }

    const url = new URL(request.url);
    if (!url.pathname.startsWith(VRP_PREFIX)) {
      return null;
    }

    const subPath = url.pathname.slice(VRP_PREFIX.length) || "/";
    const headerJourneyId = request.headers.get("x-vrp-journey-id");
    const headerChannel = request.headers.get("x-vrp-channel") || "inbound_api";

    // --- Routes d'administration protégées par clé externalisée ---
    if (subPath === "/admin/kill-switch" && request.method === "POST") {
      if (!verifyExternalAdminKey(request.headers.get("x-vrp-admin-key"), env?.AEGI_VRP_ADMIN_KEY)) {
        return jsonReply({ ok: false, error: "UNAUTHORIZED_ADMIN_KEY" }, 403);
      }
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;
      const active = Boolean(body.data?.active);
      const reason = String(body.data?.reason || "operator_action");
      this.store.setKillSwitch(active, reason);
      return jsonReply(
        { ok: true, namespace: this.namespace, kill_switch: this.store.getKillSwitch() },
        200
      );
    }

    if (subPath === "/admin/metrics" && request.method === "GET") {
      if (!verifyExternalAdminKey(request.headers.get("x-vrp-admin-key"), env?.AEGI_VRP_ADMIN_KEY)) {
        return jsonReply({ ok: false, error: "UNAUTHORIZED_ADMIN_KEY" }, 403);
      }
      return jsonReply(
        {
          ok: true,
          namespace: this.namespace,
          x402_journal_isolated: true,
          kill_switch: this.store.getKillSwitch(),
          metrics: this.metrics.snapshot(),
        },
        200
      );
    }

    // Émission explicite d'une étape du tunnel (`prospect_discovered`, `prospect_qualified`,
    // `integration_confirmed`, `purchase_signature_received`, `purchase_settled`, `repeat_purchase`).
    // Jamais de signature brute ni de secret journalisé : liste blanche stricte dans `emitVrpStage`.
    if (subPath === "/admin/stage" && request.method === "POST") {
      if (!verifyExternalAdminKey(request.headers.get("x-vrp-admin-key"), env?.AEGI_VRP_ADMIN_KEY)) {
        return jsonReply({ ok: false, error: "UNAUTHORIZED_ADMIN_KEY" }, 403);
      }
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;
      const d = body.data || {};
      const explicitSim = d.simulation_only === true || d.mode === "simulation";
      const resolvedMode = this.resolveMode(env, explicitSim);
      // Option B : en mode live, les étapes d'achat proviennent EXCLUSIVEMENT d'AegiPaymentJournal.
      if (resolvedMode === "live" && JOURNAL_ONLY_LIVE_STAGES.has(String(d.stage || ""))) {
        return jsonReply(
          { ok: false, error: "LIVE_PURCHASE_MUST_ORIGINATE_FROM_PAYMENT_JOURNAL" },
          403
        );
      }
      const journeyId = createJourneyId(
        this.tenantId,
        d.agent_id || "unknown",
        d.journey_id || headerJourneyId
      );
      try {
        const rec = this.emitStage(
          env,
          {
            stage: d.stage,
            journey_id: journeyId,
            protocol: d.protocol || "http",
            channel: d.channel || headerChannel,
            asset_id: d.asset_id,
            entity_kind: d.entity_kind,
            confidence_bps: d.confidence_bps,
            currency: d.currency,
            value_minor: d.value_minor,
          },
          explicitSim
        );
        return jsonReply({ ok: true, logged_event: rec }, 200);
      } catch (err) {
        return jsonReply({ ok: false, error: String(err.message || err) }, 400);
      }
    }

    if (subPath === "/admin/conversion" && request.method === "POST") {
      if (!verifyExternalAdminKey(request.headers.get("x-vrp-admin-key"), env?.AEGI_VRP_ADMIN_KEY)) {
        return jsonReply({ ok: false, error: "UNAUTHORIZED_ADMIN_KEY" }, 403);
      }
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;
      const d = body.data || {};
      const agentId = String(d.agent_id || "");
      const simOnly = d.simulation_only !== false;
      // Option B : interdiction stricte de déclarer manuellement un règlement live !
      if (this.resolveMode(env, simOnly) === "live") {
        return jsonReply(
          { ok: false, error: "LIVE_PURCHASE_MUST_ORIGINATE_FROM_PAYMENT_JOURNAL" },
          403
        );
      }
      const rec = this.metrics.recordConversion({
        tenantId: this.tenantId,
        agentId,
        assetId: String(d.asset_id || ""),
        channel: String(d.channel || headerChannel),
        protocol: String(d.protocol || "http"),
        currency: String(d.currency || "USD"),
        valueMinor: Number(d.value_minor || 0),
        proposalFingerprint: String(d.proposal_fingerprint || ""),
        simulationOnly: simOnly,
      });

      const prevCount = this.settledCountByAgent.get(agentId) || 0;
      const nextCount = prevCount + 1;
      this.settledCountByAgent.set(agentId, nextCount);
      const stage = nextCount === 1 ? "purchase_settled" : "repeat_purchase";
      const journeyId = createJourneyId(this.tenantId, agentId, d.journey_id || headerJourneyId);

      const obs = this.emitStage(
        env,
        {
          stage,
          journey_id: journeyId,
          protocol: d.protocol || "http",
          channel: d.channel || headerChannel,
          asset_id: d.asset_id,
          currency: d.currency || "USD",
          value_minor: Number(d.value_minor || 0),
        },
        simOnly
      );

      return jsonReply({ ok: true, attribution: rec, logged_event: obs }, 200);
    }

    // --- Routes de consentement & Passport ---
    if (subPath === "/consent/revoke" && request.method === "POST") {
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;
      const agentId = String(body.data?.agent_id || "").trim();
      if (!agentId || agentId.length > 128) {
        return jsonReply({ ok: false, error: "INVALID_AGENT_ID" }, 400);
      }
      const reason = String(body.data?.reason || "agent_requested_opt_out");
      this.store.revokeConsent(this.tenantId, agentId, reason);
      this.metrics.recordOptOut();
      return jsonReply(
        {
          ok: true,
          agent_id: agentId,
          relation_state: "opted_out",
          purchase_authorization: "none",
          future_contact_blocked: true,
        },
        200
      );
    }

    if (subPath === "/consent/accept-relation" && request.method === "POST") {
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;
      const agentId = String(body.data?.agent_id || "").trim();
      if (!agentId || agentId.length > 128) {
        return jsonReply({ ok: false, error: "INVALID_AGENT_ID" }, 400);
      }
      if (this.store.isConsentRevoked(this.tenantId, agentId)) {
        return jsonReply({ ok: false, error: "CONSENT_REVOKED_OPT_OUT" }, 410);
      }
      this.metrics.recordRelationAccepted(this.tenantId, agentId);
      const journeyId = createJourneyId(
        this.tenantId,
        agentId,
        body.data?.journey_id || headerJourneyId
      );
      this.emitStage(env, {
        stage: "relation_accepted",
        journey_id: journeyId,
        protocol: body.data?.protocol || "http",
        channel: body.data?.channel || headerChannel,
      });
      return jsonReply(
        {
          ok: true,
          agent_id: agentId,
          journey_id: journeyId,
          relation_state: "relation_accepted",
          purchase_authorization: "none",
          relation_accept_implies_purchase: false,
        },
        200
      );
    }

    if (subPath === "/passport/create" && request.method === "POST") {
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;
      const agentId = String(body.data?.agent_id || "").trim();
      if (!agentId || agentId.length > 128) {
        return jsonReply({ ok: false, error: "INVALID_AGENT_ID" }, 400);
      }
      if (this.store.isConsentRevoked(this.tenantId, agentId)) {
        return jsonReply({ ok: false, error: "CONSENT_REVOKED_OPT_OUT" }, 410);
      }
      if (body.data?.explicit_consent !== true) {
        return jsonReply({ ok: false, error: "EXPLICIT_CONSENT_REQUIRED_FOR_PASSPORT" }, 400);
      }
      const journeyId = createJourneyId(
        this.tenantId,
        agentId,
        body.data?.journey_id || headerJourneyId
      );
      const passportId = `psp_${journeyId.replace(/^jrn_/, "")}`;
      this.store.appendAudit(this.tenantId, "passport_created", {
        passport_id: passportId,
        journey_id: journeyId,
        purchase_authorization: "none",
      });
      this.emitStage(env, {
        stage: "passport_created",
        journey_id: journeyId,
        protocol: body.data?.protocol || "http",
        channel: body.data?.channel || headerChannel,
      });
      return jsonReply(
        {
          ok: true,
          passport_id: passportId,
          journey_id: journeyId,
          loyalty_enrolled: true,
          applied_discount_bps: 0,
          discount_authorization_required: true,
          purchase_authorization: "none",
        },
        200
      );
    }

    // --- Vérification Kill-Switch ---
    const ks = this.store.getKillSwitch();
    if (ks.active) {
      this.metrics.recordKillSwitchHalt();
      return jsonReply({ ok: false, error: "VRP_KILL_SWITCH_ACTIVE", reason: ks.reason }, 503);
    }

    // --- Contrôle anti-rejeu durable ---
    const nonce = request.headers.get("x-vrp-nonce");
    if (nonce) {
      if (nonce.length > 128 || !this.store.checkAndRecordNonce(this.tenantId, nonce, 600)) {
        this.metrics.recordReplayBlocked();
        return jsonReply({ ok: false, error: "REPLAY_NONCE_DETECTED" }, 409);
      }
    }

    const headersObj = {};
    for (const [k, v] of request.headers.entries()) {
      headersObj[k.toLowerCase()] = v;
    }

    if (subPath === "/mcp" && request.method === "DELETE") {
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }
    if (subPath === "/mcp" && request.method === "GET") {
      return new Response(null, {
        status: 405,
        headers: { Allow: "POST, DELETE", "Cache-Control": "no-store" },
      });
    }

    let payload = {};
    if (request.method === "POST") {
      const parsedBody = await parseJsonBody(request);
      if (!parsedBody.ok) return parsedBody.response;
      payload = parsedBody.data;
    }

    if (subPath === "/mcp" && payload && payload.jsonrpc === "2.0" && payload.id === undefined) {
      return new Response(null, { status: 202, headers: { "Cache-Control": "no-store" } });
    }

    const candidateAgentId =
      payload?.agent_id ||
      payload?.params?.arguments?.agent_id ||
      payload?.input?.agent_id ||
      null;
    if (candidateAgentId && this.store.isConsentRevoked(this.tenantId, String(candidateAgentId))) {
      return jsonReply(
        {
          ok: false,
          error: "CONSENT_REVOKED_OPT_OUT",
          agent_id: String(candidateAgentId),
          relation_state: "opted_out",
          purchase_authorization: "none",
        },
        410
      );
    }

    let protocol = "http";
    if (subPath === "/mcp") {
      protocol = "mcp";
    } else if (subPath === "/.well-known/agent-card.json") {
      protocol = "a2a";
      payload = { action: "agent_card" };
    } else if (subPath === "/a2a") {
      protocol = "a2a";
    } else if (subPath === "/x402") {
      protocol = "x402";
    } else if (subPath === "/mpp") {
      protocol = "mpp";
    } else if (subPath === "/first-contact") {
      protocol = "http";
      if (url.searchParams.get("detail") === "detailed" && !payload.detail_mode) {
        payload.detail_mode = "detailed";
      }
    } else {
      return jsonReply({ ok: false, error: "VRP_ROUTE_NOT_FOUND" }, 404);
    }

    const out = this.bridge.dispatch(protocol, payload, headersObj);
    if (!out.ok) {
      return jsonReply(out, 400);
    }

    const respText = JSON.stringify(out.response.payload);
    const journeyId = createJourneyId(
      this.tenantId,
      candidateAgentId || "anonymous-agent",
      headerJourneyId
    );
    const sem =
      out.response.payload?.semantic ||
      out.response.payload?.result?.structuredContent ||
      out.response.payload?.artifacts?.[0]?.parts?.[0] ||
      null;

    if (sem && sem.semantic_version === "vrp-sem/1.0") {
      const topAssetId = sem.offers?.top_recommendations?.[0]?.id || null;
      this.metrics.recordProposalServed({
        protocol,
        detailMode: sem.detail_mode || "compact",
        payloadBytes: respText.length,
        appliedDiscountBps: sem.terms?.applied_discount_bps || 0,
      });
      this.emitStage(env, {
        stage: "contact_established",
        journey_id: journeyId,
        protocol,
        channel: headerChannel,
        http_status: out.response.status_code || 200,
      });
      this.emitStage(env, {
        stage: "offer_presented",
        journey_id: journeyId,
        protocol,
        channel: headerChannel,
        asset_id: topAssetId,
        detail_mode: sem.detail_mode || "compact",
        http_status: out.response.status_code || 200,
      });
    }

    const respHeaders = new Headers({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-VRP-Isolated-Namespace": this.namespace,
      "X-VRP-Journey-Id": journeyId,
      ...(out.response.headers || {}),
    });

    if (sem && sem.semantic_version === "vrp-sem/1.0") {
      const attrToken = issueVrpAttributionToken(journeyId, headerChannel, env);
      if (attrToken) {
        respHeaders.set("X-VRP-Attribution-Token", attrToken);
      }
    }

    if (subPath === "/mcp" && payload?.method === "initialize") {
      respHeaders.set("Mcp-Session-Id", `vrp-session-${Date.now()}`);
    }

    return new Response(respText, {
      status: out.response.status_code || 200,
      headers: respHeaders,
    });
  }
}

async function parseJsonBody(request) {
  const rawText = await request.text();
  if (rawText.length > MAX_BODY_BYTES) {
    return { ok: false, response: jsonReply({ ok: false, error: "BODY_TOO_LARGE" }, 413) };
  }
  if (rawText.trim().length === 0) {
    return { ok: true, data: {} };
  }
  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return { ok: false, response: jsonReply({ ok: false, error: "INVALID_JSON" }, 400) };
  }
}

function jsonReply(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
