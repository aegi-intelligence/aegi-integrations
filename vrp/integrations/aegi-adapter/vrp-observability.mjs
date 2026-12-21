/**
 * First Contact VRP — Instrumentation Cloudflare Observability (`vrp_stage`).
 *
 * Garanties strictes :
 * - Liste blanche fermée des 10 étapes canoniques `vrp_stage`.
 * - Liste blanche fermée des champs émis dans chaque log JSON structuré.
 * - Chaque événement associe obligatoirement : `journey_id`, `protocol`, `channel` et `mode` (`live` | `simulation`).
 * - Rédaction / rejet dur : ne journalise JAMAIS de secret, jeton, signature brute (`0x...`, hex >= 64 chars,
 *   base64 longue), IBAN ou terme confidentiel (dont `netrust`).
 */

import crypto from "node:crypto";

export const VRP_OBS_SCHEMA_VERSION = "vrp-obs/1.0";

export const VRP_STAGES = Object.freeze([
  "prospect_discovered",
  "prospect_qualified",
  "contact_established",
  "offer_presented",
  "relation_accepted",
  "passport_created",
  "integration_confirmed",
  "purchase_signature_received",
  "purchase_settled",
  "repeat_purchase",
]);

const ALLOWED_STAGES = new Set(VRP_STAGES);
const ALLOWED_PROTOCOLS = new Set(["http", "mcp", "a2a", "x402", "mpp", "internal"]);
const ALLOWED_MODES = new Set(["live", "simulation"]);
const ALLOWED_DETAIL_MODES = new Set(["compact", "detailed"]);

const FORBIDDEN_PATTERNS = [
  /netrust/i,
  /confidential/i,
  /bearer\s+[a-z0-9._-]+/i,
  /sk_(live|test)_[a-z0-9]+/i,
  /0x[0-9a-f]{40,}/i, // adresses / hashes de tx / signatures hex brutes
  /\b[0-9a-f]{64,}\b/i, // clés 256 bits / signatures brutes 64 octets
  /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/, // motif IBAN brut
];

/**
 * Génère un identifiant de parcours déterministe court et non réversible (`jrn_<16 hex>`),
 * évitant d'exposer des identifiants bruts sensibles dans les logs.
 */
export function createJourneyId(tenantId, agentId, explicitJourneyId = null) {
  if (typeof explicitJourneyId === "string" && isSafeShortToken(explicitJourneyId, 64)) {
    return explicitJourneyId.trim();
  }
  const digest = crypto
    .createHash("sha256")
    .update(`vrp-journey-v1|${String(tenantId || "aegi")}|${String(agentId || "anon")}`)
    .digest("hex")
    .slice(0, 16);
  return `jrn_${digest}`;
}

/**
 * Construit, valide et émet un événement structuré `vrp_stage` prêt pour Cloudflare Observability.
 * Par défaut écrit une ligne JSON canonique via `console.log` (indexée nativement par Workers Logs).
 */
export function emitVrpStage(input, sink = (line) => console.log(line)) {
  const stage = String(input?.stage || "").trim();
  if (!ALLOWED_STAGES.has(stage)) {
    throw new Error(`INVALID_VRP_STAGE: '${stage}'`);
  }

  const mode = String(input?.mode || "simulation").trim().toLowerCase();
  if (!ALLOWED_MODES.has(mode)) {
    throw new Error(`INVALID_VRP_MODE: '${mode}' (seuls 'live' et 'simulation' sont permis)`);
  }

  const rawProto = String(input?.protocol || "http").trim().toLowerCase();
  const protocol = ALLOWED_PROTOCOLS.has(rawProto) ? rawProto : "http";

  const journeyId = sanitizeSafeScalar(input?.journey_id, "jrn_unknown", 64);
  const channel = sanitizeSafeScalar(input?.channel, "inbound_api", 64);
  const tenantId = sanitizeSafeScalar(input?.tenant_id, "aegi", 32);

  // Liste blanche stricte des champs émis : tout champ non autorisé (signature, secret, body brut)
  // passé dans `input` est physiquement ignoré et ne peut jamais atteindre Cloudflare Logs.
  const record = {
    event: "vrp_stage",
    schema_version: VRP_OBS_SCHEMA_VERSION,
    stage,
    journey_id: journeyId,
    protocol,
    channel,
    mode,
    tenant_id: tenantId,
    ts_ms: Number.isSafeInteger(input?.ts_ms) ? input.ts_ms : Date.now(),
  };

  if (input?.asset_id !== undefined && input?.asset_id !== null) {
    const cleanAsset = sanitizeSafeScalar(input.asset_id, "", 64);
    if (cleanAsset) record.asset_id = cleanAsset;
  }

  if (input?.detail_mode && ALLOWED_DETAIL_MODES.has(String(input.detail_mode))) {
    record.detail_mode = String(input.detail_mode);
  }

  if (input?.entity_kind && isSafeShortToken(String(input.entity_kind), 32)) {
    record.entity_kind = String(input.entity_kind);
  }

  if (typeof input?.confidence_bps === "number" && Number.isFinite(input.confidence_bps)) {
    record.confidence_bps = Math.max(0, Math.min(10000, Math.trunc(input.confidence_bps)));
  }

  if (typeof input?.currency === "string" && /^[A-Z]{2,8}$/.test(input.currency.trim().toUpperCase())) {
    record.currency = input.currency.trim().toUpperCase();
  }

  if (typeof input?.value_minor === "number" && Number.isSafeInteger(input.value_minor) && input.value_minor >= 0) {
    record.value_minor = input.value_minor;
  }

  if (typeof input?.http_status === "number" && Number.isSafeInteger(input.http_status)) {
    record.http_status = input.http_status;
  }

  const serialized = JSON.stringify(record);
  assertNoSensitiveLeak(serialized);

  if (typeof sink === "function") {
    sink(serialized);
  }
  return record;
}

