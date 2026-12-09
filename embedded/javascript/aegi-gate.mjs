// Experimental hosted integrity gate. Importing this module performs no I/O.
const ENDPOINT = 'https://api.apify.com/v2/acts/aegi-intelligence~aegi-data-integrity-checker/run-sync-get-dataset-items';
export class ValidationBlocked extends Error {}

async function hostedTransport(payload, token, timeoutMs) {
  const response = await fetch(ENDPOINT, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok || !response.body) throw new ValidationBlocked('Hosted validation unavailable');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) throw new ValidationBlocked('Oversized response');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// The caller controls policy, permission to disclose fields, and billing opt-in.
// This prototype accepts flat scalar records only. Business authorization is separate.
export async function executeValidated(action, record, {
  requiredFields, fieldTypes, allowPaidCall = false, token = process.env.APIFY_TOKEN,
  timeoutMs = 10000, transport = hostedTransport,
} = {}) {
  if (allowPaidCall !== true) throw new ValidationBlocked('Paid call not enabled');
  if (typeof action !== 'function' || !record || Object.getPrototypeOf(record) !== Object.prototype ||
      !fieldTypes || Object.getPrototypeOf(fieldTypes) !== Object.prototype ||
      !Array.isArray(requiredFields) || !requiredFields.length ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000 ||
      typeof transport !== 'function') throw new ValidationBlocked('Invalid input or policy');
  const types = Object.entries(fieldTypes);
  if (!types.length || types.some(([k, t]) => !k || !['string', 'number', 'boolean'].includes(t)) ||
      requiredFields.some(k => typeof k !== 'string' || !Object.hasOwn(fieldTypes, k) || !Object.hasOwn(record, k))) {
    throw new ValidationBlocked('Invalid required fields');
  }
  const entries = Object.entries(record);
  if (entries.some(([k, v]) => !Object.hasOwn(fieldTypes, k) || typeof v !== fieldTypes[k] ||
      (typeof v === 'number' && !Number.isFinite(v)) || (typeof v === 'string' && !v.trim()))) {
    throw new ValidationBlocked('Invalid or non-allowlisted field');
  }
  const snapshot = Object.freeze(Object.fromEntries(entries));
  if (transport === hostedTransport && (typeof token !== 'string' || !token.trim())) {
    throw new ValidationBlocked('Missing credential');
  }
  const payload = { records: [{ ...snapshot }], requiredFields: [...requiredFields], strictMode: false,
    options: { allowEmptyStrings: false, fieldTypes: { ...fieldTypes } } };
  let results;
  try { results = await transport(payload, token, timeoutMs); }
  catch { throw new ValidationBlocked('Validation unavailable'); }
  if (!Array.isArray(results) || results.length !== 1 || results[0]?.index !== 0 ||
      results[0]?.status !== 'PASS' || !Array.isArray(results[0]?.issues) || results[0].issues.length !== 0) {
    throw new ValidationBlocked('Validation failed or incomplete');
  }
  return action(snapshot);
}
