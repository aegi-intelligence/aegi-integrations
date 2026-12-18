import { object, identifier, digest, uint, address, hash, hex, quantity,
  sameHex, addressTopic, verdict } from "./common.mjs";

// Prototype supports ONLY Base Mainnet native USDC, exact EIP-3009 payments.
// The adapter must independently verify the deployed token implementation and
// its authorization->transfer event binding at the receipt's historical block.
export const CHAIN = "eip155:8453";
export const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const AUTH_USED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
export const BINDING_PROFILE = "base-usdc-eip3009-adjacent-v1";
const d = (status, reason, extra) => verdict("settlement_evidence", status, reason, extra);
const MAX_LOGS = 2048;
const expectedValid = p => object(p) && p.network === CHAIN && sameHex(p.asset, USDC) &&
  p.scheme === "exact" && address(p.payer) && address(p.recipient) &&
  uint(p.amountUnits) && BigInt(p.amountUnits) > 0n && hash(p.nonce) &&
  hash(p.transactionHash) && identifier(p.scope) && identifier(p.requestId) && digest(p.requestDigest);
const boundTo = (x, p, key) => object(x) && x.paymentKey === key &&
  x.scope === p.scope && x.requestId === p.requestId && x.requestDigest === p.requestDigest;
const logValid = (l, r) => object(l) && address(l.address) &&
  quantity(l.logIndex) && sameHex(l.transactionHash, r.transactionHash) &&
  sameHex(l.blockHash, r.blockHash) && l.removed !== true &&
  Array.isArray(l.topics) && l.topics.length <= 4 && l.topics.every(t => hash(t)) &&
  typeof l.data === "string" && l.data.length <= 65538 && /^0x(?:[a-f0-9]{2})*$/i.test(l.data);

// TRUST BOUNDARY: these arguments are not HTTP input.
// expected: authenticated original server terms + accepted authorization and
// transaction hash obtained from the settlement journal/facilitator.
// chainEvidence: trusted RPC adapter observations (not caller assertions); must
// verify chain identity, canonical block & finalized head and pinned token profile.
// claim: trusted, persistent atomic payment-key index lookup, not caller data.
// delivery: authenticated provider attestation, signature and key scope verified
// externally; may attest delivery but does not prove consumer receipt or quality.
// The function is read-only and NEVER reserves funds/claims, signs or refunds.
export function settlementEvidence(expected, chainEvidence, claim = null, delivery = null) {
  try {
    const p = expected, e = chainEvidence, r = e?.receipt;
    if (!expectedValid(p) || !object(e) || e.bindingProfile !== BINDING_PROFILE ||
        !object(r) || !quantity(r.blockNumber) || !hash(r.blockHash) ||
        !hash(r.transactionHash) || !quantity(e.finalizedHeight) ||
        !quantity(e.canonicalBlockNumber) || !hash(e.canonicalBlockHash) ||
        !["0x0","0x1"].includes(r.status))
      return d("UNKNOWN", "invalid_or_unavailable_evidence");
    if (e.network !== CHAIN) return d("UNKNOWN", "rpc_chain_mismatch");
    if (!sameHex(r.transactionHash, p.transactionHash)) return d("UNKNOWN", "receipt_hash_mismatch");
    if (BigInt(r.blockNumber) > BigInt(e.finalizedHeight))
      return d("PENDING", "not_finalized");
    if (BigInt(e.canonicalBlockNumber) !== BigInt(r.blockNumber) ||
        !sameHex(e.canonicalBlockHash, r.blockHash))
      return d("UNKNOWN", "canonical_block_mismatch");
    if (r.status !== "0x1") return d("MISMATCH", "transaction_reverted");
    if (!Array.isArray(r.logs) || r.logs.length > MAX_LOGS ||
        !r.logs.every(l => logValid(l,r)))
      return d("UNKNOWN", "malformed_or_oversized_receipt");

    const byIndex = new Map();
    for (const log of r.logs) {
      const index = BigInt(log.logIndex);
      if (byIndex.has(index)) return d("UNKNOWN", "ambiguous_log_indices");
      byIndex.set(index, log);
    }
    const authorization = r.logs.filter(l => sameHex(l.address, USDC) &&
      l.topics.length === 3 && sameHex(l.topics[0], AUTH_USED) &&
      sameHex(l.topics[1], addressTopic(p.payer)) && sameHex(l.topics[2], p.nonce));
    if (authorization.length > 1) return d("UNKNOWN", "ambiguous_authorization");
    if (!authorization.length) return d("MISMATCH", "authorization_not_found_in_receipt");
    if (authorization[0].data !== "0x") return d("UNKNOWN", "malformed_authorization_event");
    const transfer = byIndex.get(BigInt(authorization[0].logIndex) + 1n);
    // Same transaction alone is insufficient: this profile requires the exact
    // adjacent Transfer tied to the matched authorization, not another batch leg.
    if (!transfer || !sameHex(transfer.address, USDC) || transfer.topics.length !== 3 ||
        !sameHex(transfer.topics[0], TRANSFER) || !sameHex(transfer.topics[1], addressTopic(p.payer)) ||
        !sameHex(transfer.topics[2], addressTopic(p.recipient)))
      return d("MISMATCH", "authorization_transfer_binding_mismatch");
    if (!hex(transfer.data,32)) return d("UNKNOWN", "malformed_transfer_amount");
    if (BigInt(transfer.data) !== BigInt(p.amountUnits)) return d("MISMATCH", "amount_mismatch");

    const paymentKey = [CHAIN, USDC, r.transactionHash.toLowerCase(), BigInt(transfer.logIndex).toString()].join(":");
    const evidence = { payment_key: paymentKey, transaction_hash: r.transactionHash.toLowerCase(),
      transfer_log_index: BigInt(transfer.logIndex).toString(), amount_units: p.amountUnits,
      network: CHAIN, asset: USDC, block_hash: r.blockHash.toLowerCase(),
      replay_reservation_required: true };
    if (!object(claim) || claim.paymentKey !== paymentKey || claim.status !== "bound")
      return d("SETTLED_UNLINKED", "authenticated_atomic_claim_required", evidence);
    if (!boundTo(claim,p,paymentKey))
      return d("REPLAY_CONFLICT", "payment_already_bound_to_other_operation", evidence);
    const linked = { ...evidence, replay_reservation_required: false };
    if (boundTo(delivery,p,paymentKey) && delivery.status === "delivered" && digest(delivery.resultDigest))
      return d("DELIVERY_ATTESTED", "authenticated_provider_attestation_matches_claim",
        {...linked, result_digest: delivery.resultDigest});
    return d("SETTLED_LINKED", "finalized_exact_payment_bound_to_request", linked);
  } catch {
    return d("UNKNOWN", "invalid_or_unavailable_evidence");
  }
}
