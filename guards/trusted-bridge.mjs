import {createPublicKey, verify} from "node:crypto";
import {bindCommand} from "./reservation-ledger.mjs";
import {proofGuard} from "./three-guards.mjs";

// Authenticated host-side bridge. Not a public HTTP handler or payment provider.
// The operator pins keys per tenant and purpose, and controls the ledger/clock.
// A signed assertion authenticates its issuer, not the underlying blockchain;
// the receipt signer must independently verify provider evidence and finality.
const token=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(x);
const units=x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,29})$/.test(x);
const ts=x=>Number.isSafeInteger(x)&&x>=0;
const digest=x=>typeof x==="string"&&/^sha256:[a-f0-9]{64}$/.test(x);
const isObj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const result=(status,reason,extra={})=>({status,reason,...extra,execution_authorized:false});
const prefix="AEGI-ASSERTION-V1.";
function decode(s,max) {
  if(typeof s!=="string"||!s.length||s.length>max||!/^[A-Za-z0-9_-]+$/.test(s))throw Error("bad encoding");
  const b=Buffer.from(s,"base64url");
  if(b.toString("base64url")!==s)throw Error("noncanonical encoding");
  return b;
}
const MAX_AGE=60_000;
export class TrustedGuardBridge {
  #keys;
  #ledger;
  #clock;
  #audience;
  constructor({ledger,keys,audience,clock=Date.now}) {
    if(!ledger||!token(audience)||!Array.isArray(keys)||typeof clock!=="function")throw Error("invalid trusted configuration");
    this.#keys=new Map();
    const seen=new Set();
    for(const k of keys){
      if(!token(k.scope)||!token(k.keyId)||!["mandate","receipt"].includes(k.purpose))throw Error("invalid key binding");
      const key=createPublicKey(k.publicKey);
      if(key.asymmetricKeyType!=="ed25519")throw Error("Ed25519 required");
      const fingerprint=key.export({type:"spki",format:"der"}).toString("base64");
      if(seen.has(fingerprint)||this.#keys.has(k.keyId))throw Error("key reuse prohibited across bindings");
      seen.add(fingerprint);this.#keys.set(k.keyId,{scope:k.scope,purpose:k.purpose,key});
    }
    this.#ledger=ledger;this.#clock=clock;this.#audience=audience;
  }
  #assertion(envelope,purpose,scope,now){
    if(!isObj(envelope)||Object.keys(envelope).sort().join(",")!=="keyId,payload,signature")throw Error("invalid envelope");
    const k=this.#keys.get(envelope.keyId);
    if(!k||k.scope!==scope||k.purpose!==purpose)throw Error("untrusted key");
    const data=decode(envelope.payload,16384),sig=decode(envelope.signature,128);
    if(sig.length!==64||!verify(null,Buffer.from(prefix+envelope.keyId+"."+envelope.payload),k.key,sig))throw Error("invalid signature");
    const a=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
    if(!isObj(a)||a.version!==1||a.audience!==this.#audience||a.purpose!==purpose||a.scope!==scope||
      !ts(now)||!ts(a.issuedAtMs)||!ts(a.expiresAtMs)||a.issuedAtMs>now||
      now>=a.expiresAtMs||a.expiresAtMs-a.issuedAtMs>MAX_AGE)throw Error("invalid assertion context");
    return a;
  }
  #policy(command,envelope,now){
    const c=bindCommand(command);
    const a=this.#assertion(envelope,"mandate",c.scope,now);
    if(a.operationId!==c.operationId||a.intentDigest!==c.intentDigest||
      !units(a.maxTotalUnits)||!token(a.network)||!token(a.asset)||!token(a.beneficiary)||
      !token(a.action)||!token(a.target))throw Error("invalid mandate binding");
    // All policy fields come from the trusted signed assertion, never from request.
    const shared={scope:a.scope,operationId:a.operationId,intentDigest:a.intentDigest,expiresAtMs:a.expiresAtMs};
    return [c,{...shared,network:a.network,asset:a.asset,beneficiary:a.beneficiary,maxTotalUnits:a.maxTotalUnits},
      {...shared,action:a.action,target:a.target}];
  }
  reserve(command,envelope){
    try{const now=this.#clock();const [,p,e]=this.#policy(command,envelope,now);return this.#ledger.reserve(command,p,e,now)}
    catch{return result("INCOMPLETE","authenticated_mandate_required")}
  }
  claim(command,envelope){
    try{const now=this.#clock();const [,p,e]=this.#policy(command,envelope,now);return this.#ledger.claim(command,p,e,now)}
    catch{return result("INCOMPLETE","authenticated_mandate_required")}
  }
  // Expected result digest is independently computed by the trusted host;
  // do not derive it from the receipt or accept it from an untrusted agent.
  reconcile(command,expectedResultDigest,envelope){
    try{
      const c=bindCommand(command),now=this.#clock(),a=this.#assertion(envelope,"receipt",c.scope,now);
      if(a.operationId!==c.operationId||a.intentDigest!==c.intentDigest||
        a.network!==c.network||a.asset!==c.asset||a.beneficiary!==c.beneficiary)
        return result("FAIL","receipt_command_mismatch");
      if(!digest(expectedResultDigest)||!token(a.receiptId)||!units(a.actualUnits)||!units(a.paidUnits))
        return result("INCOMPLETE","invalid_receipt_fields");
      const paid=BigInt(a.paidUnits),actual=BigInt(a.actualUnits);
      if(paid!==BigInt(c.amountUnits)||actual<paid||actual>paid+BigInt(c.maxFeeUnits))
        return result("FAIL","receipt_amount_or_fee_mismatch");
      const binding={scope:c.scope,operationId:c.operationId,intentDigest:c.intentDigest,source:"authenticated-receipt"};
      const proof=proofGuard({...binding,resultDigest:expectedResultDigest},
        {...binding,resultDigest:a.resultDigest,status:a.status,final:a.final});
      if(proof.status!=="PASS")return result(proof.status,proof.reason);
      // receiptId must be a canonical provider/network-qualified identifier
      // (not a fresh assertion identifier), enforced by the trusted signer.
      return this.#ledger.settle(c.scope,c.operationId,{...binding,network:c.network,asset:c.asset,
        receiptId:a.receiptId,actualUnits:a.actualUnits,status:a.status,final:a.final});
    }catch{return result("INCOMPLETE","authenticated_final_receipt_required")}
  }
}
