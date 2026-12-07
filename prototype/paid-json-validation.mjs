// Isolated prototype: no network or production deployment. Payment adapters are injected.
// Sandbox quote: 0.001 test USDC per record, no startup fee. Not a published price.
export function validateInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("invalid_body");
  const {records,requiredFields}=input;
  if (!Array.isArray(records)||records.length<1||records.length>100||records.some(r=>!r||typeof r!=="object"||Array.isArray(r))) throw Error("invalid_records");
  if (!Array.isArray(requiredFields)||requiredFields.length<1||requiredFields.length>32||requiredFields.some(k=>typeof k!=="string"||!k.trim()||k.length>128)||new Set(requiredFields).size!==requiredFields.length) throw Error("invalid_required_fields");
  if (JSON.stringify(input).length>8192) throw Error("body_too_large");
  const anomalies=[],seen=new Set();
  for(let i=0;i<records.length;i++){
    const r=records[i];
    for(const k of requiredFields) if(!Object.prototype.hasOwnProperty.call(r,k)||r[k]===null||r[k]===undefined||typeof r[k]==="string"&&!r[k].trim()) anomalies.push({record:i,field:k,code:"missing_required"});
    if(Object.prototype.hasOwnProperty.call(r,"id")&&["string","number"].includes(typeof r.id)&&String(r.id).trim()){
      const id=typeof r.id+":"+String(r.id);
      if(seen.has(id)) anomalies.push({record:i,field:"id",code:"duplicate_id"});
      seen.add(id);
    }
  }
  return {status:anomalies.length?"FAIL":"PASS",checked:records.length,anomalies};
}

export async function sandboxTransaction(input,proof,deps){
  if(deps.mode!=="sandbox"||deps.network!=="eip155:84532") return {status:503,body:{error:"sandbox_only"}};
  let verdict;
  try { verdict=validateInput(input); } catch(e){return {status:400,body:{error:e.message}};}
  const amount=String(input.records.length*1000);
  const challenge={x402Version:2,resource:{url:deps.resource,description:"AEGI JSON validation (sandbox only)",mimeType:"application/json"},accepts:[{scheme:"exact",network:deps.network,asset:deps.asset,payTo:deps.payTo,amount,maxTimeoutSeconds:60,extra:{name:"USDC",version:"2"}}]};
  const req=challenge.accepts[0];
  const deny=()=>({status:402,body:{...challenge,error:"valid_payment_authorization_required"}});
  if(!proof)return deny();
  const a=proof.payload?.authorization,p=proof.accepted;
  const addr=/^0x[0-9a-f]{40}$/i,hash=/^0x[0-9a-f]{64}$/i;
  if(proof.x402Version!==2||proof.resource?.url!==deps.resource||!a||!p||!addr.test(a.from??"")||!hash.test(a.nonce??"")||typeof proof.payload.signature!=="string"||String(a.to).toLowerCase()!==req.payTo.toLowerCase()||a.value!==amount||p.scheme!==req.scheme||p.network!==req.network||String(p.asset).toLowerCase()!==req.asset.toLowerCase()||String(p.payTo).toLowerCase()!==req.payTo.toLowerCase()||p.amount!==amount)return deny();
  try{
    const id=deps.network+":"+a.from.toLowerCase()+":"+a.nonce.toLowerCase();
    const digest=await deps.digest(JSON.stringify({resource:deps.resource,input,amount,signature:proof.payload.signature}));
    const existing=await deps.journal.get(id);
    if(existing){
      if(existing.digest!==digest)return {status:409,body:{error:"authorization_reused_for_different_request"}};
      if(existing.state==="settled")return {status:200,body:{...existing.verdict,receipt:existing.receipt,recovered:true}};
      return {status:409,body:{error:"settlement_pending_review"}};
    }
    const verified=await deps.verify(proof,req);
    if(verified?.isValid!==true)return deny();
    if(!await deps.journal.reserve(id,{digest,verdict,state:"pending"}))return {status:409,body:{error:"settlement_pending_review"}};
    const receipt=await deps.settle(proof,req);
    if(receipt?.success!==true||receipt.network!==req.network||!hash.test(receipt.transaction??"")||String(receipt.payer).toLowerCase()!==a.from.toLowerCase())return {status:409,body:{error:"settlement_pending_review"}};
    if(await deps.confirm(receipt,req,a)!==true)return {status:409,body:{error:"settlement_pending_review"}};
    const safeReceipt={network:receipt.network,transaction:receipt.transaction,amount};
    await deps.journal.complete(id,safeReceipt);
    return {status:200,body:{...verdict,receipt:safeReceipt}};
  }catch{return {status:503,body:{error:"payment_state_unavailable_do_not_retry_with_new_authorization"}};}
}
