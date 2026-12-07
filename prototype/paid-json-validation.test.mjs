import {validateInput,sandboxTransaction} from './paid-json-validation.mjs';
async function runTests(){
 const asset="0x"+"1".repeat(40),payTo="0x"+"2".repeat(40),from="0x"+"3".repeat(40),nonce="0x"+"4".repeat(64),transaction="0x"+"5".repeat(64),resource="https://sandbox.invalid/validate-json",network="eip155:84532";
 const input={records:[{id:"a"},{id:"a"}],requiredFields:["id"]};
 const proof={x402Version:2,resource:{url:resource},accepted:{scheme:"exact",network,asset,payTo,amount:"2000"},payload:{signature:"mock-only",authorization:{from,to:payTo,value:"2000",nonce}}};
 function setup(){let charges=0;const rows=new Map();return {get charges(){return charges},mode:"sandbox",network,asset,payTo,resource,digest:async s=>s,verify:async()=>({isValid:true}),settle:async()=>{charges++;return {success:true,network,transaction,payer:from}},confirm:async()=>true,journal:{get:async id=>rows.get(id),reserve:async(id,row)=>{if(rows.has(id))return false;rows.set(id,row);return true;},complete:async(id,receipt)=>{Object.assign(rows.get(id),{state:"settled",receipt});}}};}
 const checks=[];function check(name,condition){if(!condition)throw Error(name);checks.push(name)}
 let d=setup();check("no payment => 402, no settlement",(await sandboxTransaction(input,null,d)).status===402&&d.charges===0);
 check("invalid input => 400",(await sandboxTransaction({records:[],requiredFields:["id"]},proof,d)).status===400&&d.charges===0);
 check("wrong amount => 402",(await sandboxTransaction(input,{...proof,accepted:{...proof.accepted,amount:"1"}},d)).status===402&&d.charges===0);
 check("wrong network => 402",(await sandboxTransaction(input,{...proof,accepted:{...proof.accepted,network:"eip155:8453"}},d)).status===402&&d.charges===0);
 check("mainnet mode rejected",(await sandboxTransaction(input,proof,{...d,mode:"production"})).status===503&&d.charges===0);
 const first=await sandboxTransaction(input,proof,d);check("settled => verdict and receipt",first.status===200&&first.body.status==="FAIL"&&first.body.anomalies[0].code==="duplicate_id"&&d.charges===1);
 check("same authorization and request => replay without charge",(await sandboxTransaction(input,proof,d)).body.recovered===true&&d.charges===1);
 check("same authorization different payload => 409",(await sandboxTransaction({records:[{id:"a"},{id:"b"}],requiredFields:["id"]},proof,d)).status===409&&d.charges===1);
 d=setup();d.verify=async()=>({isValid:false});check("invalid signature => no settlement",(await sandboxTransaction(input,proof,d)).status===402&&d.charges===0);
 d=setup();d.confirm=async()=>false;check("unconfirmed payment => no verdict",(await sandboxTransaction(input,proof,d)).status===409&&d.charges===1);check("pending replay does not settle again",(await sandboxTransaction(input,proof,d)).status===409&&d.charges===1);
 d=setup();const results=await Promise.all([sandboxTransaction(input,proof,d),sandboxTransaction(input,proof,d)]);check("concurrent authorization => one settlement",d.charges===1&&results.some(r=>r.status===200));
 check("missing fields detected",validateInput({records:[{id:"a"}],requiredFields:["id","amount"]}).status==="FAIL");
 check("valid input passes",validateInput({records:[{id:"a"}],requiredFields:["id"]}).status==="PASS");
 return checks;
}
console.log(await runTests());
