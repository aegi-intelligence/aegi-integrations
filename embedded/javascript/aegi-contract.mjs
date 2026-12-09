import {createHash, randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
const fields=['contract_version','request_id','policy_id','policy_version','action_type'];
export function correlationPass(requestBytes, expected, reply, {authenticated=false,timely=false}={}) {
  if(!(requestBytes instanceof Uint8Array)||!requestBytes.length||
    authenticated!==true||timely!==true||!expected||!reply||
    typeof expected!=='object'||typeof reply!=='object'||Array.isArray(reply)) return false;
  if(expected.contract_version!=='0.2'||fields.some(k=>
    typeof expected[k]!=='string'||!expected[k].trim()||reply[k]!==expected[k])) return false;
  return reply.request_sha256===createHash('sha256').update(requestBytes).digest('hex') &&
    reply.status==='PASS'&&Array.isArray(reply.issues)&&reply.issues.length===0&&
    typeof reply.audit_ref==='string'&&reply.audit_ref.trim().length>0;
}

// Experimental operator-owned gate. No default provider, credentials, retry or payment.
// The trusted transport and authentication verifier are supplied by the operator.
// Never map these callbacks or allowCall from untrusted agent input.
export async function executeContractValidated(action,record,{
  policyId,policyVersion,actionType,fieldTypes,requiredFields,timeoutMs=10000,
  allowCall=false,transport,authenticate
}={}) {
  const block=()=>{throw new Error('AEGI contract gate blocked');};
  if(allowCall!==true||typeof action!=='function'||typeof transport!=='function'||
    typeof authenticate!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000||
    !record||Object.getPrototypeOf(record)!==Object.prototype||!fieldTypes||
    Object.getPrototypeOf(fieldTypes)!==Object.prototype||!Array.isArray(requiredFields)||!requiredFields.length||
    [policyId,policyVersion,actionType].some(x=>typeof x!=='string'||!x.trim())) block();
  if(requiredFields.some(k=>typeof k!=='string'||!Object.hasOwn(record,k)||!Object.hasOwn(fieldTypes,k))) block();
  if(Object.values(fieldTypes).some(t=>!['string','number','boolean'].includes(t))) block();
  const entries=Object.entries(record);
  if(entries.some(([k,v])=>!Object.hasOwn(fieldTypes,k)||typeof v!==fieldTypes[k]||
     (typeof v==='string'&&!v.trim())||(typeof v==='number'&&!Number.isFinite(v)))) block();
  const snapshot=Object.freeze(Object.fromEntries(entries));
  const expected=Object.freeze({contract_version:'0.2',request_id:randomUUID(),
    policy_id:policyId,policy_version:policyVersion,action_type:actionType});
  const wire=Buffer.from(JSON.stringify({...expected,record:snapshot,deadline_ms:timeoutMs}),'utf8');
  const start=performance.now();
  // One invocation. A late reply cannot execute the action; transport must enforce its own deadline.
  let response, trusted=false;
  try {
    response=await transport(Buffer.from(wire),{timeoutMs});
    if(!response||typeof response!=='object') block();
    // Capture a private snapshot before external authentication; verify that same snapshot.
    response=structuredClone(response);
    trusted=(await authenticate(response,Buffer.from(wire)))===true;
  }catch{block();}
  if(!correlationPass(wire,expected,response?.reply,{
    authenticated:trusted,timely:performance.now()-start<timeoutMs
  })) block();
  return action(snapshot);
}
