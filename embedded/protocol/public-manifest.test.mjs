import test from 'node:test';
import assert from 'node:assert/strict';
import {validationManifest} from './public-manifest.mjs';
test('discovery never advertises a draft or lab as a payable service',()=>{
 const m=validationManifest();
 assert.equal(m.contract.hosted_contract_endpoint,null);
 assert.equal(m.contract.adopted_standard,false);
 assert.equal(m.execution_authorized,false);
 assert.equal(m.mpp,'lab_only');assert.equal(m.ap2,'lab_only');
 assert.deepEqual(m.live_services.map(s=>s.path),['/validate-json','/verify-transfer']);
 assert.ok(m.live_services.every(s=>s.protocol==='x402'&&s.x402_version===2&&s.contract_version===null));
 assert.ok(m.adapters.every(a=>a.status.startsWith('experimental_')));
});
