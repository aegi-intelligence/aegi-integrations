import { sandboxTransaction } from "./paid-json-validation.mjs";

// Testnet only. Never accept mainnet assets in this adapter.
const network = "eip155:84532";
const asset = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const facilitator = "https://x402.org/facilitator";
const rpcUrl = "https://base-sepolia-rpc.publicnode.com";
const address = /^0x[0-9a-f]{40}$/i;
const txHash = /^0x[0-9a-f]{64}$/i;
const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const authTopic = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const topic = x => "0x" + x.toLowerCase().slice(2).padStart(64,"0");
const json = (body,status=200,headers={}) => Response.json(body,{status,headers:{"Cache-Control":"private, no-store",...headers}});
const enabled = env => env.AEGI_ENABLE_JSON_TESTNET === "1" && env.AEGI_ENABLE_MAINNET_SETTLEMENT === "0";
async function post(url,body){
  const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error("upstream_http");
  return res.json();
}
async function rpc(method,params){
  const response=await post(rpcUrl,{jsonrpc:"2.0",id:1,method,params});
  if(response.error)throw Error("rpc_error");
  return response.result;
}
async function digest(s){
  const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}
async function parseRequest(req){
  const reader=req.body?.getReader();
  if(!reader)throw Error("body_required");
  let size=0;const chunks=[];
  for(;;){
    const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;
    if(size>8192){await reader.cancel();throw Error("body_too_large");}
    chunks.push(value);
  }
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
async function confirm(receipt,requirements,authorization){
  const [chain,record,finalized]=await Promise.all([
    rpc("eth_chainId",[]),rpc("eth_getTransactionReceipt",[receipt.transaction]),rpc("eth_getBlockByNumber",["finalized",false])
  ]);
  if(chain!=="0x14a34"||!record||record.status!=="0x1"||record.transactionHash.toLowerCase()!==receipt.transaction.toLowerCase()||!finalized||BigInt(record.blockNumber)>BigInt(finalized.number))return false;
  const block=await rpc("eth_getBlockByNumber",[record.blockNumber,false]);
  if(block?.hash!==record.blockHash)return false;
  const logs=record.logs.filter(l=>!l.removed&&l.address.toLowerCase()===asset);
  const transfers=logs.filter(l=>l.topics.length===3&&l.topics[0]===transferTopic&&l.topics[1].toLowerCase()===topic(authorization.from)&&l.topics[2].toLowerCase()===topic(requirements.payTo)&&BigInt(l.data)===BigInt(requirements.amount));
  const authorizations=logs.filter(l=>l.topics.length===3&&l.topics[0]===authTopic&&l.topics[1].toLowerCase()===topic(authorization.from)&&l.topics[2].toLowerCase()===authorization.nonce.toLowerCase());
  return transfers.length===1&&authorizations.length===1;
}

export function paidJsonRoute(req,env){
  if(!enabled(env))return json({error:"sandbox_disabled"},404);
  if(req.method!=="POST")return json({error:"POST_required"},405,{Allow:"POST"});
  if(!address.test(env.AEGI_TEST_RECIPIENT??"")||/^0x0{40}$/i.test(env.AEGI_TEST_RECIPIENT))return json({error:"test_recipient_unavailable"},503);
  return env.AEGI_PAYMENT_JOURNAL.getByName("json-validation-testnet-v1").fetch(req);
}

export async function paidJsonJournal(req,env,ctx){
  if(!enabled(env)||req.method!=="POST")return json({error:"sandbox_disabled"},404);
  const payTo=env.AEGI_TEST_RECIPIENT?.toLowerCase();
  if(!address.test(payTo??"")||/^0x0{40}$/i.test(payTo))return json({error:"test_recipient_unavailable"},503);
  let input;
  try{input=await parseRequest(req);}catch(e){return json({error:"invalid_or_oversized_body"},e.message==="body_too_large"?413:400);}
  const resource=new URL("/validate-json-testnet",req.url).href;
  let proof=null;
  const header=req.headers.get("PAYMENT-SIGNATURE");
  if(header&&header.length<=8192){try{proof=JSON.parse(atob(header));}catch{}}
  // Keep unsigned quote probes available, but pause all signed submissions during security review.
  if(proof !== null && env.AEGI_ENABLE_SIGNED_TEST_PAYMENTS !== "1")return json({error:"signed_payments_suspended_pending_security_review"},503);
  const sql=ctx.storage.sql;
  sql.exec("CREATE TABLE IF NOT EXISTS json_payments (id TEXT PRIMARY KEY, digest TEXT NOT NULL, verdict TEXT NOT NULL, state TEXT NOT NULL, receipt TEXT)");
  const load=id=>sql.exec("SELECT * FROM json_payments WHERE id = ?",id).toArray()[0];
  const journal={
    async get(id){
      const row=load(id);if(!row)return undefined;
      // Recover a known submitted transfer without settling a second time.
      if(row.state==="pending"&&row.receipt&&proof?.payload?.authorization){
        const receipt=JSON.parse(row.receipt);
        const a=proof.payload.authorization;
        const expected={payTo,amount:String(input.records.length*1000)};
        const expectedDigest=await digest(JSON.stringify({resource,input,amount:expected.amount,signature:proof.payload.signature}));
        if(expectedDigest===row.digest&&await confirm(receipt,expected,a)){
          await this.complete(id,{network,transaction:receipt.transaction,amount:expected.amount});
          return {digest:row.digest,verdict:JSON.parse(row.verdict),state:"settled",receipt:JSON.parse(load(id).receipt)};
        }
      }
      return {digest:row.digest,verdict:JSON.parse(row.verdict),state:row.state,receipt:row.receipt?JSON.parse(row.receipt):null};
    },
    async reserve(id,row){
      const inserted=sql.exec("INSERT OR IGNORE INTO json_payments (id,digest,verdict,state) VALUES (?,?,?,?) RETURNING id",id,row.digest,JSON.stringify(row.verdict),"pending").toArray();
      await ctx.storage.sync();
      return inserted.length===1;
    },
    async complete(id,receipt){
      sql.exec("UPDATE json_payments SET state = 'settled',receipt = ? WHERE id = ?",JSON.stringify(receipt),id);
      await ctx.storage.sync();
    }
  };
  const idOf=p=>network+":"+p.payload.authorization.from.toLowerCase()+":"+p.payload.authorization.nonce.toLowerCase();
  const envelope=(p,r)=>({x402Version:2,paymentPayload:p,paymentRequirements:r});
  const deps={
    mode:"sandbox",network,asset,payTo,resource,digest,journal,
    verify:async(p,r)=>{
      const a=p.payload.authorization,now=BigInt(Math.floor(Date.now()/1000));
      if(!/^\d{1,20}$/.test(a.validAfter??"")||!/^\d{1,20}$/.test(a.validBefore??"")||BigInt(a.validAfter)>=now||BigInt(a.validBefore)<=now)return {isValid:false};
      const verified=await post(facilitator+"/verify",envelope(p,r));
      return {...verified,isValid:verified.isValid===true&&String(verified.payer).toLowerCase()===a.from.toLowerCase()};
    },
    settle:async(p,r)=>{
      const receipt=await post(facilitator+"/settle",envelope(p,r));
      if(receipt.success===true&&receipt.network===network&&txHash.test(receipt.transaction??"")&&String(receipt.payer).toLowerCase()===p.payload.authorization.from.toLowerCase()){
        sql.exec("UPDATE json_payments SET receipt = ? WHERE id = ? AND state = 'pending'",JSON.stringify({network,transaction:receipt.transaction,payer:receipt.payer}),idOf(p));
        await ctx.storage.sync();
      }
      return receipt;
    },
    confirm
  };
  const result=await sandboxTransaction(input,proof,deps);
  const headers={};
  if(result.status===402)headers["PAYMENT-REQUIRED"]=btoa(JSON.stringify({x402Version:2,resource:result.body.resource,accepts:result.body.accepts}));
  if(result.status===200)headers["PAYMENT-RESPONSE"]=btoa(JSON.stringify({success:true,network,transaction:result.body.receipt.transaction,payer:proof.payload.authorization.from}));
  console.log(JSON.stringify({event:"json_payment_testnet",status:result.status,mode:"sandbox"}));
  return json({...result.body,mode:"testnet_only"},result.status,headers);
}
