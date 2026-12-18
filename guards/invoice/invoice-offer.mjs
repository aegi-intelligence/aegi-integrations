import {evaluateInvoiceIntegrity} from './invoice-integrity.mjs';
export const INVOICE_PATH='/validate-invoice';
export const invoiceInputLimit=32768;
const id={type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$'};
const amount={type:'string',pattern:'^(0|[1-9][0-9]{0,17})$'};
const currency={type:'string',pattern:'^[A-Z]{3}$'};
const date={type:'string',format:'date',pattern:'^\\d{4}-\\d{2}-\\d{2}$'};
const iban={type:'string',minLength:1,maxLength:64,pattern:'^[A-Za-z0-9 ]+$'};
const digest={type:'string',pattern:'^sha256:[0-9a-f]{64}$'};
const exact=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
export const invoiceProperties={invoice:exact({invoiceId:id,purchaseOrderId:id,beneficiaryId:id,currency,netMinor:amount,taxMinor:amount,grossMinor:amount,issuedOn:date,dueOn:date,iban,documentDigest:digest}),approvedOrder:exact({purchaseOrderId:id,beneficiaryId:id,currency,approvedGrossMinor:amount,approvedIban:iban}),proposedPayment:exact({invoiceId:id,beneficiaryId:id,currency,amountMinor:amount,iban,paymentOn:date,documentDigest:digest}),paidInvoiceKeys:{type:'array',maxItems:100,items:exact({beneficiaryId:id,invoiceId:id})}};
// Deliberately invalid synthetic IBAN: conclusive FAIL fixture, never a real bank account.
const fakeIBAN='FR'+'00'+'0'.repeat(23),dg='sha256:'+'1'.repeat(64);
export const invoiceExample={invoice:{invoiceId:'SYNTH-INV-01',purchaseOrderId:'SYNTH-PO-01',beneficiaryId:'SYNTH-SUP-01',currency:'EUR',netMinor:'10000',taxMinor:'2000',grossMinor:'12000',issuedOn:'2026-12-01',dueOn:'2026-12-31',iban:fakeIBAN,documentDigest:dg},approvedOrder:{purchaseOrderId:'SYNTH-PO-01',beneficiaryId:'SYNTH-SUP-01',currency:'EUR',approvedGrossMinor:'12000',approvedIban:fakeIBAN},proposedPayment:{invoiceId:'SYNTH-INV-01',beneficiaryId:'SYNTH-SUP-01',currency:'EUR',amountMinor:'12000',iban:fakeIBAN,paymentOn:'2026-12-18',documentDigest:dg},paidInvoiceKeys:[]};
export const invoiceDescription='Private deterministic invoice-to-approved-order-to-proposed-payment consistency check. Compares full minor-unit amounts (net+tax=gross), currency, beneficiary reference, structural IBAN, dates, supplied document digest and supplied paid-history keys. Does not read bank accounts, authenticate evidence, verify legal/tax validity, or authorize payment. No raw invoice data retained, echoed, logged or sent to the facilitator. 0.01 USDC on Base per conclusive PASS/FAIL; invalid or unsupported input is not charged. Submit only in HTTPS JSON body; max 32768 bytes.';
export const invoiceOutput=evaluateInvoiceIntegrity(invoiceExample);
// JSON.parse alone accepts duplicate properties. Scan JSON tokens after successful
// parse, interpreting escaped member names before comparing within each object.
export function hasDuplicateJsonKeys(raw){
 const tokens=raw.matchAll(/"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|[{}\[\]:,]|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g);
 const stack=[];let previous=null;
 for(const token of tokens){const t=token[0];if(t===':'){const keys=stack.at(-1);if(!(keys instanceof Set)||!previous||!previous.startsWith('"'))return true;const k=JSON.parse(previous);if(keys.has(k))return true;keys.add(k);}else if(t==='{')stack.push(new Set());else if(t==='[')stack.push(null);else if(t==='}'||t===']')stack.pop();previous=t;}
 return false;
}
export function canonicalInvoiceInput(x){if(Array.isArray(x))return x.map(canonicalInvoiceInput);if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonicalInvoiceInput(x[k])]));return x;}
