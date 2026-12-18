import { validateIBAN } from '../iban/iban-integrity.mjs';
// v0.1: caller-supplied invoice, approved purchase order/beneficiary, proposed
// payment and caller-supplied complete paid-invoice snapshot. No network or IO.
// Amounts are canonical decimal strings in the same currency minor unit.
const amount = x => typeof x === 'string' && /^(0|[1-9][0-9]{0,17})$/.test(x);
const id = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$/.test(x);
const currency = x => typeof x === 'string' && /^[A-Z]{3}$/.test(x);
const date = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10) === x;
const digest = x => typeof x === 'string' && /^sha256:[0-9a-f]{64}$/.test(x);
const iban = x => typeof x === 'string' && x.length <= 64 && /^[A-Za-z0-9 ]+$/.test(x) && x.trim().length > 0;
const canonicalIban = x => x.replace(/ /g,'').toUpperCase();
const exact = (x, fields) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype && Object.keys(x).length === fields.length && fields.every(k=>Object.hasOwn(x,k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(x,k),'value'));
const invoiceFields=['invoiceId','purchaseOrderId','beneficiaryId','currency','netMinor','taxMinor','grossMinor','issuedOn','dueOn','iban','documentDigest'];
const orderFields=['purchaseOrderId','beneficiaryId','currency','approvedGrossMinor','approvedIban'];
const paymentFields=['invoiceId','beneficiaryId','currency','amountMinor','iban','paymentOn','documentDigest'];
const scope='caller_supplied_invoice_order_payment_consistency';
function result(status, reasons){return {status,reasons,proof_scope:scope,input_authority:'caller_supplied',execution_authorized:false,payment_authorized:false,legal_authenticity:'not_checked',account_ownership:'not_checked',paid_history_authority:'not_checked',atomic_deduplication_required:true};}
export function validInvoiceInput(b){
 if(!exact(b,['invoice','approvedOrder','proposedPayment','paidInvoiceKeys']))return false;
 const {invoice:i,approvedOrder:o,proposedPayment:p,paidInvoiceKeys:h}=b;
 if(!exact(i,invoiceFields)||!exact(o,orderFields)||!exact(p,paymentFields)||!Array.isArray(h)||h.length>100)return false;
 if(![i.invoiceId,i.purchaseOrderId,i.beneficiaryId,o.purchaseOrderId,o.beneficiaryId,p.invoiceId,p.beneficiaryId].every(id))return false;
 if(![i.currency,o.currency,p.currency].every(currency)||![i.netMinor,i.taxMinor,i.grossMinor,o.approvedGrossMinor,p.amountMinor].every(amount))return false;
 if(![i.issuedOn,i.dueOn,p.paymentOn].every(date)||![i.iban,o.approvedIban,p.iban].every(iban)||![i.documentDigest,p.documentDigest].every(digest))return false;
 return h.every(k=>exact(k,['beneficiaryId','invoiceId'])&&id(k.beneficiaryId)&&id(k.invoiceId));
}
export function evaluateInvoiceIntegrity(b){
 if(!validInvoiceInput(b))return result('INVALID_INPUT',['invalid_request']);
 const {invoice:i,approvedOrder:o,proposedPayment:p,paidInvoiceKeys:h}=b;
 const issues=[];
 const check=(condition,reason)=>{if(!condition)issues.push(reason);};
 check(BigInt(i.netMinor)+BigInt(i.taxMinor)===BigInt(i.grossMinor),'invoice_arithmetic_mismatch');
 check(BigInt(i.grossMinor)>0n,'nonpositive_total');
 check(i.purchaseOrderId===o.purchaseOrderId,'purchase_order_mismatch');
 check(i.invoiceId===p.invoiceId,'invoice_reference_mismatch');
 check(i.beneficiaryId===o.beneficiaryId&&i.beneficiaryId===p.beneficiaryId,'beneficiary_reference_mismatch');
 check(i.currency===o.currency&&i.currency===p.currency,'currency_mismatch');
 check(i.grossMinor===o.approvedGrossMinor&&i.grossMinor===p.amountMinor,'amount_mismatch');
 check(i.issuedOn<=i.dueOn&&i.issuedOn<=p.paymentOn&&p.paymentOn<=i.dueOn,'date_outside_invoice_window');
 check(i.documentDigest===p.documentDigest,'document_digest_mismatch');
 check(canonicalIban(i.iban)===canonicalIban(o.approvedIban)&&canonicalIban(i.iban)===canonicalIban(p.iban),'beneficiary_iban_mismatch');
 check(!h.some(k=>k.beneficiaryId===i.beneficiaryId&&k.invoiceId===i.invoiceId),'invoice_already_in_supplied_paid_history');
 const ibanStatuses=[i.iban,o.approvedIban,p.iban].map(x=>validateIBAN(x).status);
 if(ibanStatuses.includes('INVALID_STRUCTURE'))issues.push('invalid_iban_structure');
 if(issues.length)return result('FAIL',issues);
 if(ibanStatuses.includes('INDETERMINATE'))return result('INDETERMINATE',['unsupported_iban_country']);
 return result('PASS',[]);
}
