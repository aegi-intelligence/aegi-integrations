import {createHash} from 'node:crypto';
const fields=['contract_version','request_id','policy_id','policy_version','action_type'];
// Correlation predicate only; inputs "authenticated" and "timely" are trusted local results.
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
