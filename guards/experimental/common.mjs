// Experimental, local-only primitives. No network, signing or financial side effects.
export const VERSION = "0.1.0-experimental";
export const object = x => x !== null && typeof x === "object" && !Array.isArray(x);
export const identifier = x => typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(x);
export const digest = x => typeof x === "string" && /^sha256:[a-f0-9]{64}$/.test(x);
export const time = x => Number.isSafeInteger(x) && x >= 0;
export const uint = (x, max = (1n << 256n) - 1n) =>
  typeof x === "string" && /^(0|[1-9][0-9]{0,77})$/.test(x) && BigInt(x) <= max;
export const hex = (x, bytes) =>
  typeof x === "string" && x.length === 2 + bytes * 2 && /^0x[0-9a-f]+$/i.test(x);
export const address = x => hex(x, 20) && !/^0x0{40}$/i.test(x);
export const hash = x => hex(x, 32);
export const quantity = x =>
  typeof x === "string" && /^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i.test(x);
export const sameHex = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
export const addressTopic = a => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
export const verdict = (guard, status, reason, extra = {}) => Object.freeze({
  ...extra, version: VERSION, guard, status, reason,
  advisory_only: true, execution_authorized: false,
  payment_authorized: false, refund_authorized: false
});

// Hash exact immutable bytes; canonicalize the message outside this module.
// Never trust a digest provided by an unauthenticated remote caller.
export async function sha256Bytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > 1_048_576)
    throw new TypeError("expected bounded Uint8Array");
  const hashBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "sha256:" + Array.from(hashBytes, b => b.toString(16).padStart(2, "0")).join("");
}
