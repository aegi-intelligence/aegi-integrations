import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {executeContractValidated} from './aegi-contract.mjs';
function options(overrides={}) {return {allowCall:true,policyId:'integrity',policyVersion:'1',actionType:'create_order',
 fieldTypes:{id:'string',amount:'number'},requiredFields:['id','amount'],
 transport:async wire=>{const r=JSON.parse(wire.toString());return {reply:{contract_version:r.contract_version,request_id:r.request_id,policy_id:r.policy_id,policy_version:r.policy_version,action_type:r.action_type,request_sha256:createHash('sha256').update(wire).digest('hex'),status:'PASS',issues:[],audit_ref:'synthetic-only'}}},
 authenticate:async ()=>true,...overrides}}
const record={id:'fixture',amount:25};
test('contract PASS calls action with original immutable snapshot',async()=>{
 const input={...record},o=options(),send=o.transport;
 o.transport=async wire=>{input.amount=99;return send(wire)};
 assert.equal(await executeContractValidated(r=>{assert.ok(Object.isFrozen(r));return r.amount},input,o),25);
});
for(const [name,overrides,rec] of [
 ['disabled',{allowCall:false},record],['unknown field',{}, {...record,secret:'synthetic'}],
 ['unauthenticated',{authenticate:()=>false},record],['unavailable',{transport:()=>{throw Error('offline')}},record],
 ['wrong digest',{transport:async wire=>{const r=await options().transport(wire);r.reply.request_sha256='0'.repeat(64);return r}},record],
 ['negative verdict',{transport:async wire=>{const r=await options().transport(wire);r.reply.status='FAIL';return r}},record],
 ['late',{timeoutMs:1,transport:async wire=>{await new Promise(r=>setTimeout(r,25));return options().transport(wire)}},record]
])test(name,async()=>{let calls=0;await assert.rejects(executeContractValidated(()=>{calls++},rec,options(overrides)));assert.equal(calls,0)});
