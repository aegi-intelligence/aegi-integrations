import { object, identifier, digest, time, uint, verdict } from "./common.mjs";

const MAX_SEQUENCE = (1n << 64n) - 1n;
const parts = ["tenant", "source", "entity", "projection", "epoch"];
const scope = x => object(x) && parts.every(k => identifier(x[k]));
const sameScope = (a,b) => parts.every(k => a[k] === b[k]);
const revision = x => typeof x === "string" && x.length > 0 && x.length <= 256 &&
  /^[\x21-\x7e]+$/.test(x) && !x.startsWith("W/");
const d = (status, reason, extra) => verdict("transport", status, reason, extra);

// The integrating host must authenticate the producer and derive these fields
// from its authoritative snapshot and the actual immutable candidate. Neither
// argument is a raw user request. A snapshot is complete within its projection.
// Epoch changes, deltas and cross-source ordering require separate reconciliation.
// A PASS is advisory and MUST be followed by atomic conditional commit at target.
export function transportGuard(authenticatedSnapshot, trustedTargetState, nowMs) {
  try {
    const c = authenticatedSnapshot, s = trustedTargetState;
    if (!object(c) || !object(s) || !scope(c.scope) || !scope(s.scope) ||
        c.mode !== "snapshot" || s.mode !== "snapshot" ||
        !uint(c.sequence, MAX_SEQUENCE) || !uint(s.sequence, MAX_SEQUENCE) ||
        !digest(c.contentDigest) || !digest(s.contentDigest) ||
        !revision(c.expectedRevision) || !revision(s.targetRevision) ||
        !time(nowMs) || !time(s.validUntilMs))
      return d("INCOMPLETE", "invalid_or_unavailable_input");
    if (!sameScope(c.scope, s.scope))
      return d("INCOMPLETE", "incomparable_scope_or_epoch");
    if (nowMs >= s.validUntilMs) return d("INCOMPLETE", "stale_target_reference");
    const incoming = BigInt(c.sequence), current = BigInt(s.sequence);
    if (incoming < current) return d("FAIL", "stale_snapshot");
    if (incoming === current)
      return c.contentDigest === s.contentDigest
        ? d("NOOP", "identical_version_and_content")
        : d("FAIL", "same_version_content_conflict");
    if (c.expectedRevision !== s.targetRevision)
      return d("RECHECK", "target_revision_changed");
    return d("PASS", "atomic_target_commit_required", {
      expected_revision: s.targetRevision, snapshot_sequence: c.sequence,
      content_digest: c.contentDigest
    });
  } catch {
    return d("INCOMPLETE", "invalid_or_unavailable_input");
  }
}
