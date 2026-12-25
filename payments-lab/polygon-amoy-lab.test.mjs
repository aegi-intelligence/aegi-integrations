import test from "node:test";
import assert from "node:assert/strict";
import {buildTestRequirements,selectTestRequirements} from "./polygon-amoy-lab.mjs";
const recipient="0x"+"1".repeat(40);
const polygon="eip155:80002", base="eip155:84532";
const amoyAsset="0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582";
const baseAsset="0x036cbd53842c5426634e7929541ec2318f3dcf7e";
// Synthetic token metadata for unit tests only; not an on-chain attestation.
const meta=(network,asset)=>({network,asset,name:"USDC",version:"2",decimals:6});
const p=()=>buildTestRequirements(polygon,recipient,meta(polygon,amoyAsset));
const b=()=>buildTestRequirements(base,recipient,meta(base,baseAsset));
test("testnets are separately pinned and use test amounts",()=>{
  assert.equal(p().asset,amoyAsset);assert.equal(b().asset,baseAsset);
  assert.equal(p().amount,"1000");assert.equal(b().amount,"1000");
});
test("reject mainnets, unknown networks and zero recipient",()=>{
  for(const n of ["eip155:137","eip155:8453","toString",null]) assert.throws(()=>buildTestRequirements(n,recipient,meta(polygon,amoyAsset)));
  assert.throws(()=>buildTestRequirements(polygon,"0x"+"0".repeat(40),meta(polygon,amoyAsset)));
});
test("reject unqualified metadata",()=>{
  for(const m of [null,meta(base,baseAsset),{...meta(polygon,amoyAsset),decimals:18},{...meta(polygon,amoyAsset),version:"1"}])
    assert.throws(()=>buildTestRequirements(polygon,recipient,m));
});
test("select exactly one trusted network option",()=>{
  assert.deepEqual(selectTestRequirements(p(),[b(),p()]),p());
  assert.deepEqual(selectTestRequirements(b(),[b(),p()]),b());
  assert.throws(()=>selectTestRequirements(p(),[p(),p()]));
});
test("reject altered asset, network, recipient, amount, scheme or domain",()=>{
  for(const change of [{asset:baseAsset},{network:base},{payTo:"0x"+"2".repeat(40)},{amount:"1"},{scheme:"upto"},{maxTimeoutSeconds:600},{extra:{name:"Other",version:"2"}},{extra:{name:"USDC",version:"1"}}])
    assert.throws(()=>selectTestRequirements({...p(),...change},[b(),p()]));
});
test("return detached trusted terms",()=>{
  const terms=p();const selected=selectTestRequirements(terms,[terms]);
  selected.extra.name="changed";assert.equal(terms.extra.name,"USDC");
});
