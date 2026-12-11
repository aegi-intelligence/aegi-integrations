import {runLedger} from "./financial-ledger.mjs";
import {makeRpc} from "./financial-reconciliation.mjs";
import {resolve} from "node:path";
import {homedir} from "node:os";
import {mkdir} from "node:fs/promises";
try{
 const args=process.argv.slice(2);
 if(args.length>1||(args.length===1&&!/^\d+$/.test(args[0])))throw Error("usage: node run-financial-ledger.mjs [INITIAL_BLOCK]");
 const folder=resolve(homedir(),".aegi-financial");
 await mkdir(folder,{recursive:true,mode:0o700});
 const result=await runLedger({file:resolve(folder,"base-usdc-ledger.json"),initialBlock:args[0],
  rpc:makeRpc(process.env.AEGI_BASE_READ_RPC||"https://base-rpc.publicnode.com"),token:process.env.AEGI_FINANCIAL_EXPORT_TOKEN});
 console.log(JSON.stringify(result,null,2));
}catch(e){console.error("Ledger not advanced; check local lock, configuration and RPC:",e.message);process.exitCode=1;}
