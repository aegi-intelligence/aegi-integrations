// Pure policy: never equate invoice status or carried balance with cash.
export function classifyCollection({invoice,expectedCustomer,expectedSubtotal,payment,authorizedBudgetMinor}){
 if(!invoice||invoice.livemode!==true||invoice.customer!==expectedCustomer||invoice.currency!=="usd"||invoice.subtotal!==expectedSubtotal||!Number.isSafeInteger(authorizedBudgetMinor)||![invoice.total,invoice.amount_due,invoice.amount_paid,invoice.amount_remaining].every(x=>Number.isSafeInteger(x)&&x>=0))return {status:"unverified",cash_verified:false};
 if(invoice.total>authorizedBudgetMinor||invoice.amount_due>authorizedBudgetMinor||invoice.amount_paid>authorizedBudgetMinor)return {status:"budget_exceeded",cash_verified:false};
 if(invoice.status==="paid"&&invoice.amount_paid===0)return {status:"no_cash_received",cash_verified:false};
 if(invoice.status==="paid"&&invoice.amount_remaining===0&&invoice.amount_paid>0&&payment?.livemode===true&&payment.customer===expectedCustomer&&payment.currency==="usd"&&payment.status==="succeeded"&&payment.amount_received===invoice.amount_paid&&payment.invoiceLinked===true)return {status:"cash_received",cash_verified:true,amount_minor:invoice.amount_paid};
 return {status:"unverified",cash_verified:false};
}
