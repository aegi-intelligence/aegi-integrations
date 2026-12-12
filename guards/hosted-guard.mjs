import {paymentGuard,executionGuard,proofGuard} from "./three-guards.mjs";

// Hosted check only. No customer budget reservation, authorization or execution.
// Trust configuration is operator-provisioned and scoped. Never accept a key
// from the request. Each assertion is signed over its exact payload bytes.
export const GUARD_PATH="/guard-check";
export const GUARD_TOOL="check_guard_paid";
export const GUARD_MCP_RESOURCE="mcp://tool/"+GUARD_TOOL;
export const GUARD_URL="https://aegi-integrations.malglaivecyril.workers.dev"+GUARD_PATH;
export const GUARD_DESCRIPTION="Authenticated advisory payment, execution or proof check against operator-pinned signed inputs; does not reserve budgets, authorize or execute operations. Price 0.01 USDC on Base when enabled.";
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const token=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0;
const b64=x=>typeof x==="string"&&/^[A-Za-z0-9_-]+$/.test(x);
const kinds={payment:["intent","policy","state"],execution:["intent","policy"],proof:["expected","evidence"]};
const purposes={policy:"mandate",state:"budget",expected:"expectation",evidence:"receipt"};
const fail=reason=>({status:"INCOMPLETE",reason,execution_authorized:false});
const publicFixtureKeys=new Set(["xoQRxDdfYJvFkqhaotZd5HqUKxZDeYcf5u1G7l2j5k0","cYvPvNuCGLgUjmWlh30yk3GxyJDHNRqt7AeolwaoeKc","83maHQrInIRnHHi07R7OKO_bjIwpOV8mQdgMN1wKIfA","ItVPGp9P5G-iZz-aVUmhqN6b25jsAzGO3qbpgE3yNbw"]);
function bytes(s,max){
 if(!b64(s)||s.length>max)throw Error("encoding");
 const a=Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
 if(btoa(String.fromCharCode(...a)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_")!==s)throw Error("encoding");
 return a;
}
export function guardEnabled(env){
 // Explicit pilot switch. Separate from existing production payment flags.
 if(env?.AEGI_ENABLE_GUARD_PILOT!=="1"||typeof env.AEGI_GUARD_TRUST_KEYS!=="string"||env.AEGI_GUARD_TRUST_KEYS.length>16000)return false;
 if(env.AEGI_GUARD_PREVIEW_ONLY==="1"&&env.AEGI_ENABLE_MAINNET_SETTLEMENT!=="0")return false;
 // Public deterministic fixture keys are never eligible for live settlement.
 try{
  const keys=JSON.parse(env.AEGI_GUARD_TRUST_KEYS);
  return Array.isArray(keys)&&keys.length>0&&keys.length<=32&&
    keys.every(k=>k&&typeof k.keyId==="string"&&
      (!k.keyId.startsWith("preview-fixture-")&&k.scope!=="public-testnet-fixture"&&!publicFixtureKeys.has(k.rawPublicKey)||
       env.AEGI_GUARD_PREVIEW_ONLY==="1"&&env.AEGI_ENABLE_MAINNET_SETTLEMENT==="0"));
 }catch{return false;}
}
function exact(x,keys){return obj(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k))}
export function guardInput(body){
 if(!obj(body)||!Object.hasOwn(kinds,body.guard)||!exact(body,["guard",...kinds[body.guard]]))return false;
 for(const k of kinds[body.guard]){
  if(k==="intent"){if(!obj(body[k])||!token(body[k].scope))return false;}
  else if(!exact(body[k],["keyId","payload","signature"])||!token(body[k].keyId)||
    !b64(body[k].payload)||body[k].payload.length>8192||!b64(body[k].signature)||body[k].signature.length!==86)return false;
 }
 return true;
}
async function config(env){
 const list=JSON.parse(env.AEGI_GUARD_TRUST_KEYS);
 if(!Array.isArray(list)||!list.length||list.length>32)throw Error("keys");
 const ids=new Map(),fingerprints=new Set();
 for(const k of list){
  if(!exact(k,["keyId","scope","purpose","rawPublicKey"])||!token(k.keyId)||!token(k.scope)||
    !Object.values(purposes).includes(k.purpose)||ids.has(k.keyId))throw Error("key binding");
  const raw=bytes(k.rawPublicKey,64);
  if(raw.length!==32||fingerprints.has(k.rawPublicKey))throw Error("key reuse");
  fingerprints.add(k.rawPublicKey);
  ids.set(k.keyId,{scope:k.scope,purpose:k.purpose,key:await crypto.subtle.importKey("raw",raw,{name:"Ed25519"},false,["verify"])});
 }
 return ids;
}
async function assertion(envelope,purpose,keys,now){
 const k=keys.get(envelope.keyId);
 if(!k||k.purpose!==purpose)throw Error("untrusted issuer");
 const ok=await crypto.subtle.verify("Ed25519",k.key,bytes(envelope.signature,128),
   new TextEncoder().encode("AEGI-HOSTED-GUARD-V1."+envelope.keyId+"."+envelope.payload));
 if(!ok)throw Error("signature");
 const a=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes(envelope.payload,8192)));
 if(!exact(a,["version","audience","purpose","scope","issuedAtMs","expiresAtMs","data"])||
   a.version!==1||a.audience!==GUARD_URL||a.purpose!==purpose||a.scope!==k.scope||
   !time(now)||!time(a.issuedAtMs)||!time(a.expiresAtMs)||a.issuedAtMs>now||
   now>=a.expiresAtMs||a.expiresAtMs-a.issuedAtMs>60000||
   !obj(a.data)||a.data.scope!==a.scope)throw Error("context");
 return {...a.data,expiresAtMs:Math.min(a.expiresAtMs,a.data.expiresAtMs??a.expiresAtMs),
   validUntilMs:Math.min(a.expiresAtMs,a.data.validUntilMs??a.expiresAtMs)};
}
export async function evaluateHostedGuard(body,env,now=Date.now()){
 try{
  if(!guardEnabled(env)||!guardInput(body))return fail("guard_unavailable_or_invalid_input");
  const keys=await config(env);
  const a={};
  for(const field of kinds[body.guard]){
   a[field]=field==="intent"?body.intent:await assertion(body[field],purposes[field],keys,now);
  }
  // The intent is untrusted. Recompute the same canonical command digest as
  // the local ledger, never trust an agent-supplied digest.
  if(body.guard!=="proof"){
   const f=["scope","operationId","network","asset","beneficiary","amountUnits","maxFeeUnits","action","target"];
   const i=a.intent;
   if(!exact(i,f)||!f.every(k=>["amountUnits","maxFeeUnits"].includes(k)?
     typeof i[k]==="string"&&/^(0|[1-9][0-9]{0,29})$/.test(i[k]):token(i[k])))return fail("invalid_canonical_command");
   const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["aegi.command.v1",...f.map(k=>i[k])])));
   a.intent={...i,intentDigest:"sha256:"+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("")};
  }
  const verdict=body.guard==="payment"?paymentGuard(a.intent,a.policy,a.state,now):
   body.guard==="execution"?executionGuard(a.intent,a.policy,now):proofGuard(a.expected,a.evidence);
  return {...verdict,scope_of_check:"advisory_signed_input_comparison",budget_reserved:false};
 }catch{return fail("authenticated_inputs_unavailable")}
}
