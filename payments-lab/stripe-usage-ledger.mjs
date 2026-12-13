// Sandbox-only SQL usage ledger. Trusted server-side inputs only.
// The storage adapter must execute synchronously against one durable SQLite database.
// No routes, Stripe calls, credentials, or authorization logic are provided here.
const hash=/^[0-9a-f]{64}$/;
const month=/^\d{4}-(0[1-9]|1[0-2])$/;
const customer=/^[A-Za-z0-9_-]{1,128}$/;
const routes=new Set(["/validate-json","/verify-transfer"]);
const matches=(pattern,v)=>typeof v==="string"&&pattern.test(v);
function validate(e){
 if(!e||e.livemode!==false||e.billingChannel!=="stripe"||!matches(hash,e.id)||
 !matches(hash,e.inputDigest)||!matches(customer,e.customerRef)||!matches(month,e.month)||!routes.has(e.route))
 throw new Error("invalid sandbox reservation");
}
function bound(row,e){
 if(!row||row.customer_ref!==e.customerRef||row.month!==e.month||row.route!==e.route||row.input_digest!==e.inputDigest)
 throw new Error("reservation binding conflict");
 return row;
}
export class SandboxUsageLedger {
 constructor(sql,maxPerPeriod=100000){
  if(!Number.isSafeInteger(maxPerPeriod)||maxPerPeriod<1||maxPerPeriod>100000)throw Error("invalid sandbox limit");
  this.sql=sql;this.maxPerPeriod=maxPerPeriod;
  sql.exec(`CREATE TABLE IF NOT EXISTS stripe_sandbox_usage (
    id TEXT PRIMARY KEY NOT NULL, customer_ref TEXT NOT NULL, month TEXT NOT NULL,
    route TEXT NOT NULL CHECK(route IN ('/validate-json','/verify-transfer')),
    input_digest TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('reserved','completed','failed')),
    outcome_digest TEXT, result_json TEXT, CHECK ((state='reserved' AND outcome_digest IS NULL) OR
      (state IN ('completed','failed') AND outcome_digest IS NOT NULL))
  )`);
  // Sandbox schema migration for pre-existing laboratory databases.
  if(!sql.exec("PRAGMA table_info(stripe_sandbox_usage)").toArray().some(c=>c.name==="result_json"))
   sql.exec("ALTER TABLE stripe_sandbox_usage ADD COLUMN result_json TEXT");
  sql.exec("CREATE INDEX IF NOT EXISTS stripe_sandbox_period ON stripe_sandbox_usage(customer_ref,month,state,id)");
  sql.exec(`CREATE TABLE IF NOT EXISTS stripe_sandbox_closed_period (
    customer_ref TEXT NOT NULL, month TEXT NOT NULL, closed_at TEXT NOT NULL,
    PRIMARY KEY(customer_ref,month))`);
 }
 get(id){return this.sql.exec("SELECT * FROM stripe_sandbox_usage WHERE id=?",id).toArray()[0];}
 // The caller MUST obtain a new reservation before executing; never execute on a recovered reservation.
 // IDs must be stable server-derived keys across retries and billing periods.
 reserve(e){
  validate(e);
  const inserted=this.sql.exec(`INSERT INTO stripe_sandbox_usage(id,customer_ref,month,route,input_digest,state)
  SELECT ?,?,?,?,?,'reserved' WHERE (SELECT count(*) FROM stripe_sandbox_usage WHERE customer_ref=? AND month=?)<? AND NOT EXISTS (SELECT 1 FROM stripe_sandbox_closed_period WHERE customer_ref=? AND month=?) ON CONFLICT(id) DO NOTHING RETURNING id`,
  e.id,e.customerRef,e.month,e.route,e.inputDigest,e.customerRef,e.month,this.maxPerPeriod,e.customerRef,e.month).toArray();
  const row=bound(this.get(e.id),e);
  return {created:inserted.length===1,state:row.state,outcomeDigest:row.outcome_digest,resultJson:row.result_json};
 }
 // A trusted completed validation (including a negative verdict) can be billable.
 // Transport/system failures are terminal and excluded. Never pass client claims as outcomes.
 finish(e,{state,outcomeDigest,resultJson=null}){
  validate(e);
  if(!["completed","failed"].includes(state)||!matches(hash,outcomeDigest))throw new Error("invalid outcome");
  if(resultJson!==null&&(state!=="completed"||typeof resultJson!=="string"||resultJson.length>16384))throw Error("invalid stored result");
  bound(this.get(e.id),e);
  this.sql.exec(`UPDATE stripe_sandbox_usage SET state=?,outcome_digest=?,result_json=?
   WHERE id=? AND customer_ref=? AND month=? AND route=? AND input_digest=? AND state='reserved'`,
   state,outcomeDigest,resultJson,e.id,e.customerRef,e.month,e.route,e.inputDigest);
  const row=bound(this.get(e.id),e);
  if(row.state!==state||row.outcome_digest!==outcomeDigest||row.result_json!==resultJson)throw new Error("terminal outcome conflict");
  return {state:row.state,outcomeDigest:row.outcome_digest};
 }
 // Freeze a past UTC period without creating or charging an invoice.
 // A single SQL statement excludes unresolved reservations and races with new reservations.
 sealPeriod({livemode,customerRef,month:period},now=new Date()){
  if(livemode!==false||!matches(customer,customerRef)||!matches(month,period)||
     !(now instanceof Date)||!Number.isFinite(now.getTime())||period>=now.toISOString().slice(0,7))
   throw Error("invalid or open sandbox period");
  this.sql.exec(`INSERT INTO stripe_sandbox_closed_period(customer_ref,month,closed_at)
    SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM stripe_sandbox_usage
      WHERE customer_ref=? AND month=? AND state='reserved')
    ON CONFLICT(customer_ref,month) DO NOTHING`,
    customerRef,period,now.toISOString(),customerRef,period);
  const closed=this.sql.exec("SELECT closed_at FROM stripe_sandbox_closed_period WHERE customer_ref=? AND month=?",customerRef,period).toArray()[0];
  if(!closed)throw Error("unresolved reservations");
  return {closedAt:closed.closed_at,events:this.completedEvents({livemode,customerRef,month:period})};
 }
 // A snapshot; only a sealed period is immutable. No invoice or charge.
 completedEvents({livemode,customerRef,month:period}){
  if(livemode!==false||!matches(customer,customerRef)||!matches(month,period))throw new Error("invalid sandbox period");
  const rows=this.sql.exec(`SELECT id,route FROM stripe_sandbox_usage
  WHERE customer_ref=? AND month=? AND state='completed' ORDER BY id LIMIT 100001`,customerRef,period).toArray();
  if(rows.length>100000)throw new Error("period exceeds preview limit");
  return rows.map(({id,route})=>({id,route,livemode:false,customerRef,month:period,billingChannel:"stripe",executionState:"completed",billable:true}));
 }
}
