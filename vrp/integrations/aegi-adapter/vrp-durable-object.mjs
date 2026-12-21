/**
 * Mission P0.3 — Isolation stricte du journal de paiement x402 (`AegiPaymentJournal`)
 * et suivi commercial KPI / conversions pour First Contact VRP.
 *
 * GARANTIE D'ISOLATION :
 * - `AegiPaymentJournal` (x402-worker.mjs) utilise les instances nommées `eip155:*` et les tables
 *   financières critiques (`calls`, `iban_commitment_key`, `invoice_commitment_key`).
 * - First Contact VRP est STRICTEMENT cantonné au préfixe d'instance `vrp-pilot:` (ou à sa propre
 *   classe Durable Object `AegiVrpJournal`) et à des tables préfixées `vrp_*`.
 * - Toute tentative d'adresser un namespace `eip155:*` ou une table x402 lève une erreur immédiate.
 */

import { CloudflareSqliteVrpStore } from "./vrp-edge-store.mjs";

export const VRP_DO_NAMESPACE_PREFIX = "vrp-pilot:";
const FORBIDDEN_X402_PREFIXES = ["eip155:", "base", "optimism", "x402-payment", "calls", "iban_", "invoice_"];

/**
 * Garde dure empêchant toute collision avec le journal de paiement x402.
 */
export function assertIsolatedVrpNamespace(instanceName) {
  if (typeof instanceName !== "string" || !instanceName.startsWith(VRP_DO_NAMESPACE_PREFIX)) {
    throw new Error(
      `X402_ISOLATION_VIOLATION: l'instance VRP '${instanceName}' doit commencer par '${VRP_DO_NAMESPACE_PREFIX}'`
    );
  }
  const lower = instanceName.toLowerCase();
  for (const forbidden of FORBIDDEN_X402_PREFIXES) {
    if (lower.includes(forbidden)) {
      throw new Error(
        `X402_ISOLATION_VIOLATION: terme réservé x402 '${forbidden}' interdit dans le namespace VRP`
      );
    }
  }
  return instanceName;
}

/**
 * Classe Durable Object SQLite dédiée et totalement isolée (`AegiVrpJournal`).
 * Peut être exportée en parallèle de `AegiPaymentJournal` sans aucune dépendance ni table partagée.
 */
export class AegiVrpJournal {
  constructor(ctx) {
    this.ctx = ctx;
    this.store = new CloudflareSqliteVrpStore(ctx.storage.sql);
  }

  getStore() {
    return this.store;
  }
}

/**
 * Moteur déterministe d'indicateurs commerciaux (KPI) et d'attribution des conversions VRP.
 * Ne modifie jamais les prix ni les politiques commerciales.
 */
export class VrpMetricsTracker {
  constructor(edgeStore = null) {
    this.edgeStore = edgeStore;
    this.reset();
  }

  reset() {
    this.counters = {
      first_contacts_total: 0,
      compact_proposals_served: 0,
      detailed_expansions_served: 0,
      relations_accepted: 0,
      opt_outs_total: 0,
      replay_blocked_total: 0,
      kill_switch_halts_total: 0,
      discount_authorizations_applied: 0,
      by_protocol: {},
      conversions: [],
      conversions_by_asset: {},
      conversions_by_channel: {},
      attributed_value_by_currency: {},
      total_payload_bytes_egress: 0,
    };
  }

  recordProposalServed({ protocol, detailMode, payloadBytes, appliedDiscountBps = 0 }) {
    this.counters.first_contacts_total += 1;
    if (detailMode === "detailed") {
      this.counters.detailed_expansions_served += 1;
    } else {
      this.counters.compact_proposals_served += 1;
    }
    this.counters.by_protocol[protocol] = (this.counters.by_protocol[protocol] || 0) + 1;
    this.counters.total_payload_bytes_egress += Number(payloadBytes || 0);
    if (appliedDiscountBps > 0) {
      this.counters.discount_authorizations_applied += 1;
    }
  }