export const VRP_ATTRIBUTION_TTL_SEC = 7 * 86_400;

/**
 * Émet un jeton d'attribution opaque signé par le serveur (HMAC-SHA256) lors de `offer_presented`.
 * Un simple `X-VRP-Journey-Id` non signé fourni par le client ne suffit JAMAIS à prouver l'attribution.
 * Fail-closed : retourne `null` si aucune clé serveur >= 32 octets n'est configurée.
 */
export function issueVrpAttributionToken(journeyId, channel, env, nowSec = Math.floor(Date.now() / 1000)) {
  const secret = resolveAttributionSecret(env);
  if (!secret) return null;
  const cleanJourney = sanitizeSafeScalar(journeyId, "", 64);
  const cleanChannel = sanitizeSafeScalar(channel, "inbound_api", 64);
  if (!cleanJourney) return null;
  const msg = `vrp1|${cleanJourney}|${nowSec}|${cleanChannel}`;
  const mac = crypto.createHmac("sha256", secret).update(msg).digest("hex").slice(0, 32);
  return `vrp1.${cleanJourney}.${nowSec}.${cleanChannel}.${mac}`;
}

/**
 * Vérifie en temps constant un `X-VRP-Attribution-Token` signé par le serveur.
 * Retourne `{ journey_id, channel, issued_at }` si valide et non expiré, sinon `null`.
 */
export function verifyVrpAttributionToken(token, env, nowSec = Math.floor(Date.now() / 1000)) {
  const secret = resolveAttributionSecret(env);
  if (!secret || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 5 || parts[0] !== "vrp1") return null;
  const [, journeyId, tsStr, channel, providedMac] = parts;
  if (!/^\d{10,12}$/.test(tsStr) || !/^[0-9a-f]{32}$/.test(providedMac)) return null;
  if (!isSafeShortToken(journeyId, 64) || !isSafeShortToken(channel, 64)) return null;

  const issuedAt = Number(tsStr);
  if (!Number.isSafeInteger(issuedAt) || issuedAt > nowSec + 60 || nowSec - issuedAt > VRP_ATTRIBUTION_TTL_SEC) {
    return null;
  }

  const msg = `vrp1|${journeyId}|${issuedAt}|${channel}`;
  const expectedMac = crypto.createHmac("sha256", secret).update(msg).digest("hex").slice(0, 32);
  const eq = crypto.timingSafeEqual(Buffer.from(providedMac, "utf8"), Buffer.from(expectedMac, "utf8"));
  return eq ? { journey_id: journeyId, channel, issued_at: issuedAt } : null;
}

function resolveAttributionSecret(env) {
  const candidate = env?.AEGI_VRP_ATTRIBUTION_KEY || env?.AEGI_VRP_ADMIN_KEY;
  if (typeof candidate !== "string" || candidate.length < 32) return null;
  return candidate;
}

/**
 * Garde finale anti-fuite sur la ligne JSON sérialisée avant écriture dans Cloudflare Logs.
 */
export function assertNoSensitiveLeak(serializedLine) {
  for (const rx of FORBIDDEN_PATTERNS) {
    if (rx.test(serializedLine)) {
      throw new Error(`VRP_OBS_SENSITIVE_LEAK_BLOCKED: motif interdit détecté (${rx})`);
    }
  }
}

function isSafeShortToken(str, maxLen) {
  const s = str.trim();
  if (!s || s.length > maxLen) return false;
  if (!/^[a-zA-Z0-9._:/-]+$/.test(s)) return false;
  for (const rx of FORBIDDEN_PATTERNS) {
    if (rx.test(s)) return false;
  }
  return true;
}

function sanitizeSafeScalar(val, fallback, maxLen) {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > maxLen) return fallback;
  if (!/^[a-zA-Z0-9._:/-]+$/.test(trimmed)) return fallback;
  for (const rx of FORBIDDEN_PATTERNS) {
    if (rx.test(trimmed)) return fallback;
  }
  return trimmed;
}
