// Temporary, deterministic sandbox-only fixture import during the isolated Worker deploy.
// No commercial asset or secret is read or changed. Remove build hook before live launch.
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
if (process.env.WRANGLER_COMMAND !== "deploy") process.exit(0);
const cfg = JSON.parse(readFileSync(new URL("./wrangler.jsonc", import.meta.url), "utf8"));
if (cfg.name !== "aegi-stripe-delivery" || cfg.vars.DELIVERY_MODE !== "test") throw Error("Sandbox-only upload");
const account = "fe858adc0ac7a3e7cb38e24f33cc8e55";
if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_ACCOUNT_ID !== account) throw Error("Unexpected account");
const fixture = Buffer.from("UEsDBBQAAAAIAP05jl19gVqNjAAAALcAAAAPAAAAUkVBRE1FLVRFU1QudHh0NY5BCsJADEX3PcU/gHbhDQRF3FovEDMZGmhnSpLWensHxN3n8+C98/V2xxCmi+Aik25iHxzhVNKr7gjxQNY9VpPuOaqDjMdGgWsJ0uIote15FmOlCV5zvMnkADZJUqKdfkA18OpRG4ZEQX03rMzintcJJiy6BJpbs4pjMd0oBI8T0r9Jyy9mrkn67gtQSwECFAMUAAAACAD9OY5dfYFajYwAAAC3AAAADwAAAAAAAAAAAAAAgAEAAAAAUkVBRE1FLVRFU1QudHh0UEsFBgAAAAABAAEAPQAAALkAAAAAAA==","base64");
const expected="223d7d27f36bb1e5a09b3e76410e1b002c9fa1d79c034bf4acc5c2090e86a5da";
const digest=b=>createHash("sha256").update(b).digest("hex");
if(digest(fixture)!==expected)throw Error("Fixture checksum mismatch");
const temp=mkdtempSync(join(tmpdir(),"aegi-fixture-"));
const source=join(temp,"test.zip"),dest=join(temp,"readback.zip");
const object="aegi-commercial-assets/workflow-guard-test-fixture.zip";
const run=(args)=>{const r=spawnSync(process.platform==="win32"?"npx.cmd":"npx",["--yes","wrangler","r2","object",...args,"--remote"],{env:{...process.env,CLOUDFLARE_ACCOUNT_ID:account},stdio:"inherit",timeout:60000});if(r.status!==0)throw Error("R2 fixture operation failed");};
try {writeFileSync(source,fixture);run(["put",object,"--file",source,"--content-type","application/zip"]);run(["get",object,"--file",dest]);if(digest(readFileSync(dest))!==expected)throw Error("R2 readback checksum mismatch");console.log("AEGI sandbox fixture imported and verified: "+expected);}
finally {rmSync(temp,{recursive:true,force:true});}
