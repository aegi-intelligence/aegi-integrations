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
 // Only an authenticated operator may import independently verified evidence.
 insert(e,now=Date.now()){
  if(!e||! /^[a-f0-9]{64}$/.test(e.subject??"")||! /^cus_[A-Za-z0-9]+$/.test(e.customer??"")||e.period!==new Date(now).toISOString().slice(0,7)||!Number.isInteger(e.cap)||e.cap<100||e.cap>1000||e.contractAccepted!==true||e.spendingAuthority!==true||e.revoked!==false||e.currency!=="usd"||!Number.isSafeInteger(e.budgetMinor)||e.budgetMinor<e.cap||!Number.isSafeInteger(e.expiresAt)||e.expiresAt<=now||e.expiresAt>now+2678400000||! /^seti_[A-Za-z0-9]+$/.test(e.setupIntent??"")||! /^pm_[A-Za-z0-9]+$/.test(e.paymentMethod??"")||! /^[a-f0-9]{64}$/.test(e.contractProofDigest??"")||! /^[a-f0-9]{64}$/.test(e.mandateProofDigest??""))return false;
  const record=Object.fromEntries(["subject","customer","period","cap","contractAccepted","spendingAuthority","revoked","currency","budgetMinor","expiresAt","setupIntent","paymentMethod","contractProofDigest","mandateProofDigest"].map(k=>[k,e[k]]));
  this.sql.exec("INSERT INTO consent_evidence(subject,period,evidence) VALUES(?,?,?) ON CONFLICT(subject,period) DO NOTHING",e.subject,e.period,JSON.stringify(record));
  return this.sql.exec("SELECT changes() AS n").toArray()[0].n===1;
 }
 revoke(subject,period){
  if(!/^[a-f0-9]{64}$/.test(subject??"")||!/^\\d{4}-\\d{2}$/.test(period??""))return false;
  this.sql.exec("UPDATE consent_evidence SET revoked=1 WHERE subject=? AND period=?",subject,period);
  return true;
 }
}
