import test from "node:test";
import assert from "node:assert/strict";
import {stripeCheckoutOffer, stripeCheckoutDiscovery} from "./stripe-checkout-discovery.mjs";
const env = {AEGI_ENABLE_STRIPE_CHECKOUT:"1",AEGI_STRIPE_WORKFLOW_GUARD_URL:"https://buy.stripe.com/abc123"};
const req = new Request("https://example.com/stripe-checkout");
test("closed by default and with missing URL", async () => {
  assert.equal(stripeCheckoutOffer({}), null);
  assert.equal(stripeCheckoutOffer({AEGI_ENABLE_STRIPE_CHECKOUT:"1"}), null);
  assert.equal(stripeCheckoutOffer({...env,AEGI_ENABLE_STRIPE_CHECKOUT:"0"}), null);
  assert.equal(stripeCheckoutDiscovery(req, {}).status,503);
});
test("reject test links, spoofing, credentials, query and non-HTTPS", () => {
  for (const url of ["https://buy.stripe.com/test_abc","https://buy.stripe.com.evil.example/a","https://x@buy.stripe.com/a","https://buy.stripe.com/a?x=1","https://buy.stripe.com/a#x","http://buy.stripe.com/a","https://buy.stripe.com:123/a"]) {
    assert.equal(stripeCheckoutOffer({...env,AEGI_STRIPE_WORKFLOW_GUARD_URL:url}), null);
  }
});
test("valid configured link is descriptive and never authorizes payment", async () => {
  const result = stripeCheckoutDiscovery(req,env);
  assert.equal(result.status,200);
  const data = await result.json();
  assert.equal(data.purchase_url,env.AEGI_STRIPE_WORKFLOW_GUARD_URL);
  assert.equal(data.human_approval_required,true);
  assert.equal(data.automatic_payments,false);
  assert.equal(data.execution_authorized,false);
  assert.equal(stripeCheckoutDiscovery(new Request(req.url,{method:"POST"}),env).status,405);
});
