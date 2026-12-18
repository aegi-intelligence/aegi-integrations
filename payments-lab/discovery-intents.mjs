// Free deterministic catalog routing. No external classification, no payment,
// and no representation that a candidate authorizes or executes an operation.
// The score is a relative ranking signal, not confidence or success probability.
export const RANKING_VERSION="intent-v2";
export function discoveryTerms(query){
  return new Set(query.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().match(/[a-z0-9]+/g)||[]);
}
export const searchTags=Object.freeze({
  json:["json","schema","required fields","missing fields","duplicate identifiers","data integrity","integrite des donnees","champs obligatoires","datos json"],
  invoice:["invoice integrity","invoice verification","invoice before payment","purchase order match","invoice amount consistency","verification facture avant paiement","coherence facture","factura antes de pago"],
  iban:["iban","rib","bban","mod97","mod-97","bank account format","account checksum","structure iban","format bancaire","formato iban","iban pruefung"],
  transport:["transport guard","stale writes","stale snapshot","version conflict","optimistic concurrency","lost update","ecriture obsolete","conflit de version","revision"],
  settlement:["settlement evidence","settlement verification","base usdc","authorizationused","payment receipt on base","preuve de reglement","rapprochement on-chain","nonce"],
  transfer:["optimism","usdc transfer","finalized transfer","crypto transfer verification","transaction hash","preuve de transfert usdc","transfert optimism"],
  stripe:["stripe b2b","fiat billing","hosted json validation","monthly billing","facturation mensuelle","sans portefeuille crypto"],
  local:["workflow guard","offline json","local validator","n8n","downloadable toolkit","logiciel local","validation hors ligne"],
  apify:["apify","mcp","batch json","bulk record validation","validation par lots","json records"]
});
export function discoveryIntents(terms){
  const has=(...words)=>words.some(w=>terms.has(w));
  const all=(...words)=>words.every(w=>terms.has(w));
  const check=has("validate","validation","verify","verification","check","checking","integrity","integrite","valider","verifier","controle","control","validar","validacion","verificar","prufung","prufen","pruefen","validazione","verifica","validacao","verificacao","validare");
  const structure=has("format","structure","structural","structurale","checksum","mod97","bban","formatting","formatos","formato","estructura","estrutura","struktur","longueur","length");
  const ibanName=has("iban","rib","bban");
  const wrongRail=has("aba","ifsc","routing","bic")||(all("sort","code"))||all("swift","code");
  const account=(has("bank","banking","bancaire","bancaria","bancario","banco","banque","bankkonto")&&has("account","accounts","compte","cuenta","conta","konto","bankkonto"));
  const ibanOwnership=has("owner","ownership","holder","titulaire","titular","inhaber","beneficiary","beneficiaire","payee","existence","exists","active","belongs","appartient","titularidad")&&
    (has("owner","ownership","holder","titulaire","titular","inhaber","existence","exists","active","belongs","appartient","titularidad","identity","identite","name","nom","matching","match","correspondance")||all("verification","payee"));
  // Explicit structure makes the scope clear even if the request also mentions
  // a beneficiary; otherwise, never suggest structure as account/owner proof.
  const initiate=has("send","execute","initiate","envoyer","effectuer","emetrre","emettre","pagar","enviar","uberweisen","senden");
  const iban=(ibanName||(!wrongRail&&account&&structure))&&(!ibanOwnership||structure)&&(!initiate||check||structure);
  const banking=has("sepa","wero","iban","rib","bank","banking","bancaire","banque","banco","bancaria","cuenta","compte","fiat");
  const rails=["optimism","base","polygon","solana","ethereum","arbitrum","avalanche","bsc","tron","bitcoin","stellar"].filter(x=>terms.has(x));
  const crypto=has("usdc","crypto","blockchain","onchain","on-chain")||rails.length>0;
  const transferNoun=has("transfer","transfers","transfert","transferts","transferencia","transacao","uberweisung","transaction","transactions","refund","remboursement","transazione");
  const verifyTransfer=check||has("receipt","proof","evidence","preuve","justificatif","finalized","finalise","reconcile","rapprochement","reconciliation","hash","nonce")||has("usdc")&&transferNoun&&!initiate&&!has("pay","payer","pagar","send");
  const settleNoun=has("settlement","reglement","settled","settle","liquidacion","liquidacao","regolamento","abrechnung");
  const settleEvidence=verifyTransfer||has("evidence","receipt","preuve","justificatif","preuve","reconciliation","rapprochement");
  const explicitOther=rails.some(x=>x!=="base"&&x!=="optimism");
  const baseTarget=rails.includes("base"), optimismTarget=rails.includes("optimism");
  const crossChain=has("bridge","crosschain")||all("cross","chain");
  const nonUsdc=has("usdt","dai","eth","eurc","btc","wbtc","sol")&&!has("usdc");
  const settlement=!crossChain&&!nonUsdc&&!explicitOther&&!optimismTarget&&
    ((settleNoun&&settleEvidence&&(!banking||crypto))||(baseTarget&&crypto&&(transferNoun||has("receipt","nonce","authorizationused"))&&settleEvidence));
  const transfer=!crossChain&&!nonUsdc&&!explicitOther&&!baseTarget&&
    (optimismTarget&&(transferNoun||has("usdc"))&&verifyTransfer||!banking&&has("usdc")&&transferNoun&&verifyTransfer);
  const stale=has("stale","obsolete","obsoletes","obsoleta","obsoleto","outdated","veraltet","outofdate");
  const version=has("version","versions","revision","revisions","snapshot","snapshots","ecriture","ecritures","write","writes","update","updates","actualizacion","actualizaciones","schreibzugriff","stand");
  const conflict=has("conflict","conflicts","conflit","conflits","concurrency","concurrent","concurrence","concurrente","konflikt");
  const transport=all("transport","guard")||stale&&version||version&&conflict||all("lost","update")||all("optimistic","concurrency")||all("conditional","write")||all("conflit","version");
  const jsonExplicit=has("json","schema","schemas")||has("fields","field","champs","champ","campos","feld","felder")&&has("missing","required","obligatoire","obligatoires","manquant","manquants","null","blank","requis","requeridos")||has("duplicate","duplicates","doublon","doublons","duplicados","duplikate")&&has("id","ids","identifier","identifiers","identifiant","identifiants");
  const genericInvoice=has("invoice","facture","rechnung","factura","fattura","fatura")&&has("payment","paiement","pay","reglement","pago","zahlung","pagamento","validate","validation","verify","verification","integrity","integrite","verifier","valider","coherence","controle","validar","verificar");
  // Route only consistency checks that fit the caller-supplied invoice/order/payment contract.
  const invoice=genericInvoice&&!jsonExplicit&&!ibanOwnership&&!has("authenticity","authenticite","legal","juridique","fraud","fraude","ocr","pdf","extract","extraction","generate","generer","create","creation","compliance","conformite","ownership","owner","existence","taxrate","statutory")&&(check||has("match","matching","coherence","consistent","consistency","correspondance"))&&!initiate;
  const duplicatePayment=has("duplicate","duplicates","doublon","doublons","duplicado","duplicados","double")&&has("payment","payments","paiement","paiements","pago","zahlung","pagamento");
  const sensitiveTask=ibanName||account||transport||settlement||transfer||ibanOwnership||genericInvoice||duplicatePayment;
  const json=jsonExplicit||!sensitiveTask&&has("data","donnees","datos","daten","dati","dados","records","record","enregistrements","registros","datensatze","recordset")&&check;
  const explicitLocal=all("workflow","guard")||json&&has("n8n","toolkit","downloadable","offline","logiciel","software","local","locale")||has("n8n")&&has("workflow","toolkit","guard","validation");
  const explicitStripe=has("stripe","b2b")||json&&has("fiat","billing","facturation","invoicing","mensuel","mensuelle","monthly","recurring","recurrent","recurrente","contract","contrat","card","carte");
  const explicitApify=has("apify","mcp")&&json;
  // Do not infer the broad JSON service merely from a specific regulated task;
  // an explicit JSON/schema/field request still remains a valid separate need.
  return {iban,transport,settlement,transfer,invoice,json,explicitLocal,explicitStripe,explicitApify,uncoveredInvoice:genericInvoice&&!json,uncoveredDuplicatePayment:duplicatePayment&&!json,uncoveredOwner:ibanOwnership&&!structure};
}
const vocabulary={
 invoice:["invoice","facture","rechnung","factura","fattura","fatura","integrity","integrite","validation","validate","verification","verify","check","verifier","valider","payment","paiement","pay","reglement","purchase","order","commande","amount","montant","coherence","consistency","beneficiary","beneficiaire","match","matching","correspondance"],
 json:["json","schema","schemas","data","donnees","datos","daten","dati","dados","records","record","enregistrements","registros","datensatze","field","fields","champs","champ","campos","feld","felder","duplicate","duplicates","doublon","doublons","duplicados","id","ids","identifier","identifiers","identifiant","identifiants","required","missing","obligatoires","obligatoire","manquant","validation","validate","integrity","integrite","verification","verify","valider","verifier","apify","mcp"],
 iban:["iban","rib","bban","mod97","97","bank","banking","bancaire","banque","banco","bancaria","bancario","account","accounts","compte","cuenta","conta","konto","bankkonto","format","structure","structural","checksum","length","longueur","formato","estructura","estrutura","struktur","validation","validate","verification","verify","controle","verifier","prufung","pruefen"],
 transport:["transport","guard","stale","obsolete","obsoletes","obsoleta","obsoleto","outdated","veraltet","version","versions","revision","revisions","snapshot","snapshots","ecriture","ecritures","write","writes","update","updates","conflict","conflicts","conflit","conflits","concurrency","concurrent","concurrence","optimistic","lost","conditional","actualizacion","schreibzugriff"],
 settlement:["settlement","reglement","settled","settle","liquidacion","liquidacao","regolamento","abrechnung","evidence","verification","verify","receipt","proof","preuve","justificatif","base","usdc","nonce","authorizationused","hash","finalized","reconciliation","rapprochement","transaction","transfer","transfert"],
 transfer:["optimism","usdc","crypto","blockchain","transfer","transfers","transfert","transferts","transferencia","transaction","transactions","refund","remboursement","hash","recipient","finalized","finalise","proof","preuve","justificatif","reconciliation","rapprochement","verify","verification","validate","check","receipt"],
 local:["workflow","guard","n8n","toolkit","downloadable","offline","logiciel","software","local","locale","json","validation","validate","integrity","integrite"],
 stripe:["stripe","b2b","fiat","billing","facturation","invoicing","mensuel","mensuelle","monthly","recurring","recurrent","recurrente","contract","contrat","card","carte","json","schema","validation","validate","integrity","integrite"]
};
export function rankMatched(terms,kind,tier){
  const words=new Set(vocabulary[kind]??[]);
  const matched_terms=[...terms].filter(t=>words.has(t));
  // Intent tier dominates surface overlap; overlap breaks ties within a tier.
  return {score:Number((tier+0.049*matched_terms.length/terms.size).toFixed(6)),matched_terms,ranking_version:RANKING_VERSION};
}

