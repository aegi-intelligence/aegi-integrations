import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,verify} from "node:crypto";
import {supportedJwt,cdpReadOnlyProbe} from "./cdp-auth-probe.mjs";
import {privateDashboard} from "../radar/private-dashboard.mjs";
const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const jwk=privateKey.export({format:"jwk"});
const secret=Buffer.concat([Buffer.from(jwk.d,"base64url"),Buffer.from(jwk.x,"base64url")]).toString("base64");
const env={CDP_API_KEY_ID:"synthetic-id",CDP_API_KEY_SECRET:secret};
test("JWT has documented request binding and verifies against independent public key",async()=>{
 const jwt=await supportedJwt(env.CDP_API_KEY_ID,secret,1234567);
 const [h,p,s]=jwt.split(".");
 const decode=x=>JSON.parse(Buffer.from(x,"base64url").toString());
 assert.equal(decode(h).alg,"EdDSA");assert.equal(decode(h).kid,"synthetic-id");assert.match(decode(h).nonce,/^[0-9a-f]{32}$/);
 assert.deepEqual(decode(p),{sub:"synthetic-id",iss:"cdp",iat:1234567,nbf:1234567,exp:1234687,uris:["GET api.cdp.coinbase.com/platform/v2/x402/supported"]});
 assert.ok(verify(null,Buffer.from(h+"."+p),publicKey,Buffer.from(s,"base64url")));
});
test("probe only performs fixed GET and returns sanitized capability result",async()=>{
 let calls=0;
 const r=await cdpReadOnlyProbe(env,async(url,o)=>{
  calls++;assert.equal(url,"https://api.cdp.coinbase.com/platform/v2/x402/supported");assert.equal(o.method,"GET");assert.equal(o.redirect,"manual");assert.match(o.headers.Authorization,/^Bearer /);assert.equal(o.body,undefined);
  return Response.json({kinds:[{network:"eip155:8453",scheme:"exact",x402Version:2}],extra:"private upstream data"});
 });
 assert.equal(calls,1);assert.equal(r.base_mainnet_exact_v2,true);assert.equal(r.base_sepolia_exact_v2,false);assert.equal(r.payment_executed,false);
 assert.equal(JSON.stringify(r).includes("private upstream data"),false);
});
test("missing and rejected credentials fail safely",async()=>{
 const noFetch=()=>{throw Error("must not fetch")};
 assert.deepEqual(await cdpReadOnlyProbe({},noFetch),{status:"credentials_missing"});
 assert.deepEqual(await cdpReadOnlyProbe({...env,CDP_API_KEY_SECRET:"bad"},noFetch),{status:"credential_format_or_runtime_error"});
 assert.deepEqual(await cdpReadOnlyProbe(env,async()=>new Response(secret,{status:401})),{status:"upstream_rejected",http_status:401});
});
test("private route rejects unauthenticated and non-GET requests",async()=>{
 const password="synthetic-private-password-32-characters";
 const privateEnv={...env,AEGI_PRIVATE_PASSWORD:password};
 const url="https://example.test/private/cdp-check";
 assert.equal((await privateDashboard(new Request(url),privateEnv)).status,401);
 const headers={Authorization:"Basic "+btoa("aegi:"+password)};
 assert.equal((await privateDashboard(new Request(url,{method:"POST",headers}),privateEnv)).status,405);
});

test("classifies transport errors without exposing exception content",async()=>{
 for(const [name,message,reason] of [["TypeError","Illegal invocation: confidential","runtime_binding"],["TimeoutError","confidential","timeout"],["TypeError","confidential","network_or_runtime"]]){
  const r=await cdpReadOnlyProbe(env,async()=>{const e=new Error(message);e.name=name;throw e;});
  assert.equal(r.status,"upstream_request_error");assert.equal(r.reason,reason);assert.equal(r.payment_executed,false);assert.ok(!JSON.stringify(r).includes("confidential"));
 }
});
test("distinguishes redirects, non-JSON and incompatible schema",async()=>{
 assert.deepEqual(await cdpReadOnlyProbe(env,async()=>new Response(null,{status:302,headers:{Location:"https://example.invalid"}})),{status:"upstream_rejected",http_status:302});
 assert.equal((await cdpReadOnlyProbe(env,async()=>new Response("not JSON"))).status,"upstream_non_json_response");
 for(const data of [null,{}, {kinds:[null]}])assert.equal((await cdpReadOnlyProbe(env,async()=>Response.json(data))).status,"upstream_unexpected_schema");
});
test("default fetch preserves global receiver",async()=>{
 const original=globalThis.fetch;
 try{
  globalThis.fetch=function(url,options){assert.equal(this,globalThis);assert.equal(options.method,"GET");return Promise.resolve(Response.json({kinds:[]}));};
  assert.equal((await cdpReadOnlyProbe(env)).status,"supported_response_received");
 }finally{globalThis.fetch=original;}
});
