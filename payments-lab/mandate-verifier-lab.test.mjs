import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {createLabVerifier} from './mandate-verifier-lab.mjs';
const gen=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const merchant=gen(), issuer=gen(), stranger=gen();
const now=1800000000;
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(payload,key,type,kid,override={}) {
  const body=enc({alg:'ES256',typ:type,kid,...override})+'.'+enc(payload);
  return body+'.'+sign('sha256',Buffer.from(body),{key,dsaEncoding:'ieee-p1363'}).toString('base64url');
}
const verifier=()=>createLabVerifier({issuerKey:issuer.publicKey,merchantKey:merchant.publicKey,issuer:'issuer',merchant:'aegi',clock:()=>now});
function fixture({checkout={},mandate={},issuerSigningKey=issuer.privateKey,header={}}={}) {
  const c={iss:'aegi',aud:'issuer',operation:'op1',jti:'c1',iat:now-1,exp:now+60,currency:'USDC',amount:10000,...checkout};
  const checkoutJWT=jwt(c,merchant.privateKey,'AEGI-LAB-CHECKOUT','merchant-test');
  const m={iss:'issuer',aud:'aegi',operation:'op1',jti:'m1',iat:now-1,exp:now+60,currency:'USDC',max_amount:10000,single_use:true,checkout_hash:createHash('sha256').update(checkoutJWT).digest('base64url'),...mandate};
  return {checkoutJWT,mandateJWT:jwt(m,issuerSigningKey,'AEGI-LAB-MANDATE','issuer-test',header),expectedOperation:'op1'};
}
test('valid bound mandate authorizes only the lab',()=>assert.deepEqual(verifier()(fixture()),{status:'LAB_AUTHORIZED',settlement:false}));
for(const [name,opts] of [
 ['unknown signing key',{issuerSigningKey:stranger.privateKey}],
 ['untrusted issuer',{mandate:{iss:'stranger'}}],
 ['wrong merchant',{mandate:{aud:'other'}}],
 ['expired mandate',{mandate:{exp:now}}],
 ['expired checkout',{checkout:{exp:now}}],
 ['future issuance',{mandate:{iat:now+1}}],
 ['insufficient budget',{mandate:{max_amount:9999}}],
 ['wrong currency',{mandate:{currency:'USD'}}],
 ['wrong price',{checkout:{amount:10001}}],
 ['wrong checkout hash',{mandate:{checkout_hash:'altered'}}],
 ['wrong operation',{mandate:{operation:'op2'}}],
 ['recurring authorization',{mandate:{single_use:false}}],
 ['caller-supplied key',{header:{jwk:{kty:'EC'}}}],
 ['wrong algorithm',{header:{alg:'none'}}]
]) test(name,()=>assert.equal(verifier()(fixture(opts)).status,'DENIED'));
test('modified signature',()=>{
 const f=fixture(),parts=f.mandateJWT.split('.');
 const s=Buffer.from(parts[2],'base64url');s[0]^=1;parts[2]=s.toString('base64url');f.mandateJWT=parts.join('.');
 assert.equal(verifier()(f).status,'DENIED');
});
test('replay and duplicate operation',()=>{
 const v=verifier();assert.equal(v(fixture()).status,'LAB_AUTHORIZED');
 assert.equal(v(fixture()).status,'DENIED');
 assert.equal(v(fixture({checkout:{jti:'c2'},mandate:{jti:'m2'}})).status,'DENIED');
});
