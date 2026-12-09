import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {correlationPass} from '../javascript/aegi-contract.mjs';
const f=JSON.parse(readFileSync(new URL('./correlation-vectors.json',import.meta.url),'utf8'));
for(const c of f.cases) test(c.name,()=>{
 const reply={...f.context,...f.reply,...c.reply};
 assert.equal(correlationPass(Buffer.from(c.request??f.request,'utf8'),f.context,reply,{authenticated:c.authenticated??true,timely:c.timely??true}),c.result);
});
