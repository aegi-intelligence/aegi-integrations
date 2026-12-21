// Operator-attested evidence, scoped to a single subject and UTC period.
export class LiveConsentRegistry{
 constructor(sql){this.sql=sql;sql.exec("CREATE TABLE IF NOT EXISTS live_consent (subject TEXT NOT NULL, period TEXT NOT NULL, evidence TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(subject,period))");}
 import(e,now=Date.now()){
 if(!e||! /^[a-f0-9]{64}$/.test(e.subject??"")||e.period!==new Date(now).toISOString().slice(0,7)||! /^cus_[A-Za-z0-9]+$/.test(e.customer??"")||e.termsVersion!=="aegi-b2b-v2-proposal"||!Number.isInteger(e.cap)||e.cap<100||e.cap>10000||!Number.isSafeInteger(e.budgetMinor)||e.budgetMinor<e.cap||e.currency!=="usd"||e.contractAccepted!==true||e.spendingAuthority!==true||!Number.isSafeInteger(e.expiresAt)||e.expiresAt<=now||e.expiresAt>now+31*86400000||! /^[a-f0-9]{64}$/.test(e.contractProofDigest??"")||! /^[a-f0-9]{64}$/.test(e.mandateProofDigest??"")||! /^seti_[A-Za-z0-9]+$/.test(e.setupIntent??"")||! /^pm_[A-Za-z0-9]+$/.test(e.paymentMethod??""))throw Error("invalid consent evidence");
 const record={subject:e.subject,period:e.period,customer:e.customer,termsVersion:e.termsVersion,cap:e.cap,budgetMinor:e.budgetMinor,currency:e.currency,expiresAt:e.expiresAt,contractProofDigest:e.contractProofDigest,mandateProofDigest:e.mandateProofDigest,setupIntent:e.setupIntent,paymentMethod:e.paymentMethod};
 const raw=JSON.stringify(record);this.sql.exec("INSERT INTO live_consent(subject,period,evidence) VALUES(?,?,?) ON CONFLICT(subject,period) DO NOTHING",e.subject,e.period,raw);
 const row=this.sql.exec("SELECT evidence,revoked FROM live_consent WHERE subject=? AND period=?",e.subject,e.period).toArray()[0];if(row.revoked||row.evidence!==raw)throw Error("consent conflict");return true;
 }
 revoke(subject,period){this.sql.exec("UPDATE live_consent SET revoked=1 WHERE subject=? AND period=?",subject,period);}
 read(subject,period,now=Date.now()){const r=this.sql.exec("SELECT evidence,revoked FROM live_consent WHERE subject=? AND period=?",subject,period).toArray()[0];if(!r||r.revoked)return null;const e=JSON.parse(r.evidence);return e.expiresAt>now?{...e,verified:true,revoked:false}:null;}
}
