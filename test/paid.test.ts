import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { requestPaidResource } from '../src/paid.js';
import { API_URL, type HttpFetch } from '../src/probe.js';
import { BASE_NETWORK, BASE_USDC } from '../src/payment-policy.js';

// Deliberately invalid: every tested rejection must happen before signer loading.
const UNUSED_KEY = '0xinvalid' as `0x${string}`;

function challenge() {
  return {
    x402Version: 2,
    resource: { url: API_URL + '/brief' },
    accepts: [{
      scheme: 'exact', network: BASE_NETWORK, asset: BASE_USDC,
      amount: '10000',
      payTo: '0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e',
      maxTimeoutSeconds: 300,
      extra: { name: 'USD Coin', version: '2' },
    }],
  };
}

function transport(value: unknown, status = 402) {
  let calls = 0;
  const fetcher: HttpFetch = async (input, init) => {
    calls++;
    assert.equal(input, API_URL + '/brief');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.deepEqual([...new Headers(init?.headers).entries()], [
      ['accept', 'application/json'],
    ]);
    if (status !== 402) return Response.json(value, { status });
    return new Response(null, {
      status,
      headers: {
        'PAYMENT-REQUIRED': Buffer.from(JSON.stringify(value)).toString('base64'),
      },
    });
  };
  return { fetcher, calls: () => calls };
}

const cases: Array<{
  name: string;
  mutate: (value: ReturnType<typeof challenge>) => void;
  error: RegExp;
}> = [
  {
    name: 'one atomic unit above the default cap',
    mutate: value => { value.accepts[0]!.amount = '50001'; },
    error: /Payment refused.*exceeds cap/,
  },
  {
    name: 'an unexpected payment destination',
    mutate: value => { value.accepts[0]!.payTo = '0x1111111111111111111111111111111111111111'; },
    error: /destination differs/,
  },
  {
    name: 'a different resource URL',
    mutate: value => { value.resource.url = API_URL + '/stablecoins'; },
    error: /does not identify the requested resource/,
  },
  {
    name: 'an unexpected authorization domain name',
    mutate: value => { value.accepts[0]!.extra.name = 'Unexpected Token'; },
    error: /Unsupported Base USDC authorization domain/,
  },
  {
    name: 'an unexpected authorization domain version',
    mutate: value => { value.accepts[0]!.extra.version = '1'; },
    error: /Unsupported Base USDC authorization domain/,
  },
  {
    name: 'an excessive authorization lifetime',
    mutate: value => { value.accepts[0]!.maxTimeoutSeconds = 301; },
    error: /timeout exceeds 300 seconds/,
  },
  {
    name: 'an unsupported network',
    mutate: value => { value.accepts[0]!.network = 'eip155:1'; },
    error: /No supported exact Base USDC payment option/,
  },
];

for (const scenario of cases) {
  test(`paid policy rejects ${scenario.name} before signer loading`, async () => {
    const value = challenge();
    scenario.mutate(value);
    const mock = transport(value);
    await assert.rejects(
      requestPaidResource('brief', { privateKey: UNUSED_KEY, fetch: mock.fetcher }),
      scenario.error,
    );
    assert.equal(mock.calls(), 1);
  });
}

test('an invalid cap fails before an HTTP request', async () => {
  const mock = transport(challenge());
  await assert.rejects(
    requestPaidResource('brief', {
      privateKey: UNUSED_KEY, maxUsd: '-1', fetch: mock.fetcher,
    }),
    /BIQ_MAX_USD/,
  );
  assert.equal(mock.calls(), 0);
});

test('an unsigned HTTP failure does not load a signer or retry', async () => {
  const mock = transport({ error: 'Unavailable' }, 503);
  await assert.rejects(
    requestPaidResource('brief', { privateKey: UNUSED_KEY, fetch: mock.fetcher }),
    /Unsigned request failed: HTTP 503/,
  );
  assert.equal(mock.calls(), 1);
});

test('an unsigned success returns data without loading a signer', async () => {
  const mock = transport({ data: { sample: true } }, 200);
  const result = await requestPaidResource('brief', {
    privateKey: UNUSED_KEY, fetch: mock.fetcher,
  });
  assert.equal(mock.calls(), 1);
  assert.equal(result.signatureCreated, false);
  assert.equal(result.paymentSubmitted, false);
  assert.equal(result.settlementVerified, false);
  assert.ok('data' in result);
  assert.deepEqual(result.data, { data: { sample: true } });
});
