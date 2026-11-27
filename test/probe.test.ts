import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { API_URL, probeResource, readCatalog, type HttpFetch, type ResourceId } from '../src/probe.js';
import { BASE_NETWORK, BASE_USDC } from '../src/payment-policy.js';

const PAY_TO = '0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e';

function paymentResponse(amount = '20000'): Response {
  const challenge = {
    x402Version: 2,
    accepts: [{
      scheme: 'exact', network: BASE_NETWORK, asset: BASE_USDC,
      amount, payTo: PAY_TO, maxTimeoutSeconds: 300,
    }],
  };
  return new Response(null, {
    status: 402,
    headers: { 'PAYMENT-REQUIRED': Buffer.from(JSON.stringify(challenge)).toString('base64') },
  });
}

test('dry-run sends one unsigned request and reports the challenge', async () => {
  let calls = 0;
  const fetcher: HttpFetch = async (input, init) => {
    calls++;
    assert.equal(input, API_URL + '/brief');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.deepEqual([...new Headers(init?.headers).entries()], [['accept', 'application/json']]);
    assert.equal(init?.body, undefined);
    return paymentResponse('10000');
  };
  const result = await probeResource('brief', { fetch: fetcher });
  assert.equal(calls, 1);
  assert.equal(result.outcome, 'payment-required');
  assert.equal(result.paymentSubmitted, false);
  assert.equal(result.signatureCreated, false);
  if (result.outcome !== 'payment-required') throw new Error('Expected challenge');
  assert.equal(result.quote.amountUsd, '0.010000');
  assert.equal(result.quote.network, BASE_NETWORK);
  assert.equal(result.quote.payTo, PAY_TO);
});

test('an over-cap challenge is reported without a retry', async () => {
  let calls = 0;
  const fetcher: HttpFetch = async () => { calls++; return paymentResponse('990000000'); };
  const result = await probeResource('stablecoins', { fetch: fetcher });
  assert.equal(calls, 1);
  assert.equal(result.outcome, 'payment-required');
  if (result.outcome !== 'payment-required') throw new Error('Expected challenge');
  assert.equal(result.quote.withinCap, false);
  assert.equal(result.signatureCreated, false);
  assert.equal(result.paymentSubmitted, false);
});

test('invalid caps and resource IDs fail before any HTTP request', async () => {
  let calls = 0;
  const fetcher: HttpFetch = async () => { calls++; throw new Error('Unexpected request'); };
  await assert.rejects(probeResource('brief', { maxUsd: '-1', fetch: fetcher }));
  await assert.rejects(probeResource('../macro' as ResourceId, { fetch: fetcher }), /Unsupported/);
  assert.equal(calls, 0);
});

test('HTTP failures do not trigger a payment or retry', async () => {
  let calls = 0;
  const fetcher: HttpFetch = async () => { calls++; return new Response(null, { status: 503 }); };
  await assert.rejects(probeResource('x402-market', { fetch: fetcher }), /HTTP 503/);
  assert.equal(calls, 1);
});

test('an unpaid success remains explicitly unsigned', async () => {
  const fetcher: HttpFetch = async () => Response.json({ data: { sample: true } });
  const result = await probeResource('brief', { fetch: fetcher });
  assert.equal(result.outcome, 'unpaid-response');
  assert.equal(result.signatureCreated, false);
  assert.equal(result.paymentSubmitted, false);
});

test('catalog validation rejects missing resource lists and HTTP errors', async () => {
  await assert.rejects(readCatalog(async () => Response.json({})), /resource list/);
  await assert.rejects(readCatalog(async () => new Response(null, { status: 503 })), /HTTP 503/);
});

const live = process.env.BIQ_LIVE_TESTS === '1';

test('live: free catalog contains the three supported resources', { skip: !live }, async () => {
  const result = await readCatalog();
  assert.equal(result.paymentSubmitted, false);
  const catalog = result.catalog as { data: Array<{ id: string; price?: string }> };
  for (const id of ['brief', 'stablecoins', 'x402-market']) {
    const resource = catalog.data.find(item => item.id === id);
    assert.ok(resource, `Missing catalog resource: ${id}`);
    assert.equal(typeof resource.price, 'string');
  }
});

for (const id of ['brief', 'stablecoins', 'x402-market'] as const) {
  test(`live: ${id} returns an unsigned x402 v2 challenge`, { skip: !live }, async () => {
    const result = await probeResource(id);
    assert.equal(result.httpStatus, 402);
    assert.equal(result.outcome, 'payment-required');
    assert.equal(result.signatureCreated, false);
    assert.equal(result.paymentSubmitted, false);
    if (result.outcome !== 'payment-required') throw new Error('Expected challenge');
    assert.equal(result.quote.network, BASE_NETWORK);
    assert.equal(result.quote.asset.toLowerCase(), BASE_USDC.toLowerCase());
    assert.match(result.quote.payTo, /^0x[0-9a-fA-F]{40}$/);
    console.log(JSON.stringify({
      resource: id, readAt: result.readAt, amountUsd: result.quote.amountUsd,
      network: result.quote.network, payTo: result.quote.payTo,
      withinCap: result.quote.withinCap, signatureCreated: false, paymentSubmitted: false,
    }));
  });
}
