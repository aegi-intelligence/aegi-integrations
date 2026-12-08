import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const workflow = JSON.parse(readFileSync(new URL('./AEGI-Reusable-Pre-Execution-Gate.json', import.meta.url), 'utf8'));
const get = name => workflow.nodes.find(n => n.name === name).parameters.jsCode;
const record = {id:'test', action:'simulate', amount:42};
const prepare = (items, enabled=false) => vm.runInNewContext('(function(){'+get('Prepare selected record').replace('const ENABLE_HOSTED_CALL = false;', 'const ENABLE_HOSTED_CALL = '+enabled+';')+'})()', {$input:{all:()=>items}});
const verify = rows => vm.runInNewContext('(function(){'+get('Verify AEGI Response')+'})()', {$input:{all:()=>rows.map(json=>({json}))}, $:()=>({first:()=>({json:{records:[record]}})})});
test('disabled by default',()=>assert.throws(()=>prepare([{json:record}]),/explicitly enable/));
test('invalid input blocks',()=>assert.throws(()=>prepare([{json:{id:'test'}}],true),/invalid/));
test('positive response returns original selected record',()=>assert.equal(verify([{index:0,status:'PASS',issues:[]}])[0].json.record.amount,42));
test('malformed, incomplete and denied results block',()=>{
 for(const rows of [[],[{}],[{index:0,status:'FAIL',issues:[]}],[{index:0,status:'INCOMPLETE',issues:[]}],[{index:0,status:'PASS',issues:['x']}],[{index:1,status:'PASS',issues:[]}],[{index:0,status:'PASS',issues:[]},{index:0,status:'PASS',issues:[]}]]) assert.throws(()=>verify(rows),/verification failed/);
});
test('workflow inactive and no error continuation',()=>{
 assert.equal(workflow.active,false);
 for(const node of workflow.nodes){assert.notEqual(node.continueOnFail,true);assert.ok(!node.onError || node.onError==='stopWorkflow');}
});
