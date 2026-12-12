import {generateKeyPairSync,createPrivateKey,createHash,sign} from "node:crypto";
import {mkdirSync,writeFileSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {GUARD_URL} from "./hosted-guard.mjs";
const purposes=["mandate","budget","expectation","receipt"];
const token=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(x);
export function createOperatorKeys(directory,scope){
 if(!token(scope)||scope==="public-testnet-fixture"||scope.startsWith("preview-fixture-"))throw Error("Invalid operator scope");
 // A fresh private directory only. Never overwrite or print private keys.
 mkdirSync(directory,{mode:0o700});
 const keys=purposes.map(purpose=>{
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const rawPublicKey=publicKey.export({format:"jwk"}).x;
  const keyId="operator-"+createHash("sha256").update(scope+":"+purpose+":"+rawPublicKey).digest("hex").slice(0,32);
  writeFileSync(join(directory,purpose+".pem"),privateKey.export({format:"pem",type:"pkcs8"}),{mode:0o600,flag:"wx"});
  return {keyId,scope,purpose,rawPublicKey};
 });
 writeFileSync(join(directory,"public-keys.json"),JSON.stringify(keys,null,2)+"\n",{mode:0o600,flag:"wx"});
 return keys;
}
// Example host primitive only. The caller must independently verify each
// mandate, budget, expectation or receipt; this function is not a verifier.
export function signOperatorAssertion(directory,purpose,data,now=Date.now(),ttlMs=30000){
 if(!purposes.includes(purpose)||!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(ttlMs)||ttlMs<1||ttlMs>60000||now>Number.MAX_SAFE_INTEGER-ttlMs)throw Error("Invalid assertion context");
 const keys=JSON.parse(readFileSync(join(directory,"public-keys.json"),"utf8"));
 const k=keys.find(k=>k.purpose===purpose);
 if(!k||data?.scope!==k.scope)throw Error("Scope mismatch");
 const privateKey=createPrivateKey(readFileSync(join(directory,purpose+".pem")));
 const payload=Buffer.from(JSON.stringify({version:1,audience:GUARD_URL,purpose,scope:k.scope,issuedAtMs:now,expiresAtMs:now+ttlMs,data})).toString("base64url");
 const signature=sign(null,Buffer.from("AEGI-HOSTED-GUARD-V1."+k.keyId+"."+payload),privateKey).toString("base64url");
 return {keyId:k.keyId,payload,signature};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const [mode,scope,directory]=process.argv.slice(2);
 if(mode!=="init"||!scope||!directory)throw Error("Usage: node guards/operator-onboarding.mjs init OPERATOR_SCOPE NEW_PRIVATE_DIRECTORY");
 createOperatorKeys(directory,scope);
 console.log("Created four local key pairs. Share only public-keys.json through verified onboarding; retain all PEM files privately.");
}
