import { cdpReadOnlyProbe } from "../payments-lab/cdp-auth-probe.mjs";
// Private read-only dashboard. Secrets must be provisioned in the Worker.
const headers={"Cache-Control":"private, no-store, max-age=0","Pragma":"no-cache","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
const response=(body,status=200,extra={})=>new Response(body,{status,headers:{...headers,"Content-Type":"text/plain; charset=utf-8",...extra}});
async function equal(a,b){
 const enc=new TextEncoder();
 const [x,y]=await Promise.all([crypto.subtle.digest("SHA-256",enc.encode(a)),crypto.subtle.digest("SHA-256",enc.encode(b))]);
 const u=new Uint8Array(x),v=new Uint8Array(y);let diff=0;for(let i=0;i<u.length;i++)diff|=u[i]^v[i];return diff===0;
}
async function metrics(env){
 if(!env.CLOUDFLARE_ANALYTICS_TOKEN)return {diagnostic:"Secret Cloudflare absent du Worker."};
 const end=new Date(),start=new Date(end.getTime()-86400000);
 const query="query Metrics($accountTag:string,$scriptName:string,$start:string,$end:string){viewer{accounts(filter:{accountTag:$accountTag}){workersInvocationsAdaptive(limit:1,filter:{scriptName:$scriptName,datetime_geq:$start,datetime_leq:$end}){sum{requests errors subrequests}}}}}";
 const variables={accountTag:"fe858adc0ac7a3e7cb38e24f33cc8e55",scriptName:"aegi-integrations",start:start.toISOString(),end:end.toISOString()};
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),15000);
 try{
 const r=await fetch("https://api.cloudflare.com/client/v4/graphql",{method:"POST",headers:{"Authorization":"Bearer "+env.CLOUDFLARE_ANALYTICS_TOKEN,"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({query,variables}),redirect:"error",signal:controller.signal});
 if(!r.ok)return {diagnostic:"Cloudflare HTTP "+r.status};const d=await r.json();if(d.errors?.length)return {diagnostic:"Requête GraphQL refusée (permissions ou schéma)."};
 const sum=d.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive?.[0]?.sum;
 if(!sum)return {diagnostic:"Aucune ligne de statistiques retournée."};
 if(!Number.isFinite(sum.requests))return {diagnostic:"Compteur de requêtes absent dans la réponse."};
 return {...sum,stamp:end.toISOString()};
 }catch(e){return {diagnostic:e?.name==="AbortError"?"Délai API dépassé (15 s).":e?.name==="TypeError"?"Erreur réseau ou requête incompatible avec le Worker.":"Erreur interne de récupération des statistiques."};}finally{clearTimeout(timer);}
}
export async function privateDashboard(req,env,optimismDiagnostic){
 if(!env?.AEGI_PRIVATE_PASSWORD||env.AEGI_PRIVATE_PASSWORD.length<32)return response("Espace privé non configuré.",503);
 const auth=req.headers.get("Authorization")||"";
 let credentials="";try{if(auth.startsWith("Basic ")&&auth.length<4096)credentials=atob(auth.slice(6));}catch{}
 if(!await equal(credentials,"aegi:"+env.AEGI_PRIVATE_PASSWORD))return response("Authentification obligatoire.",401,{"WWW-Authenticate":'Basic realm="AEGI Private", charset="UTF-8"'});
 if(req.method!=="GET")return response("Method not allowed",405,{"Allow":"GET"});
 if(new URL(req.url).pathname==="/private/cdp-check")return response(JSON.stringify(await cdpReadOnlyProbe(env)),200,{"Content-Type":"application/json; charset=utf-8"});
 if(new URL(req.url).pathname==="/private/optimism-check"){
  if(env.AEGI_ENABLE_MAINNET_SETTLEMENT==="1"||env.AEGI_ENABLE_CDP_TESTNET!=="1"||!env.AEGI_PAYMENT_JOURNAL||typeof optimismDiagnostic!=="function")return response("Not available",404);
  const tx=new URL(req.url).searchParams.get("tx");
  if(tx!==null&&!/^0x[0-9a-f]{64}$/i.test(tx))return response("Invalid transaction",400);
  const internal=new URL("https://journal.invalid/__internal/optimism-probe");
  if(tx)internal.searchParams.set("tx",tx);
  const [worker,journal]=await Promise.allSettled([optimismDiagnostic(tx),env.AEGI_PAYMENT_JOURNAL.getByName("eip155:84532").fetch(new Request(internal)).then(async r=>{if(!r.ok)throw Error("journal unavailable");return r.json()})]);
  return response(JSON.stringify({worker:worker.status==="fulfilled"?worker.value:{status:"unavailable"},journal:journal.status==="fulfilled"?journal.value:{status:"unavailable"},payment_executed:false}),200,{"Content-Type":"application/json; charset=utf-8"});
 }
 const m=await metrics(env);
 const fmt=n=>Number.isFinite(n)?n.toLocaleString("fr-FR"):"Non disponible";
 const cards=[["Invocations Worker (24 h)",fmt(m?.requests)],["Erreurs Worker (24 h)",fmt(m?.errors)],["Sous-requêtes (24 h)",fmt(m?.subrequests)],["Agents indépendants","Non attribués"],["Revenus Apify","Non connectés"],["Premier paiement indépendant","Non confirmé"]];
 const html='<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AEGI — Intelligence privée</title><style>body{background:#08121c;color:#e9f2f7;font:16px system-ui;margin:0}main{max-width:1000px;margin:auto;padding:28px 20px}h1{font-size:30px}small,p{color:#a6bbc9}a{color:#75d8ef}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px}.card{background:#102332;border:1px solid #294353;border-radius:12px;padding:20px}.value{font-size:25px;font-weight:700;color:#57dfba;margin-top:12px}.note{border-left:3px solid #d5a659;padding:14px;background:#14232e}</style></head><body><main><small>AEGI INTELLIGENCE / ACCÈS RESTREINT</small><h1>Centre de contrôle privé</h1><p>'+ (m?.stamp?"Statistiques interrogées : "+new Date(m.stamp).toLocaleString("fr-FR",{timeZone:"Europe/Paris"})+" (Paris)":m?.diagnostic??"Statistiques indisponibles.")+'</p><div class="grid">'+cards.map(([label,value])=>'<section class="card"><small>'+label+'</small><div class="value">'+value+'</div></section>').join("")+'</div><p class="note">Les invocations incluent les tests et les visites. Elles ne prouvent ni l’indépendance d’un agent ni un revenu. Les données financières et l’attribution des agents ne sont pas encore connectées.</p><p><a href="/dashboard">Retour au radar public</a></p></main></body></html>';
 return response(html,200,{"Content-Type":"text/html; charset=utf-8"});
}
