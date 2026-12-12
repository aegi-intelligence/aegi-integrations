// Isolated x402 V2 terms laboratory. Not imported by the production Worker.
// No network I/O, signing, settlement, or publication of payment routes.
const address = /^0x[0-9a-f]{40}$/i;
const validAddress = value => typeof value === "string" && address.test(value) && !/^0x0{40}$/i.test(value);
const profiles = Object.freeze({
  "eip155:84532": Object.freeze({asset:"0x036cbd53842c5426634e7929541ec2318f3dcf7e", amount:"1000"}),
  "eip155:80002": Object.freeze({asset:"0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582", amount:"1000"})
});
export const facilitator = "https://facilitator.payai.network";
export function buildTestRequirements(network, payTo, metadata) {
  if (typeof network !== "string" || !Object.hasOwn(profiles,network) || !validAddress(payTo))
    throw new Error("unsupported testnet or recipient");
  const {asset,amount} = profiles[network];
  // Domain name/version MUST be independently read from the pinned contract before use.
  if (!metadata || metadata.network !== network || typeof metadata.asset !== "string" ||
      metadata.asset.toLowerCase() !== asset.toLowerCase() ||
      metadata.decimals !== 6 || typeof metadata.name !== "string" ||
      !metadata.name.trim() || metadata.version !== "2")
    throw new Error("unqualified token metadata");
  return {scheme:"exact",network,asset,amount,payTo,maxTimeoutSeconds:60,
    extra:{name:metadata.name,version:metadata.version}};
}
export function selectTestRequirements(accepted, trustedTerms) {
  // trustedTerms must be regenerated server-side from test configuration, never client input.
  if (!accepted || !Array.isArray(trustedTerms)) throw new Error("untrusted terms");
  const sameAddress = (a,b) => validAddress(a) && validAddress(b) && a.toLowerCase()===b.toLowerCase();
  const matches = trustedTerms.filter(t => t && Object.hasOwn(profiles,t.network) &&
    t.scheme==="exact" && accepted.scheme===t.scheme && accepted.network===t.network &&
    sameAddress(t.asset,profiles[t.network].asset) && sameAddress(accepted.asset,t.asset) &&
    sameAddress(accepted.payTo,t.payTo) && t.amount===profiles[t.network].amount &&
    accepted.amount===t.amount && t.maxTimeoutSeconds===60 &&
    accepted.maxTimeoutSeconds===t.maxTimeoutSeconds &&
    typeof t.extra?.name==="string" && t.extra.name.trim() &&
    accepted.extra?.name===t.extra.name && t.extra.version==="2" && accepted.extra?.version===t.extra.version);
  if(matches.length!==1) throw new Error("payment terms mismatch or ambiguity");
  return structuredClone(matches[0]);
}
// Selection is NOT authorization. Future integration must independently verify signature,
// resource/input binding, nonce/idempotency and finalized settlement before returning paid output.
