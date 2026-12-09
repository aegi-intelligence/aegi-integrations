import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {correlateClosedMandateContents} from './ap2-closed-content.mjs';
function fixture(){
 const now=1800000000;
 const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const head=encode({alg:'ES256',typ:'JWT'});
 const payload=encode({id:'checkout-lab',service:'validation',currency:'USD',amount:1});
 const input=head+'.'+payload;
 const signature=sign('sha256',Buffer.from(input),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
 const checkout_jwt=Buffer.from(input+'.'+signature).toString('base64url');
 const hash=createHash('sha256').update(checkout_jwt).digest('base64url');
 const expected={checkout_jwt,merchant_website:'https://example.test',merchant_name:'AEGI lab',currency:'USD',amount:1,instrument_type:'aegi-lab-only'};
 return {now,expected,checkout:{vct:'mandate.checkout.1',checkout_jwt,checkout_hash:hash,iat:now-1,exp:now+60},
 payment:{vct:'mandate.payment.1',transaction_id:hash,payee:{name:expected.merchant_name,website:expected.merchant_website},payment_amount:{currency:'USD',amount:1},payment_instrument:{type:'aegi-lab-only'},iat:now-1,exp:now+60}};
}
test('correlated closed mandate contents never authorize execution',async()=>{const f=fixture();assert.deepEqual(await correlateClosedMandateContents(f),{status:'CONTENT_MATCH',checkout_hash:f.checkout.checkout_hash,execution_authorized:false})});
for(const [name,mutate] of [
 ['wrong checkout version',f=>f.checkout.vct='mandate.checkout'],
 ['open payment mandate',f=>f.payment.vct='mandate.payment.open.1'],
 ['unsupported hash',f=>f.checkout._sd_alg='sha-512'],
 ['unknown constraints',f=>f.checkout.constraints=[{type:'unknown'}]],
 ['delegated key',f=>f.payment.cnf={}],
 ['expired',f=>f.payment.exp=f.now],
 ['future issuance',f=>f.checkout.iat=f.now+1],
 ['overlong lifetime',f=>f.payment.exp=f.now+400],
 ['checkout substitution',f=>f.checkout.checkout_jwt+='a'],
 ['hash substitution',f=>f.checkout.checkout_hash='other'],
 ['unlinked payment',f=>f.payment.transaction_id='other'],
 ['wrong payee',f=>f.payment.payee.website='https://other.test'],
 ['wrong price',f=>f.payment.payment_amount.amount=2],
 ['USDC not USD',f=>f.payment.payment_amount.currency='USDC'],
 ['unsupported instrument',f=>f.payment.payment_instrument.type='unknown'],
 ['scheduled execution',f=>f.payment.execution_date='2027-01-01'],
 ['unsupported PISP',f=>f.payment.pisp={}],
 ])test(name,async()=>{const f=fixture();mutate(f);const r=await correlateClosedMandateContents(f);assert.equal(r.status,'CONTENT_MISMATCH');assert.equal(r.execution_authorized,false)});
