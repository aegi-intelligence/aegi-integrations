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
 assert.deepEqual(decode(p),{sub:"synthetic-id",iss:"cdp",aud:["cdp_service"],nbf:1234567,exp:1234687,uri:"GET api.cdp.coinbase.com/platform/v2/x402/supported"});
 assert.ok(verify(null,Buffer.from(h+"."+p),publicKey,Buffer.from(s,"base64url")));
});
test("probe only performs fixed GET and returns sanitized capability result",async()=>{
 let calls=0;
 const r=await cdpReadOnlyProbe(env,async(url,o)=>{
  calls++;assert.equal(url,"https://api.cdp.coinbase.com/platform/v2/x402/supported");assert.equal(o.method,"GET");assert.equal(o.redirect,"error");assert.match(o.headers.Authorization,/^Bearer /);assert.equal(o.body,undefined);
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
