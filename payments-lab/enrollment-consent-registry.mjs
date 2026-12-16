// Registry storage only. No buyer-facing writes or implicit consent.
export class ConsentRegistry {
 constructor(sql){
  this.sql=sql;
  sql.exec("CREATE TABLE IF NOT EXISTS consent_evidence (subject TEXT NOT NULL, period TEXT NOT NULL, evidence TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(subject,period))");
 }
 read(q,now=Date.now()){
  if(!q||! /^[a-f0-9]{64}$/.test(q.subject??"")||q.period!==new Date(now).toISOString().slice(0,7))return null;
  const row=this.sql.exec("SELECT evidence,revoked FROM consent_evidence WHERE subject=? AND period=?",q.subject,q.period).toArray()[0];
  if(!row||row.revoked!==0)return null;
  const e=JSON.parse(row.evidence);
  if(e.subject!==q.subject||e.period!==q.period||e.customer!==q.customer||e.cap!==q.cap||e.revoked!==false||e.contractAccepted!==true||e.spendingAuthority!==true||e.currency!=="usd"||!Number.isSafeInteger(e.budgetMinor)||e.budgetMinor<q.cap||!Number.isSafeInteger(e.expiresAt)||e.expiresAt<=now)return null;
  return e;
 }
 // Enrollment writes deliberately unavailable until authenticated proof ingestion is qualified.
}
