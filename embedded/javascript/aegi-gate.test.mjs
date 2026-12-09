import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeValidated, ValidationBlocked } from './aegi-gate.mjs';
const pass = [{ index: 0, status: 'PASS', issues: [] }];
const policy = { requiredFields: ['id', 'amount'], fieldTypes: { id: 'string', amount: 'number' }, allowPaidCall: true };
const record = { id: 'demo', amount: 42 };

test('PASS executes the exact frozen snapshot once', async () => {
  let calls = 0;
  const result = await executeValidated(snapshot => {
    calls++; assert.deepEqual(snapshot, record); assert.ok(Object.isFrozen(snapshot)); return 'done';
  }, record, { ...policy, transport: async p => { assert.deepEqual(p.records, [record]); return pass; } });
  assert.equal(result, 'done'); assert.equal(calls, 1);
});
for (const [name, response] of [
  ['FAIL', [{ index: 0, status: 'FAIL', issues: ['bad'] }]],
  ['INCOMPLETE', [{ index: 0, status: 'INCOMPLETE', issues: [] }]],
  ['empty', []], ['duplicate', [...pass, ...pass]], ['wrong index', [{ ...pass[0], index: 1 }]],
  ['malformed', null], ['PASS with issues', [{ ...pass[0], issues: ['bad'] }]],
]) test(`${name} blocks execution`, async () => {
  let calls = 0;
  await assert.rejects(executeValidated(() => calls++, record, { ...policy, transport: async () => response }), ValidationBlocked);
  assert.equal(calls, 0);
});
test('transport error blocks execution', async () => {
  let calls = 0;
  await assert.rejects(executeValidated(() => calls++, record, { ...policy, transport: async () => { throw Error('timeout'); } }), ValidationBlocked);
  assert.equal(calls, 0);
});
test('no paid opt-in means no transport or action', async () => {
  let calls = 0;
  await assert.rejects(executeValidated(() => calls++, record, { ...policy, allowPaidCall: false, transport: async () => { calls++; return pass; } }), ValidationBlocked);
  assert.equal(calls, 0);
});
test('unexpected fields and wrong types are blocked locally', async () => {
  let calls = 0;
  for (const bad of [{ ...record, secret: 'synthetic' }, { ...record, amount: '42' }, { id: 'demo' }, { ...record, amount: NaN }]) {
    await assert.rejects(executeValidated(() => calls++, bad, { ...policy, transport: async () => { calls++; return pass; } }), ValidationBlocked);
  }
  assert.equal(calls, 0);
});
test('mutating original input while validation runs cannot change executed snapshot', async () => {
  const input = { ...record };
  await executeValidated(snapshot => assert.equal(snapshot.amount, 42), input, { ...policy, transport: async p => { input.amount = 999; p.records[0].amount = 999; return pass; } });
});
