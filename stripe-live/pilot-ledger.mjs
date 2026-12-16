// Real B2B pilot: explicit enrollment, fixed contracted period, bounded usage.
// No automatic payment, finalization, synthetic backdating or cross-customer ledger.
export const hex=/^[0-9a-f]{64}$/;
export const customerId=/^cus_[A-Za-z0-9]{1,128}$/;
const monthPattern=/^\d{4}-(0[1-9]|1[0-2])$/;
const enc=new TextEncoder();
export const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
export function equal(a,b){if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
export function utcMonth(now=Date.now()){return new Date(now).toISOString().slice(0,7);}
export const result=(status,body)=>({status,body});
const validPeriod=p=>typeof p==="string"&&monthPattern.test(p);
export class PilotLedger{
 constructor(sql,atomic,clock=()=>Date.now()){
  this.sql=sql;this.atomic=atomic;this.clock=clock;
  sql.exec("CREATE TABLE IF NOT EXISTS contract (singleton INTEGER PRIMARY KEY CHECK(singleton=1), customer TEXT NOT NULL, period TEXT NOT NULL, token_digest TEXT NOT NULL, agreement_digest TEXT NOT NULL, cap INTEGER NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)))");
  sql.exec("CREATE TABLE IF NOT EXISTS usage (id TEXT PRIMARY KEY, input_digest TEXT NOT NULL, result_json TEXT NOT NULL, created INTEGER NOT NULL)");
  sql.exec("CREATE TABLE IF NOT EXISTS batch (singleton INTEGER PRIMARY KEY CHECK(singleton=1), batch_digest TEXT NOT NULL, count INTEGER NOT NULL, started INTEGER NOT NULL, invoice_id TEXT, item_started INTEGER, item_id TEXT)");
 }
 get contract(){return this.sql.exec("SELECT * FROM contract WHERE singleton=1").toArray()[0];}
 get batch(){return this.sql.exec("SELECT * FROM batch WHERE singleton=1").toArray()[0];}
 count(){return this.sql.exec("SELECT COUNT(*) AS n FROM usage").toArray()[0].n;}
 enroll({customer,period,token_digest,agreement_digest,cap}){
  if(!customerId.test(customer??"")||!validPeriod(period)||period!==utcMonth(this.clock())||!hex.test(token_digest??"")||!hex.test(agreement_digest??"")||!Number.isInteger(cap)||cap<100||cap>10000)throw Error("invalid contract");
  return this.atomic(()=>{
   this.sql.exec("INSERT INTO contract VALUES(1,?,?,?,?,?,1) ON CONFLICT(singleton) DO NOTHING",customer,period,token_digest,agreement_digest,cap);
   const p=this.contract;
   if(p.customer!==customer||p.period!==period||p.token_digest!==token_digest||p.agreement_digest!==agreement_digest||p.cap!==cap)throw Error("contract conflict; no overwrite");
   return {customer,period,cap,enabled:p.enabled===1,unit_minor:1,currency:"usd"};
  });
 }
 stop(){this.sql.exec("UPDATE contract SET enabled=0 WHERE singleton=1");}
 async consume({token,key,raw,validate}){
  const c=this.contract;
  if(!c||typeof token!=="string"||token.length>256||!equal(await digest(token),c.token_digest))return result(401,{error:"not authorized"});
  if(!hex.test(key??"")||typeof raw!=="string"||enc.encode(raw).length>4096)return result(400,{error:"invalid request"});
  const inputDigest=await digest(raw);
  let input;try{input=JSON.parse(raw);}catch{return result(400,{error:"invalid JSON"});}
  // Local deterministic validator only. No external actions or billing side effects.
  const verdict=validate(input);
  if(!verdict||!["PASS","FAIL"].includes(verdict.status))return result(400,{error:"invalid validation input"});
  const output=JSON.stringify(verdict);
  if(output.length>16384)return result(503,{error:"result too large"});
  return this.atomic(()=>{
   const prior=this.sql.exec("SELECT * FROM usage WHERE id=?",key).toArray()[0];
   if(prior){
    if(prior.input_digest!==inputDigest)return result(409,{error:"idempotency conflict"});
    return result(200,{verdict:JSON.parse(prior.result_json),verification_id:key,recovered:true,billed_minor:0});
   }
   const current=this.contract;
   if(!current||current.enabled!==1||current.period!==utcMonth(this.clock())||this.batch)return result(409,{error:"contract inactive or period closed"});
   if(this.count()>=current.cap)return result(402,{error:"agreed usage cap reached"});
   this.sql.exec("INSERT INTO usage VALUES(?,?,?,?)",key,inputDigest,output,this.clock());
   return result(200,{verdict,verification_id:key,recovered:false,billed_minor:1,currency:"usd"});
  });
 }
 async seal(){
  const c=this.contract;if(!c||c.period>=utcMonth(this.clock()))throw Error("period still open");
  const count=this.count();if(!count)return null;
  const ids=this.sql.exec("SELECT id,input_digest FROM usage ORDER BY id").toArray();
  const batchDigest=await digest(JSON.stringify(["aegi-live-b2b-v1",c.customer,c.period,c.agreement_digest,ids]));
  return this.atomic(()=>{
   this.sql.exec("INSERT INTO batch(singleton,batch_digest,count,started) VALUES(1,?,?,?) ON CONFLICT(singleton) DO NOTHING",batchDigest,count,this.clock());
   const b=this.batch;if(b.batch_digest!==batchDigest||b.count!==count)throw Error("sealed batch conflict");return b;
  });
 }
}
