// Opt-in READ-ONLY network qualification. No signing, sending or payment API.
// Public third-party test data from 2026-12-15/16:
// https://github.com/x402-foundation/x402/issues/4731
// https://github.com/hypeprinter007-stack/anchor-x402/tree/main/examples/x402-refund-proof
import assert from "node:assert/strict";
import { evaluatePilot, SETTLEMENT_PATH } from "./public-pilot.mjs";
const input = {
  transaction:"0x71620c1a5f1934e3c4a8d84a337da544557f10b39d4e86759a4487e494b18084",
  payer:"0x928932fC550ee636DFcC5BbD1f07fF11Ff7fb630",
  recipient:"0x127462e296fAc1A7F5cF33bA57bB2f0FFf5cD0B6",
  amount:"1000",nonce:"0x15ac48fb98721a46b4f178f6d096cefcc0b36eeca1d10eae4fe181f3672f13fb"
};
const cases=[
  ["paid",input,"MATCH"],
  ["wrong amount",{...input,amount:"1001"},"MISMATCH"],
  ["wrong recipient",{...input,recipient:input.payer},"MISMATCH"],
  ["wrong nonce",{...input,nonce:"0x1587a9a0e31a93065a142cb839d1c578974c5a96952000a5df3e55e36a447f21"},"MISMATCH"],
  ["cancelled",{...input,transaction:"0x874b29d0d1fb1258afef5cbf60469dd0640e967949278858d3399646f215e0e5",
    nonce:"0x0f7842df95882faf25129933df192e74d5682f2beba32b42cf7ebb23db09910c"},"MISMATCH"]
];
for(const [name,criteria,expected] of cases){
  const result=await evaluatePilot(SETTLEMENT_PATH,criteria);
  assert.equal(result?.status,expected,name+" (unavailable evidence is not a successful check)");
  assert.equal(result.execution_authorized,false);
  assert.equal(result.request_linked,false);
  console.log(name,result.status,result.reason);
}
