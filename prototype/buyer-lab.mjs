// Buyer policy only. No imports, network, keys, or live payment adapter.
// Amounts are integer micro-USDC units. All authorizations are simulated.
export async function runBuyer({mission,catalog,transport,wallet,policy}){
 const trace=[];const log=(stage,detail={})=>trace.push({stage,...detail});
 const stop=(reason)=>({mode:"simulation_only",status:"BLOCKED",reason,trace});
 if(policy.mode!=="simulation_only"||wallet.mode!=="simulation_only"||transport.mode!=="simulation_only")return stop("simulation_only");
 if(!Array.isArray(mission.records)||mission.records.length<1||mission.records.length>100||!Array.isArray(mission.requiredFields)||!mission.requiredFields.length)return stop("invalid_mission");
 const count=mission.records.length;
 const offers=await catalog.search(mission.capability);
 log("discovery",{candidates:offers.length});
 const candidates=offers.filter(o=>Object.hasOwn(policy.providers,o.id)&&policy.providers[o.id].url===o.url&&o.capabilities.includes(mission.capability)&&Number.isSafeInteger(o.unitPrice)&&o.unitPrice>0&&Number.isSafeInteger(o.unitPrice*count)&&o.unitPrice*count<=policy.maxUnits&&o.unitPrice*count<=wallet.availableUnits()).sort((a,b)=>a.unitPrice-b.unitPrice);
 if(!candidates.length)return stop("no_approved_affordable_provider");
 const offer=candidates[0],trusted=policy.providers[offer.id],input={records:mission.records,requiredFields:mission.requiredFields};
 log("selection",{provider:offer.id});
 const response=await transport.request(offer.url,input,null);
 const q=response.body?.accepts?.[0],expected=offer.unitPrice*count;
 if(response.status!==402||response.body?.x402Version!==2||response.body?.resource?.url!==offer.url||response.body?.accepts?.length!==1||q?.scheme!=="exact"||q?.network!==policy.network||q?.asset?.toLowerCase()!==policy.asset.toLowerCase()||q?.payTo?.toLowerCase()!==trusted.recipient.toLowerCase()||q?.amount!==String(expected)||q.maxTimeoutSeconds!==60||q.extra?.name!=="USDC"||q.extra?.version!=="2")return stop("quote_rejected");
 log("quote_verified",{units:expected,network:q.network});
 // Simulated wallet reserves the full amount. No new authorization is requested on uncertain state.
 const proof=await wallet.authorize({quote:q,resource:response.body.resource,units:expected});
 log("authorization_simulated",{units:expected});
 let paid;
 try{paid=await transport.request(offer.url,input,proof);}catch{return stop("payment_state_unknown_reservation_retained");}
 if(paid.status!==200)return stop("payment_not_confirmed_reservation_retained");
 const b=paid.body,r=b?.receipt;
 if(!r||r.network!==policy.network||r.amount!==String(expected)||!/^0x[0-9a-f]{64}$/i.test(r.transaction??"")||!await wallet.verifyReceipt(r,proof))return stop("receipt_not_verified_reservation_retained");
 if(!["PASS","FAIL"].includes(b.status)||b.checked!==count||!Array.isArray(b.anomalies)||(b.status==="PASS"&&b.anomalies.length)||(b.status==="FAIL"&&!b.anomalies.length))return stop("verdict_invalid");
 log("receipt_verified_simulated",{units:expected,transaction:r.transaction});
 log("mission_decision",{verdict:b.status});
 return {mode:"simulation_only",status:"COMPLETE",provider:offer.id,verdict:b.status,checked:b.checked,simulatedUnits:expected,realMoneySpent:0,trace};
}
