"""Offline AP2 reference SDK payment-mandate qualification only.
No production keys, credentials, network payments, or execution authority.
"""
import json
import secrets
import time
import unittest
from jwcrypto.jwk import JWK
from ap2.sdk.mandate import MandateClient
from ap2.sdk.payment_mandate_chain import PaymentMandateChain
from ap2.sdk.generated.open_payment_mandate import (
    AllowedPayees, AmountRange, OpenPaymentMandate,
)
from ap2.sdk.generated.payment_mandate import PaymentMandate
from ap2.sdk.generated.types.amount import Amount
from ap2.sdk.generated.types.merchant import Merchant
from ap2.sdk.generated.types.payment_instrument import PaymentInstrument

AUD = "https://aegi-lab.example.test"
MERCHANT = Merchant(id="aegi-lab", name="AEGI synthetic merchant")
INSTRUMENT = PaymentInstrument(type="card", id="synthetic", description="Offline fixture only")
def key(kid):
    return JWK.generate(kty="EC", crv="P-256", kid=kid)

class ReferenceSDK(unittest.TestCase):
    def setUp(self):
        self.now = int(time.time())
        self.issuer = key("lab-issuer")
        self.agent = key("lab-agent")
        self.root_public = JWK.from_json(self.issuer.export_public())
        self.nonce = secrets.token_urlsafe(32)
        self.tx = secrets.token_urlsafe(32)
        self.client = MandateClient()
        self.root = self.client.create(
            payloads=[OpenPaymentMandate(
                constraints=[AmountRange(currency="USD", min=1, max=1),
                             AllowedPayees(allowed=[MERCHANT])],
                cnf={"jwk": json.loads(self.agent.export_public())},
                iat=self.now-1, exp=self.now+120,
            )], issuer_key=self.issuer,
        )

    def present(self, **overrides):
        fields = dict(transaction_id=self.tx, payee=MERCHANT,
                      payment_amount=Amount(amount=1,currency="USD"),
                      payment_instrument=INSTRUMENT,
                      iat=self.now-1, exp=self.now+120)
        fields.update(overrides)
        return self.client.present(holder_key=self.agent, mandate_token=self.root,
            payloads=[PaymentMandate(**fields)], nonce=self.nonce, aud=AUD)

    def verify(self, token, *, trusted=None, nonce=None, aud=AUD, transaction=None):
        # Trust anchor and challenge values are verifier configuration, not token inputs.
        anchor = trusted if trusted is not None else self.root_public
        claims = self.client.verify(token=token, key_or_provider=lambda _: anchor,
            expected_aud=aud, expected_nonce=nonce if nonce is not None else self.nonce,
            current_time=self.now, clock_skew_seconds=0)
        if not isinstance(claims,list) or len(claims)!=2:
            raise ValueError("Unsupported chain")
        chain = PaymentMandateChain.parse(claims)
        for mandate in (chain.open_mandate,chain.closed_mandate):
            if mandate.iat is None or mandate.exp is None or not (
                mandate.iat <= self.now < mandate.exp and
                0 < mandate.exp-mandate.iat <= 300):
                raise ValueError("Invalid mandate lifetime")
        if chain.closed_mandate.exp > chain.open_mandate.exp:
            raise ValueError("Delegation lifetime widened")
        # Narrow lab profile: only two known constraints and synthetic card.
        if sorted(c.type for c in chain.open_mandate.constraints)!=[
            "payment.allowed_payees","payment.amount_range"]:
            raise ValueError("Unsupported constraint profile")
        if chain.closed_mandate.payment_instrument != INSTRUMENT:
            raise ValueError("Unsupported instrument")
        if chain.closed_mandate.pisp is not None or chain.closed_mandate.execution_date is not None:
            raise ValueError("Unsupported execution profile")
        violations = chain.verify(expected_transaction_id=transaction or self.tx)
        if violations:
            raise ValueError("Constraint violation")
        if chain.closed_mandate.payee != MERCHANT or chain.closed_mandate.payment_amount != Amount(amount=1,currency="USD"):
            raise ValueError("Merchant terms mismatch")
        return {"status":"LAB_PAYMENT_MANDATE_VERIFIED","execution_authorized":False}

    def test_valid(self):
        self.assertEqual(self.verify(self.present()),
            {"status":"LAB_PAYMENT_MANDATE_VERIFIED","execution_authorized":False})
    def test_amount(self):
        with self.assertRaises(Exception): self.verify(self.present(payment_amount=Amount(amount=2,currency="USD")))
    def test_currency(self):
        with self.assertRaises(Exception): self.verify(self.present(payment_amount=Amount(amount=1,currency="EUR")))
    def test_payee(self):
        with self.assertRaises(Exception): self.verify(self.present(payee=Merchant(id="other",name="Other")))
    def test_transaction(self):
        with self.assertRaises(Exception): self.verify(self.present(),transaction="other")
    def test_nonce(self):
        with self.assertRaises(Exception): self.verify(self.present(),nonce="wrong")
    def test_audience(self):
        with self.assertRaises(Exception): self.verify(self.present(),aud="https://other.example.test")
    def test_wrong_trust_anchor(self):
        with self.assertRaises(Exception): self.verify(self.present(),trusted=JWK.from_json(key("wrong").export_public()))
    def test_expired(self):
        with self.assertRaises(Exception): self.verify(self.present(iat=self.now-10,exp=self.now-1))
    def test_widened_lifetime(self):
        with self.assertRaises(Exception): self.verify(self.present(exp=self.now+180))

if __name__=="__main__":
    unittest.main(verbosity=2)
