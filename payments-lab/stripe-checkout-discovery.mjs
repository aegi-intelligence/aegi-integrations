// Discovery only: never creates a Checkout session, charges, or provisions access.
export function stripeCheckoutOffer(env = {}) {
  if (env.AEGI_ENABLE_STRIPE_CHECKOUT !== "1" || typeof env.AEGI_STRIPE_WORKFLOW_GUARD_URL !== "string") return null;
  let url;
  try { url = new URL(env.AEGI_STRIPE_WORKFLOW_GUARD_URL); } catch { return null; }
  // Accept only canonical Stripe-hosted live Payment Links; never sandbox links or arbitrary redirects.
  if (url.protocol !== "https:" || url.host !== "buy.stripe.com" ||
      url.username || url.password || url.search || url.hash ||
      !/^\/[A-Za-z0-9]+\/?$/.test(url.pathname)) return null;
  return {
    id: "aegi-workflow-guard",
    name: "AEGI Workflow Guard V1.0",
    kind: "downloadable_software",
    checkout_provider: "stripe",
    purchase_url: url.href,
    advertised_price: {currency: "USD", amount: 49, billing: "one_time", taxes_may_apply: true},
    price_authority: "Review final price, currency, taxes and license at Stripe Checkout before authorizing payment.",
    delivery: "Separate software purchase; does not include hosted API credits or Apify usage.",
    human_approval_required: true,
    automatic_payments: false,
    execution_authorized: false
  };
}
export function stripeCheckoutDiscovery(req, env) {
  const headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"};
  if (req.method !== "GET") return Response.json({error: "GET required"}, {status: 405, headers: {...headers, Allow: "GET"}});
  const offer = stripeCheckoutOffer(env);
  return Response.json(offer || {error: "Stripe checkout not available"}, {status: offer ? 200 : 503, headers});
}
