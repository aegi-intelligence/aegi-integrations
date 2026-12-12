import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { paymentGuard, executionGuard } from "./three-guards.mjs";

// Trusted local host only. No HTTP, wallet, signing or external payment calls.
// One persistent SQLite database is the sole budget authority for the pilot.
// Policy provenance, external balance/receipt authenticity and revocation are
// the responsibility of authenticated host adapters, not this ledger.
const token = x => typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(x);
const units = x => typeof x === "string" && /^(0|[1-9][0-9]{0,29})$/.test(x);
const time = x => Number.isSafeInteger(x) && x >= 0;
const fields = ["scope","operationId","network","asset","beneficiary","amountUnits","maxFeeUnits","action","target"];
const out = (status,reason,extra={}) => ({status,reason,...extra,execution_authorized:false});
export function bindCommand(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).length !== fields.length || !fields.every(k=>Object.hasOwn(input,k)))
    throw Error("invalid command shape");
  const values=fields.map(k=>input[k]);
  if (!fields.every((k,n)=>["amountUnits","maxFeeUnits"].includes(k)?units(values[n]):token(values[n])))
    throw Error("invalid command fields");
  return Object.freeze({...Object.fromEntries(fields.map((k,n)=>[k,values[n]])),
    intentDigest:"sha256:"+createHash("sha256").update(JSON.stringify(["aegi.command.v1",...values])).digest("hex")});
}
export class ReservationLedger {
  constructor(filename) {
    if (typeof filename !== "string" || !filename || filename === ":memory:") throw Error("persistent database required");
    this.db=new DatabaseSync(filename);
    this.db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;");
    this.db.exec(`CREATE TABLE IF NOT EXISTS guard_budgets (
      scope TEXT NOT NULL, network TEXT NOT NULL, asset TEXT NOT NULL,
      remaining TEXT NOT NULL, PRIMARY KEY(scope,network,asset)
    );
    CREATE TABLE IF NOT EXISTS guard_operations (
      scope TEXT NOT NULL, op TEXT NOT NULL, digest TEXT NOT NULL,
      network TEXT NOT NULL, asset TEXT NOT NULL, reserved TEXT NOT NULL,
      expires INTEGER NOT NULL, status TEXT NOT NULL,
      receipt TEXT UNIQUE, actual TEXT,
      PRIMARY KEY(scope,op),
      FOREIGN KEY(scope,network,asset) REFERENCES guard_budgets(scope,network,asset)
    );`);
  }
  close(){this.db.close()}
  transaction(fn) {
    let begun=false;
    try {
      this.db.exec("BEGIN IMMEDIATE"); begun=true;
      const result=fn(); this.db.exec("COMMIT"); return result;
    } catch {
      if(begun) try{this.db.exec("ROLLBACK")}catch{}
      return out("INCOMPLETE","ledger_unavailable");
    }
  }
  // Create once, never reset existing funds. Top-ups are intentionally absent.
  initializeBudget(scope,network,asset,remaining) {
    if (![scope,network,asset].every(token)||!units(remaining)) return out("INCOMPLETE","invalid_budget");
    return this.transaction(()=>{
      const r=this.db.prepare("INSERT OR IGNORE INTO guard_budgets VALUES (?,?,?,?)").run(scope,network,asset,remaining);
      return r.changes===1?out("PASS","budget_initialized"):out("FAIL","budget_already_exists");
    });
  }
  budget(scope,network,asset) {
    return this.db.prepare("SELECT remaining FROM guard_budgets WHERE scope=? AND network=? AND asset=?").get(scope,network,asset);
  }
  operation(scope,op) {
    return this.db.prepare("SELECT * FROM guard_operations WHERE scope=? AND op=?").get(scope,op);
  }
  reserve(command, paymentPolicy, executionPolicy, now) {
    let i; try{i=bindCommand(command)}catch{return out("INCOMPLETE","invalid_command")}
    if(!time(now)||now>=Number.MAX_SAFE_INTEGER) return out("INCOMPLETE","invalid_time");
    return this.transaction(()=>{
      const old=this.operation(i.scope,i.operationId);
      if(old) return out("FAIL",old.digest===i.intentDigest?"operation_already_recorded":"operation_id_conflict");
      const b=this.budget(i.scope,i.network,i.asset);
      if(!b) return out("INCOMPLETE","budget_not_initialized");
      const state={scope:i.scope,operationId:i.operationId,intentDigest:i.intentDigest,network:i.network,asset:i.asset,
        remainingUnits:b.remaining,validUntilMs:now+1,operationStatus:"new"};
      const p=paymentGuard(i,paymentPolicy,state,now), e=executionGuard(i,executionPolicy,now);
      if(p.status!=="PASS") return out(p.status,p.reason);
      if(e.status!=="PASS") return out(e.status,e.reason);
      const total=BigInt(i.amountUnits)+BigInt(i.maxFeeUnits);
      // The guard rejects totals above the canonical budget's integer limit.
      const expires=Math.min(paymentPolicy.expiresAtMs,executionPolicy.expiresAtMs);
      this.db.prepare("UPDATE guard_budgets SET remaining=? WHERE scope=? AND network=? AND asset=?")
        .run((BigInt(b.remaining)-total).toString(),i.scope,i.network,i.asset);
      this.db.prepare("INSERT INTO guard_operations(scope,op,digest,network,asset,reserved,expires,status) VALUES (?,?,?,?,?,?,?,?)")
        .run(i.scope,i.operationId,i.intentDigest,i.network,i.asset,total.toString(),expires,"reserved");
      return out("PASS","budget_reserved",{intentDigest:i.intentDigest,reservedUnits:total.toString()});
    });
  }
  // One transition only. Revalidate exact command and current trusted policy.
  // This is a local bookkeeping claim, NOT permission to send a payment.
  // A crash after this transition leaves a hold; never reissue the claim.
  claim(command,paymentPolicy,executionPolicy,now) {
    let i;try{i=bindCommand(command)}catch{return out("INCOMPLETE","invalid_command")}
    if(!time(now)||now>=Number.MAX_SAFE_INTEGER) return out("INCOMPLETE","invalid_time");
    return this.transaction(()=>{
      const r=this.operation(i.scope,i.operationId);
      if(!r||r.digest!==i.intentDigest||r.status!=="reserved") return out("FAIL","reservation_not_claimable");
      if(now>=r.expires) return out("FAIL","reservation_expired");
      const state={scope:i.scope,operationId:i.operationId,intentDigest:i.intentDigest,network:i.network,asset:i.asset,
        remainingUnits:r.reserved,validUntilMs:now+1,operationStatus:"new"};
      const p=paymentGuard(i,paymentPolicy,state,now),e=executionGuard(i,executionPolicy,now);
      if(p.status!=="PASS")return out(p.status,p.reason);
      if(e.status!=="PASS")return out(e.status,e.reason);
      this.db.prepare("UPDATE guard_operations SET status='claimed' WHERE scope=? AND op=?").run(i.scope,i.operationId);
      return out("PASS","claim_recorded_no_execution_authority");
    });
  }
  markUncertain(scope,op,digest) {
    return this.transaction(()=>{
      const r=this.operation(scope,op);
      if(!r||r.digest!==digest||r.status!=="claimed") return out("FAIL","not_claimed");
      this.db.prepare("UPDATE guard_operations SET status='uncertain' WHERE scope=? AND op=?").run(scope,op);
      return out("PASS","hold_retained_reconcile");
    });
  }
  // trusted evidence MUST be independently authenticated by host before call.
  // No release on timeout, no automatic retry. An authoritative final receipt
  // is unique across this DB; any discrepancy leaves the full hold in place.
  settle(scope,op,evidence) {
    if(!evidence||!token(evidence.receiptId)||!units(evidence.actualUnits)||evidence.final!==true||
       evidence.status!=="confirmed") return out("INCOMPLETE","trusted_final_receipt_required");
    return this.transaction(()=>{
      const r=this.operation(scope,op);
      if(!r||!["claimed","uncertain"].includes(r.status)||evidence.scope!==scope||
        evidence.operationId!==op||evidence.intentDigest!==r.digest||
        evidence.network!==r.network||evidence.asset!==r.asset)
        return out("FAIL","receipt_binding_or_state_mismatch");
      const actual=BigInt(evidence.actualUnits), reserved=BigInt(r.reserved);
      if(actual===0n||actual>reserved)return out("FAIL","charge_outside_reservation");
      if(this.db.prepare("SELECT 1 FROM guard_operations WHERE receipt=?").get(evidence.receiptId))
        return out("FAIL","receipt_already_used");
      const b=this.budget(scope,r.network,r.asset);
      this.db.prepare("UPDATE guard_budgets SET remaining=? WHERE scope=? AND network=? AND asset=?")
        .run((BigInt(b.remaining)+reserved-actual).toString(),scope,r.network,r.asset);
      this.db.prepare("UPDATE guard_operations SET status='settled',receipt=?,actual=? WHERE scope=? AND op=?")
        .run(evidence.receiptId,evidence.actualUnits,scope,op);
      return out("PASS","settlement_recorded");
    });
  }
}
