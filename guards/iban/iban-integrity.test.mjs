import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REGISTRY, REGISTRY_VERSION } from './registry.mjs';
import { validateIBAN, validateIBANRequest, supportedCountries } from './iban-integrity.mjs';
// Independent reference implementation: BigInt on synthetic, locally-generated data only.
function decimal(s) { return s.replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55)); }
function makeIBAN(country, bban) { const cd = 98n - BigInt(decimal(bban + country + '00')) % 97n; return country + String(cd).padStart(2, '0') + bban; }
function bbanFor(pattern) {return [...pattern.matchAll(/(\d+)!([nac])/g)].map(([,n,t])=>({n:'7',a:'Z',c:'X'}[t]).repeat(Number(n))).join('');}
const synthetic = Object.entries(REGISTRY).map(([country,pat]) => [country,pat,makeIBAN(country,bbanFor(pat))]);
test('registry release and coverage',()=>{assert.equal(REGISTRY_VERSION,'SWIFT-103-2026-09');assert.equal(supportedCountries.length,89);assert.equal(new Set(supportedCountries).size,89);assert.equal(REGISTRY.LT,'5!n11!n');assert.equal(REGISTRY.BR,'8!c5!n10!n1!c1!c');});
for(const [country,pattern,iban] of synthetic) {
  test(`${country} synthetic positive, checksum, length, presentation, scope and privacy`,()=>{
    const valid=validateIBAN(iban);assert.equal(valid.status,'VALID_STRUCTURE');assert.equal(valid.expected_length,iban.length);assert.equal(valid.country,country);
    assert.equal(valid.valid_structure,true);assert.equal(valid.account_existence,'not_checked');assert.equal(valid.account_ownership,'not_checked');assert.equal(valid.execution_authorized,false);
    assert.equal(validateIBAN(iban.toLowerCase().match(/.{1,4}/g).join(' ')).status,'VALID_STRUCTURE');
    const check=Number(iban.slice(2,4));const next=check===98?97:check+1;assert.equal(validateIBAN(country+String(next).padStart(2,'0')+iban.slice(4)).reason,'invalid_checksum');
    assert.equal(validateIBAN(iban.slice(0,-1)).status,'INVALID_STRUCTURE');
    assert.equal(validateIBAN(iban+'0').status,'INVALID_STRUCTURE');
    assert.equal(validateIBAN(iban.slice(0,4)+'-'+iban.slice(5)).reason,'invalid_character');
    assert.ok(!JSON.stringify(valid).includes(iban));
    assert.equal(validateIBANRequest({iban}).status,'VALID_STRUCTURE');
  });
  const pos=[...pattern.matchAll(/(\d+)!([nac])/g)].findIndex(t=>t[2]!=='c');
  if(pos>=0)test(`${country} BBAN class invalid even with mathematically correct checksum`,()=>{
    const tokens=[...pattern.matchAll(/(\d+)!([nac])/g)];const idx=tokens.slice(0,pos).reduce((a,t)=>a+Number(t[1]),0);const bban=iban.slice(4);const illegal=tokens[pos][2]==='n'?'X':'7';const bad=makeIBAN(country,bban.slice(0,idx)+illegal+bban.slice(idx+1));
    assert.equal(BigInt(decimal(bad.slice(4)+bad.slice(0,4)))%97n,1n);
    assert.equal(validateIBAN(bad).reason,'wrong_country_bban_format');
  });
}
test('unknown country is indeterminate, not a fraud or account proof',()=>{const r=validateIBAN(makeIBAN('ZZ','77777777777777'));assert.equal(r.status,'INDETERMINATE');assert.equal(r.valid_structure,null);assert.equal(r.execution_authorized,false);});
test('strict hostile/malformed inputs and bounded parsing',()=>{
  const valid=synthetic.find(x=>x[0]==='FR')[2];
  for(const x of [undefined,null,123,{},[],new String(valid),'',' '.repeat(65),valid+'\n',valid+'\t',valid.replace('F','Ｆ'),valid.replace('7','７'),valid.slice(0,4)+'\u200b'+valid.slice(4),valid.replace('7','\u00a0'),valid.toLowerCase()+'\u0000'])assert.notEqual(validateIBAN(x).status,'VALID_STRUCTURE');
  for(const x of [null,[],{iban:valid,extra:true},{IBAN:valid},Object.create({iban:valid}),{get iban(){throw Error('must not evaluate getter');}}])assert.equal(validateIBANRequest(x).reason,'invalid_request');
});
test('check digits 00, 01 and 99 cannot be canonical even if modulo 97 would pass',()=>{
  const iban=synthetic[0][2];for(const d of ['00','01','99'])assert.equal(validateIBAN(iban.slice(0,2)+d+iban.slice(4)).reason,'noncanonical_check_digits');
});
test('same-length corruption must not leak supplied IBAN or authorize execution',()=>{
  const v=synthetic.find(x=>x[0]==='FR')[2];const out=validateIBAN(v.slice(0,-1)+'8');assert.equal(out.status,'INVALID_STRUCTURE');assert.equal(out.execution_authorized,false);assert.ok(!JSON.stringify(out).includes(v));
});