  recordRelationAccepted(tenantId, agentId) {
    this.counters.relations_accepted += 1;
    this.edgeStore?.appendAudit(tenantId, "kpi_relation_accepted", {
      agent_id: agentId,
      purchase_authorization: "none",
    });
  }

  recordOptOut() {
    this.counters.opt_outs_total += 1;
  }

  recordReplayBlocked() {
    this.counters.replay_blocked_total += 1;
  }

  recordKillSwitchHalt() {
    this.counters.kill_switch_halts_total += 1;
  }

  /**
   * Enregistre une conversion attribuable au VRP (toujours marquée `simulation_only` tant qu'aucun
   * encaissement réel n'est activé).
   */
  recordConversion({
    tenantId,
    agentId,
    assetId,
    channel,
    protocol,
    currency,
    valueMinor,
    proposalFingerprint,
    simulationOnly = true,
  }) {
    const rec = {
      attribution_id: `conv-${this.counters.conversions.length + 1}`,
      tenant_id: tenantId,
      agent_id: agentId,
      asset_id: assetId,
      channel,
      protocol,
      currency,
      value_minor: Number(valueMinor || 0),
      proposal_fingerprint: proposalFingerprint || "",
      simulation_only: Boolean(simulationOnly),
      ts_unix: Math.floor(Date.now() / 1000),
    };
    this.counters.conversions.push(rec);
    this.counters.conversions_by_asset[assetId] =
      (this.counters.conversions_by_asset[assetId] || 0) + 1;
    this.counters.conversions_by_channel[channel] =
      (this.counters.conversions_by_channel[channel] || 0) + 1;
    this.counters.attributed_value_by_currency[currency] =
      (this.counters.attributed_value_by_currency[currency] || 0) + rec.value_minor;

    this.edgeStore?.appendAudit(tenantId, "kpi_conversion_attributed", rec);
    return rec;
  }

  snapshot(maxOptOutRateBps = 1500) {
    const total = this.counters.first_contacts_total;
    const expansionRateBps =
      total === 0 ? 0 : Math.floor((this.counters.detailed_expansions_served * 10_000) / total);
    const relationRateBps =
      total === 0 ? 0 : Math.floor((this.counters.relations_accepted * 10_000) / total);
    const optOutRateBps =
      total === 0 ? 0 : Math.floor((this.counters.opt_outs_total * 10_000) / total);
    const conversionRateBps =
      total === 0 ? 0 : Math.floor((this.counters.conversions.length * 10_000) / total);

    return {
      schema_version: "vrp-kpi/1.0",
      first_contacts_total: total,
      compact_proposals_served: this.counters.compact_proposals_served,
      detailed_expansions_served: this.counters.detailed_expansions_served,
      expansion_rate_bps: expansionRateBps,
      relations_accepted: this.counters.relations_accepted,
      relation_acceptance_rate_bps: relationRateBps,
      opt_outs_total: this.counters.opt_outs_total,
      opt_out_rate_bps: optOutRateBps,
      risk_circuit_breaker_tripped: optOutRateBps > maxOptOutRateBps,
      replay_blocked_total: this.counters.replay_blocked_total,
      kill_switch_halts_total: this.counters.kill_switch_halts_total,
      discount_authorizations_applied: this.counters.discount_authorizations_applied,
      attributed_conversions_count: this.counters.conversions.length,
      conversion_rate_bps: conversionRateBps,
      conversions_by_asset: this.counters.conversions_by_asset,
      conversions_by_channel: this.counters.conversions_by_channel,
      attributed_value_by_currency: this.counters.attributed_value_by_currency,
      by_protocol: this.counters.by_protocol,
      total_payload_bytes_egress: this.counters.total_payload_bytes_egress,
      estimated_extra_cloudflare_cost_eur: 0,
    };
  }
}
