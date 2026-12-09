import { Mppx, evm } from 'mppx/server';

// Qualification only. This module is not imported by the production Worker.
// It intentionally refuses every credential; it never verifies or settles funds.
// Use a dedicated testnet recipient and a dedicated challenge-signing secret.
export function createMppChallengeLab({ recipient, secretKey }) {
  if (!/^0x[0-9a-f]{40}$/i.test(recipient ?? '') ||
      /^0x0{40}$/i.test(recipient) ||
      typeof secretKey !== 'string' || secretKey.length < 32)
    throw new Error('testnet recipient and separate secret required');
  const mppx = Mppx.create({
    secretKey,
    methods: [evm.charge({
      currency: evm.assets.baseSepolia.USDC,
      recipient,
      // Required by the SDK even for challenge generation. Never settle in this lab.
      settle: async () => { throw new Error('Settlement disabled in qualification lab'); },
    })],
  });
  return async request => {
    if (new URL(request.url).pathname !== '/lab/mpp-challenge' || request.method !== 'GET')
      return Response.json({ error: 'unsupported lab request' }, {status: 404});
    if (request.headers.has('Authorization') || request.headers.has('PAYMENT-SIGNATURE') ||
        request.headers.has('X-PAYMENT') || request.headers.has('Idempotency-Key'))
      return Response.json({ error: 'lab cannot accept payment credentials' }, {status: 501});
    const result = await mppx.evm.charge({
      amount: '0.01',
      description: 'AEGI TESTNET qualification only - no production service',
    })(request);
    if (result.status !== 402)
      return Response.json({ error: 'unexpected lab result' }, {status: 503});
    return result.challenge;
  };
}
