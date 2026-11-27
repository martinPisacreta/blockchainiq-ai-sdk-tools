import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { Buffer } from 'node:buffer';
import { requestPaidResource } from '../src/paid.js';
import { API_URL, type HttpFetch } from '../src/probe.js';
import { BASE_NETWORK, BASE_USDC } from '../src/payment-policy.js';

// This file runs in its own Node test process. Replace viem/accounts only
// within that process; no real account or cryptographic signature is created.
const fakeSignature = '0x' + 'ab'.repeat(65);
const sender = '0x1111111111111111111111111111111111111111';
const recipient = '0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e';
const accountModule = `
  import assert from 'node:assert/strict';
  export function privateKeyToAccount(key) {
    assert.equal(key, '0xunused-test-key');
    return {
      address: ${JSON.stringify(sender)},
      async signTypedData(input) {
        assert.deepEqual(input.domain, {
          name: 'USD Coin', version: '2', chainId: 8453,
          verifyingContract: ${JSON.stringify(BASE_USDC)},
        });
        assert.equal(input.primaryType, 'TransferWithAuthorization');
        assert.deepEqual(input.types.TransferWithAuthorization, [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' },
          { name: 'validBefore', type: 'uint256' },
          { name: 'nonce', type: 'bytes32' },
        ]);
        assert.equal(input.message.from, ${JSON.stringify(sender)});
        assert.equal(input.message.to, ${JSON.stringify(recipient)});
        assert.equal(input.message.value, 10000n);
        assert.equal(input.message.validBefore - input.message.validAfter, 330n);
        assert.match(input.message.nonce, /^0x[0-9a-f]{64}$/);
        return ${JSON.stringify(fakeSignature)};
      },
    };
  }
`;
const accountUrl = 'data:text/javascript,' + encodeURIComponent(accountModule);
const loader = `
  export async function resolve(specifier, context, nextResolve) {
    if (specifier === 'viem/accounts') {
      return { url: ${JSON.stringify(accountUrl)}, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
`;
register('data:text/javascript,' + encodeURIComponent(loader), import.meta.url);

function challengeResponse() {
  return new Response(null, {
    status: 402,
    headers: {
      'PAYMENT-REQUIRED': Buffer.from(JSON.stringify({
        x402Version: 2,
        resource: { url: API_URL + '/brief' },
        accepts: [{
          scheme: 'exact', network: BASE_NETWORK, asset: BASE_USDC,
          amount: '10000', payTo: recipient, maxTimeoutSeconds: 300,
          extra: { name: 'USD Coin', version: '2' },
        }],
      })).toString('base64'),
    },
  });
}

function transport(retry: () => Response | Promise<Response>) {
  let calls = 0;
  const fetcher: HttpFetch = async (input, init) => {
    calls++;
    assert.equal(input, API_URL + '/brief');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    const headers = new Headers(init?.headers);
    if (calls === 1) {
      assert.deepEqual([...headers.entries()], [['accept', 'application/json']]);
      return challengeResponse();
    }
    assert.equal(calls, 2, 'Only one signed retry is permitted');
    assert.equal(headers.has('X-PAYMENT'), false);
    const encoded = headers.get('PAYMENT-SIGNATURE');
    assert.ok(encoded);
    const payment = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    assert.equal(payment.x402Version, 2);
    assert.equal(payment.resource.url, API_URL + '/brief');
    assert.deepEqual(payment.accepted, {
      scheme: 'exact', network: BASE_NETWORK, asset: BASE_USDC,
      amount: '10000', payTo: recipient, maxTimeoutSeconds: 300,
      extra: { name: 'USD Coin', version: '2' },
    });
    assert.equal(payment.payload.signature, fakeSignature);
    assert.equal(payment.payload.authorization.from, sender);
    assert.equal(payment.payload.authorization.to, recipient);
    assert.equal(payment.payload.authorization.value, '10000');
    assert.match(payment.payload.authorization.nonce, /^0x[0-9a-f]{64}$/);
    assert.equal(JSON.stringify(payment).includes('unused-test-key'), false);
    return retry();
  };
  return { fetcher, calls: () => calls };
}

const privateKey = '0xunused-test-key' as `0x${string}`;

test('simulated signer produces a v2 retry without claiming verified settlement', async () => {
  const mock = transport(() => Response.json({ data: 'fixture' }, {
    headers: { 'PAYMENT-RESPONSE': 'unverified-fixture' },
  }));
  const result = await requestPaidResource('brief', { privateKey, fetch: mock.fetcher });
  assert.equal(mock.calls(), 2);
  assert.equal(result.httpStatus, 200);
  assert.equal(result.signatureCreated, true);
  assert.equal(result.paymentSubmitted, true);
  assert.equal(result.settlementVerified, false);
  assert.ok('settlementHeader' in result);
  assert.equal(result.settlementHeader, 'unverified-fixture');
});

test('a second 402 is returned without another signing attempt or request', async () => {
  const mock = transport(challengeResponse);
  const result = await requestPaidResource('brief', { privateKey, fetch: mock.fetcher });
  assert.equal(mock.calls(), 2);
  assert.equal(result.httpStatus, 402);
  assert.equal(result.settlementVerified, false);
});

test('a signed transport failure reports unknown settlement without retrying', async () => {
  const mock = transport(() => { throw new Error('simulated connection loss'); });
  await assert.rejects(
    requestPaidResource('brief', { privateKey, fetch: mock.fetcher }),
    /settlement is unknown.*Do not automatically retry/,
  );
  assert.equal(mock.calls(), 2);
});

test('a signed response body failure reports unknown settlement without retrying', async () => {
  const mock = transport(() => {
    const response = new Response(null, { status: 200 });
    response.text = async () => { throw new Error('simulated body failure'); };
    return response;
  });
  await assert.rejects(
    requestPaidResource('brief', { privateKey, fetch: mock.fetcher }),
    /body could not be read; settlement is unknown/,
  );
  assert.equal(mock.calls(), 2);
});
