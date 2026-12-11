// Private operator-only export. Disabled until a separate 256-bit secret is configured.
const tokenPattern=/^[0-9a-f]{64}$/;
const reply=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store","Pragma":"no-cache","X-Robots-Tag":"noindex, nofollow","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
async function equal(a,b){
 const enc=new TextEncoder();
 const [x,y]=await Promise.all([crypto.subtle.digest("SHA-256",enc.encode(a)),crypto.subtle.digest("SHA-256",enc.encode(b))]);
 let diff=0;const u=new Uint8Array(x),v=new Uint8Array(y);
 for(let i=0;i<u.length;i++)diff|=u[i]^v[i];return diff===0;
}
const parseCursor=s=>s!==null&&/^(0|[1-9][0-9]{0,15})$/.test(s)&&Number.isSafeInteger(Number(s))?Number(s):null;
export async function privateFinancialExport(req,env){
 if(env.AEGI_ENABLE_MAINNET_SETTLEMENT!=="1"||!tokenPattern.test(env.AEGI_FINANCIAL_EXPORT_TOKEN??""))return reply(404,{error:"not found"});
 const auth=req.headers.get("Authorization")??"";
 if(auth.length!==71||!auth.startsWith("Bearer ")||!await equal(auth.slice(7),env.AEGI_FINANCIAL_EXPORT_TOKEN))return reply(401,{error:"unauthorized"});
 if(req.method!=="GET")return reply(405,{error:"GET required"});
 const query=new URL(req.url).searchParams;
 if([...query.keys()].some(k=>!["after","ceiling"].includes(k))||query.getAll("after").length>1||query.getAll("ceiling").length>1)return reply(400,{error:"invalid cursor"});
 const after=query.has("after")?parseCursor(query.get("after")):0;
 const ceiling=query.has("ceiling")?parseCursor(query.get("ceiling")):null;
 if(after===null||(query.has("ceiling")&&ceiling===null)||(ceiling!==null&&ceiling<after)||(after!==0&&ceiling===null))return reply(400,{error:"invalid cursor"});
 try{
  const result=await env.AEGI_PAYMENT_JOURNAL.getByName("eip155:8453").financialPage(after,ceiling);
  return reply(200,result);
 }catch{return reply(503,{error:"journal unavailable"});}
}
