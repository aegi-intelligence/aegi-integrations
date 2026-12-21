/**
 * First Contact VRP — Couche de persistance Edge (Cloudflare Durable Object SQLite & Fichier local).
 *
 * Conçue pour lever les conditions GO/NO-GO :
 * 1. Zéro nouvelle ressource Cloudflare obligatoire : les tables préfixées `vrp_*` peuvent être
 *    hébergées dans un Durable Object SQLite existant (ex. `AegiPaymentJournal`) après vérification
 *    des quotas Cloudflare du compte.
 * 2. Anti-rejeu durable avec TTL (survit aux redémarrages d'isolats).
 * 3. Révocation immédiate et persistante des consentements (`opted_out` -> blocage HTTP 410).
 * 4. Kill-Switch d'urgence persistant.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/**
 * Adaptateur pour Cloudflare Durable Objects SQLite (`ctx.storage.sql`).
 */
export class CloudflareSqliteVrpStore {
  constructor(sql) {
    this.sql = sql;
    this.initSchema();
  }

  initSchema() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS vrp_nonces (
        tenant_id TEXT NOT NULL,
        nonce TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        PRIMARY KEY (tenant_id, nonce)
      );
      CREATE TABLE IF NOT EXISTS vrp_consents (
        tenant_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        relation_state TEXT NOT NULL,
        purchase_authorization TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        reason TEXT,
        PRIMARY KEY (tenant_id, agent_id)
      );
      CREATE TABLE IF NOT EXISTS vrp_control (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vrp_audit (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        ts_unix INTEGER NOT NULL
      );
    `);
  }

  checkAndRecordNonce(tenantId, nonce, ttlSeconds = 600, nowSec = Math.floor(Date.now() / 1000)) {
    this.sql.exec("DELETE FROM vrp_nonces WHERE expires_at < ?", nowSec);
    const rows = [...this.sql.exec("SELECT 1 FROM vrp_nonces WHERE tenant_id = ? AND nonce = ?", tenantId, nonce)];
    if (rows.length > 0) return false;
    this.sql.exec(
      "INSERT INTO vrp_nonces (tenant_id, nonce, expires_at) VALUES (?, ?, ?)",
      tenantId,
      nonce,
      nowSec + ttlSeconds
    );
    return true;
  }

  revokeConsent(tenantId, agentId, reason = "agent_opt_out", nowSec = Math.floor(Date.now() / 1000)) {
    this.sql.exec(
      `INSERT OR REPLACE INTO vrp_consents
       (tenant_id, agent_id, relation_state, purchase_authorization, updated_at, reason)
       VALUES (?, ?, 'opted_out', 'none', ?, ?)`,
      tenantId,
      agentId,
      nowSec,
      reason
    );
    this.appendAudit(tenantId, "consent_revoked", { agent_id: agentId, reason }, nowSec);
  }

  isConsentRevoked(tenantId, agentId) {
    const rows = [
      ...this.sql.exec(
        "SELECT relation_state FROM vrp_consents WHERE tenant_id = ? AND agent_id = ?",
        tenantId,
        agentId
      ),
    ];
    return rows.length > 0 && rows[0].relation_state === "opted_out";
  }

  setKillSwitch(active, reason = "", nowSec = Math.floor(Date.now() / 1000)) {
    this.sql.exec(
      "INSERT OR REPLACE INTO vrp_control (key, value, updated_at) VALUES ('kill_switch', ?, ?)",
      JSON.stringify({ active: Boolean(active), reason }),
      nowSec
    );
  }

  getKillSwitch() {
    const rows = [...this.sql.exec("SELECT value FROM vrp_control WHERE key = 'kill_switch'")];
    if (rows.length === 0) return { active: false, reason: "" };
    return JSON.parse(rows[0].value);
  }

  appendAudit(tenantId, eventType, payload, nowSec = Math.floor(Date.now() / 1000)) {
    this.sql.exec(
      "INSERT INTO vrp_audit (tenant_id, event_type, payload_json, ts_unix) VALUES (?, ?, ?, ?)",
      tenantId,
      eventType,
      JSON.stringify(payload),
      nowSec
    );
  }
}

/**
 * Adaptateur en mémoire pure (zéro `node:fs`, 100 % compatible Cloudflare Workers isolat).
 */
export class MemoryVrpEdgeStore {
  constructor() {
    this.state = {
      nonces: {},
      consents: {},
      kill_switch: { active: false, reason: "" },
      audit: [],
    };
  }

  checkAndRecordNonce(tenantId, nonce, ttlSeconds = 600, nowSec = Math.floor(Date.now() / 1000)) {
    for (const [k, exp] of Object.entries(this.state.nonces)) {
      if (exp < nowSec) delete this.state.nonces[k];
    }
    const key = `${tenantId}:${nonce}`;
    if (this.state.nonces[key] !== undefined) return false;
    this.state.nonces[key] = nowSec + ttlSeconds;
    return true;
  }

  revokeConsent(tenantId, agentId, reason = "agent_opt_out", nowSec = Math.floor(Date.now() / 1000)) {
    const key = `${tenantId}:${agentId}`;
    this.state.consents[key] = {
      relation_state: "opted_out",
      purchase_authorization: "none",
      updated_at: nowSec,
      reason,
    };
    this.appendAudit(tenantId, "consent_revoked", { agent_id: agentId, reason }, nowSec);
  }

  isConsentRevoked(tenantId, agentId) {
    const key = `${tenantId}:${agentId}`;
    return this.state.consents[key]?.relation_state === "opted_out";
  }

  setKillSwitch(active, reason = "", nowSec = Math.floor(Date.now() / 1000)) {
    this.state.kill_switch = { active: Boolean(active), reason, updated_at: nowSec };
    this.appendAudit("system", "kill_switch_updated", { active: Boolean(active), reason }, nowSec);
  }

  getKillSwitch() {
    return this.state.kill_switch || { active: false, reason: "" };
  }

  appendAudit(tenantId, eventType, payload, nowSec = Math.floor(Date.now() / 1000)) {
    this.state.audit.push({
      seq: this.state.audit.length + 1,
      tenant_id: tenantId,
      event_type: eventType,
      payload,
      ts_unix: nowSec,
    });
  }
}

/**
 * Adaptateur persistant sur fichier local (même contrat que `CloudflareSqliteVrpStore`,
 * utilisable en qualification locale Node.js / staging sans aucune ressource cloud).
 */
export class FileVrpEdgeStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = {
      nonces: {},
      consents: {},
      kill_switch: { active: false, reason: "" },
      audit: [],
    };
    this.load();
  }

  load() {
    if (this.filePath && fs.existsSync(this.filePath)) {
      this.state = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
    }
  }

  save() {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), "utf8");
  }

  checkAndRecordNonce(tenantId, nonce, ttlSeconds = 600, nowSec = Math.floor(Date.now() / 1000)) {
    for (const [k, exp] of Object.entries(this.state.nonces)) {
      if (exp < nowSec) delete this.state.nonces[k];
    }
    const key = `${tenantId}:${nonce}`;
    if (this.state.nonces[key] !== undefined) return false;
    this.state.nonces[key] = nowSec + ttlSeconds;
    this.save();
    return true;
  }

  revokeConsent(tenantId, agentId, reason = "agent_opt_out", nowSec = Math.floor(Date.now() / 1000)) {
    const key = `${tenantId}:${agentId}`;
    this.state.consents[key] = {
      relation_state: "opted_out",
      purchase_authorization: "none",
      updated_at: nowSec,
      reason,
    };
    this.appendAudit(tenantId, "consent_revoked", { agent_id: agentId, reason }, nowSec);
    this.save();
  }

  isConsentRevoked(tenantId, agentId) {
    const key = `${tenantId}:${agentId}`;
    return this.state.consents[key]?.relation_state === "opted_out";
  }

  setKillSwitch(active, reason = "", nowSec = Math.floor(Date.now() / 1000)) {
    this.state.kill_switch = { active: Boolean(active), reason, updated_at: nowSec };
    this.appendAudit("system", "kill_switch_updated", { active: Boolean(active), reason }, nowSec);
    this.save();
  }

  getKillSwitch() {
    return this.state.kill_switch || { active: false, reason: "" };
  }

  appendAudit(tenantId, eventType, payload, nowSec = Math.floor(Date.now() / 1000)) {
    this.state.audit.push({
      seq: this.state.audit.length + 1,
      tenant_id: tenantId,
      event_type: eventType,
      payload,
      ts_unix: nowSec,
    });
    this.save();
  }
}

/**
 * Comparaison en temps constant pour les secrets d'administration externalisés (env).
 * Refuse systématiquement les clés absentes ou trop courtes (< 32 caractères).
 */
export function verifyExternalAdminKey(provided, expectedFromEnv) {
  if (typeof provided !== "string" || typeof expectedFromEnv !== "string") return false;
  if (expectedFromEnv.length < 32 || provided.length !== expectedFromEnv.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(expectedFromEnv, "utf8"));
}
