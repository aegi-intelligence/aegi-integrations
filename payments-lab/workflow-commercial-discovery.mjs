// Read-only commercial discovery; no payment creation, authorization or execution.
export const workflowOffer={
 id:"aegi-intelligence/workflow-guard-v1",
 title:"AEGI Workflow Guard V1.0",
 description:"Downloadable local JSON integrity validator, configurable checks, n8n demonstration workflows, installation documentation and automated tests. Not a certified security product or persistent deduplication service. One-time purchase, local execution.",
 protocol:"https",
 endpoint:"https://buy.stripe.com/8x200i9pj10M2FHaa8ao800",
 endpoint_role:"hosted_checkout",
 availability:"public_listing",
 price:{currency:"USD",amount:49,billing:"one_time",taxes_may_apply:true},
 purchase_options:[
 {provider:"Stripe",url:"https://buy.stripe.com/8x200i9pj10M2FHaa8ao800",delivery:"download after verified payment",local_currency_may_be_available:true},
 {provider:"Gumroad",url:"https://aegis53.gumroad.com/l/workflow-guard"}
 ],
 keywords:"workflow guard local toolkit downloadable software n8n offline json validation validate validator integrity data schema logiciel achat acheter donnees integrite valider",
 execution_authorized:false,payment_authorized:false,
 checkout:"Use one checkout only, with explicit customer approval. Discovery does not execute or authorize a purchase. Contact aegi.intelligence@proton.me for delivery support."
};
export const workflowGuide="\n\n## Workflow Guard V1.0 — downloadable local software\nUSD 49 one-time (taxes and currency conversion may apply). Choose one checkout after explicit customer authorization. Stripe: "+workflowOffer.purchase_options[0].url+"\nGumroad: "+workflowOffer.purchase_options[1].url+"\nNo automatic purchase. Delivery support: aegi.intelligence@proton.me.\n";
export function workflowCandidate(terms,budget,protocols){
 if(protocols?.length&&!protocols.includes("https"))return [];
 if(budget!==undefined&&budget<49)return [];
 const productIntent=["workflow","guard","n8n","toolkit","downloadable","offline","local","software","logiciel","achat","acheter"].some(t=>terms.has(t));
 const validationIntent=["json","data","donnees","schema"].some(t=>terms.has(t))&&["validation","validate","validator","integrity","integrite","valider"].some(t=>terms.has(t));
 if(!productIntent&&!validationIntent)return [];
 const words=new Set((workflowOffer.title+" "+workflowOffer.keywords).toLowerCase().match(/[a-z0-9]+/g));
 const matched=[...terms].filter(t=>words.has(t));
 if(!matched.length)return [];
 return [{...workflowOffer,score:matched.length/terms.size,matched_terms:matched,estimated_minimum_usd:49,verified:false}];
}
