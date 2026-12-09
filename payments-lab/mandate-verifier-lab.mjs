// AEGI private lab format, NOT an AP2 SD-JWT-VC implementation.
// No payment, networking, private keys or production route in this verifier.
import { createHash, createPublicKey, verify } from 'node:crypto';
const hash = text => createHash('sha256').update(text,'utf8').digest('base64url');
function decode(segment) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw Error('encoding');
  const bytes=Buffer.from(segment,'base64url');
  if(bytes.toString('base64url')!==segment) throw Error('encoding');
  return bytes;
}
function parse(segment) {
  const value=JSON.parse(decode(segment).toString('utf8'));
  if(!value || typeof value!=='object' || Array.isArray(value)) throw Error('shape');
  return value;
}
function verifyJWT(token,key,type,kid) {
  if(typeof token!=='string' || token.length>8192) throw Error('token');
  const parts=token.split('.');
  if(parts.length!==3) throw Error('format');
  const [h,p,s]=parts, header=parse(h), signature=decode(s);
  if(header.alg!=='ES256' || header.typ!==type || header.kid!==kid ||
     Object.keys(header).some(k=>!['alg','typ','kid'].includes(k)) ||
     signature.length!==64) throw Error('header');
  if(!verify('sha256',Buffer.from(h+'.'+p),{key,dsaEncoding:'ieee-p1363'},signature)) throw Error('signature');
  return parse(p);
}
function pinnedKey(input) {
  const k=input?.type==='public'?input:createPublicKey(input);
  if(k.asymmetricKeyType!=='ec' || k.asymmetricKeyDetails?.namedCurve!=='prime256v1') throw Error('P-256 required');
  return k;
}
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const id=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(x);
export function createLabVerifier({issuerKey,merchantKey,issuer,merchant,clock=()=>Math.floor(Date.now()/1000)}) {
  const ik=pinnedKey(issuerKey), mk=pinnedKey(merchantKey);
  if(!id(issuer)||!id(merchant)) throw Error('identity');
  // Local single-process replay guard only. Production requires durable atomic storage.
  const used=new Map();
  return function authorize({checkoutJWT,mandateJWT,expectedOperation}) {
    try {
      const now=clock();
      if(!integer(now)||!id(expectedOperation)) throw Error('operation');
      const c=verifyJWT(checkoutJWT,mk,'AEGI-LAB-CHECKOUT','merchant-test');
      const m=verifyJWT(mandateJWT,ik,'AEGI-LAB-MANDATE','issuer-test');
      if(c.iss!==merchant||c.aud!==issuer||m.iss!==issuer||m.aud!==merchant||
         c.operation!==expectedOperation||m.operation!==expectedOperation||
         !id(c.jti)||!id(m.jti)||m.checkout_hash!==hash(checkoutJWT)) throw Error('binding');
      for(const token of [c,m]) {
        if(!integer(token.iat)||!integer(token.exp)||token.iat>now||token.exp<=now||
           token.exp<=token.iat||token.exp-token.iat>300) throw Error('expiry');
      }
      if(c.currency!=='USDC'||m.currency!==c.currency||
         !integer(c.amount)||c.amount!==10000||!integer(m.max_amount)||m.max_amount<c.amount)
        throw Error('budget');
      // These test tokens are single-use, not recurring allowances.
      if(m.single_use!==true) throw Error('scope');
      for(const [k,exp] of used) if(exp<=now) used.delete(k);
      const replayKeys=['mandate:'+m.jti,'checkout:'+c.jti,'operation:'+expectedOperation];
      if(replayKeys.some(k=>used.has(k))) throw Error('replay');
      for(const k of replayKeys) used.set(k,Math.max(c.exp,m.exp));
      return {status:'LAB_AUTHORIZED',settlement:false};
    } catch { return {status:'DENIED',settlement:false}; }
  };
}
