// Public machine-readable discovery only. No credentials, execution or new payment rail.
const repository="https://github.com/aegi-intelligence/aegi-integrations";
export function validationManifest(){
  return {
    name:"AEGI Embedded Validation",manifest_version:"1",contract:{
      version:"0.2",status:"experimental_draft",adopted_standard:false,
      hosted_contract_endpoint:null,
      specification:repository+"/blob/main/embedded/protocol/PRE-EXECUTION-VALIDATION-draft-0.2.md",
      conformance_vectors:repository+"/blob/main/embedded/protocol/correlation-vectors.json",
      authorization_and_payment_separate:true
    },
    adapters:[
      {runtime:"python",status:"experimental_source",source:repository+"/tree/main/embedded/python"},
      {runtime:"javascript",status:"experimental_source",source:repository+"/tree/main/embedded/javascript"},
      {runtime:"n8n",status:"experimental_workflow",source:repository+"/tree/main/embedded/n8n"},
      {runtime:"langchain-langgraph",status:"experimental_source",source:repository+"/tree/main/embedded/python"},
      {runtime:"openai-agents-sdk",status:"experimental_source",source:repository+"/tree/main/embedded/python"}
    ],
    live_services:[
      {path:"/validate-json",method:"POST",protocol:"x402",x402_version:2,contract_version:null},
      {path:"/verify-transfer",method:"POST",protocol:"x402",x402_version:2,contract_version:null}
    ],
    payment_discovery:"/.well-known/x402.json",execution_authorized:false,
    mpp:"lab_only",ap2:"lab_only"
  };
}
