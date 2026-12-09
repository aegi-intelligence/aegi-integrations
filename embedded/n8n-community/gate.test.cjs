const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Aegi } = require('./dist/nodes/Aegi/Aegi.node.js');

const record = { id: 'synthetic', action: 'simulate', amount: 25 };
const pass = [{ index: 0, status: 'PASS', issues: [] }];

function setup({enabled=false, input=record, response=pass}={}) {
  const calls = [];
  const node = new Aegi();
  const context = {
    getInputData: () => [{json:input}],
    getNodeParameter: () => enabled,
    getNode: () => ({name:'AEGI test', type:'aegi', typeVersion:1, position:[0,0], parameters:{}}),
    helpers: {
      httpRequestWithAuthentication: async function (credential, options) {
        calls.push({credential, options});
        if (response instanceof Error) throw response;
        return response;
      }
    }
  };
  return {node, calls, run: () => node.execute.call(context)};
}

test('node is not exposed as agent tool and hosted calls default off', async () => {
  const {node,calls,run}=setup();
  assert.equal(node.description.usableAsTool, undefined);
  assert.equal(node.description.properties.find(p=>p.name==='enableBillable').default,false);
  await assert.rejects(run(), /Billable validation is disabled/);
  assert.equal(calls.length,0);
});
test('explicit opt-in permits one simulated call with allowlisted fields', async () => {
  const {calls,run}=setup({enabled:true,input:{...record,extra:'not sent'}});
  const result=await run();
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].options.body.records,[record]);
  assert.deepEqual(result[0][0].json.record,record);
  assert.equal(result[0][0].json.status,'PASS');
});
test('negative and malformed replies block', async () => {
  for (const response of [[],null,[{index:0,status:'FAIL',issues:['bad']}],[{index:0,status:'INCOMPLETE',issues:[]}],[{index:1,status:'PASS',issues:[]}],[...pass,...pass],new Error('timeout')]) {
    const {calls,run}=setup({enabled:true,response});
    await assert.rejects(run());
    assert.equal(calls.length,1);
  }
});
test('bad input does not call remote validation', async () => {
  const {calls,run}=setup({enabled:true,input:{...record,amount:'25'}});
  await assert.rejects(run(), /Invalid ID, action or amount/);
  assert.equal(calls.length,0);
});
