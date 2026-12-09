import test from 'node:test';
import assert from 'node:assert/strict';
import { createMppChallengeLab } from './mpp-challenge.mjs';

const fixture = { recipient: '0x' + '1'.repeat(40), secretKey: 'offline-qualification-fixture-not-a-production-secret' };
const lab = createMppChallengeLab(fixture);
const url = 'https://aegi-lab.example.test/lab/mpp-challenge';
test('official SDK generates a native MPP payment challenge', async () => {
  const response = await lab(new Request(url));
  assert.equal(response.status, 402);
  assert.match(response.headers.get('www-authenticate') ?? '', /Payment\s/i);
  assert.equal(response.headers.get('payment-receipt'), null);
});
for (const name of ['Authorization','PAYMENT-SIGNATURE','X-PAYMENT','Idempotency-Key']) {
  test('lab refuses ' + name + ' before SDK execution', async () => {
    const response = await lab(new Request(url, {headers:{[name]:'synthetic-fixture'}}));
    assert.equal(response.status,501);
    assert.equal(response.headers.get('payment-receipt'),null);
  });
}
test('lab refuses missing configuration', () => {
  assert.throws(() => createMppChallengeLab({recipient:fixture.recipient}));
});
test('lab refuses POST and other paths', async () => {
  assert.equal((await lab(new Request(url,{method:'POST'}))).status,404);
  assert.equal((await lab(new Request('https://aegi-lab.example.test/validate-json'))).status,404);
});
