import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createBiqClient } from '../src/client.js';
import { resolveBiqConfig } from '../src/config.js';
import { BASE_NETWORK, BASE_USDC } from '../src/payment-policy.js';
import type { HttpFetch } from '../src/probe.js';

// Synthetic configuration fixture only. No wallet or signer is instantiated.
const SYNTHETIC_KEY = `0x${'1'.repeat(64)}`;

function unsignedTransport(amount: string) {
  let calls = 0;
  const fetcher: HttpFetch = async (_input, init) => {
    calls++;
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.deepEqual([...new Headers(init?.headers).entries()], [
      ['accept', 'application/json'],
    ]);
    const challenge = {
      x402Version: 2,
      accepts: [{
        scheme: 'exact', network: BASE_NETWORK, asset: BASE_USDC,
        amount, payTo: '0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e',
        maxTimeoutSeconds: 300,
      }],
    };
    return new Response(null, {
      status: 402,
      headers: {
        'PAYMENT-REQUIRED': Buffer.from(JSON.stringify(challenge)).toString('base64'),
      },
    });
  };
  return { fetcher, calls: () => calls };
}

test('missing credentials select dry-run even when payment is requested', () => {
  for (const env of [{}, { BIQ_DRY_RUN: '0' }]) {
    const config = resolveBiqConfig(env);
    assert.equal(config.dryRun, true);
    assert.equal(config.maxAtomic, 50000n);
    assert.equal(Object.hasOwn(config, 'privateKey'), false);
  }
});

test('explicit dry-run discards credentials without parsing them', () => {
  const config = resolveBiqConfig({
    BIQ_DRY_RUN: '1', BIQ_PRIVATE_KEY: 'deliberately-invalid-fixture',
  });
  assert.equal(config.dryRun, true);
  assert.equal(Object.hasOwn(config, 'privateKey'), false);
  assert.equal(JSON.stringify(config, (_key, value) =>
    typeof value === 'bigint' ? value.toString() : value
  ).includes('deliberately-invalid-fixture'), false);
});

test('invalid configuration fails before any request', () => {
  const transport = unsignedTransport('10000');
  for (const env of [
    { BIQ_DRY_RUN: 'yes' },
    { BIQ_MAX_USD: '-1' },
    { BIQ_MAX_USD: '0.0000001' },
    { BIQ_DRY_RUN: '0', BIQ_PRIVATE_KEY: 'invalid' },
  ]) {
    assert.throws(() => createBiqClient({ env, fetch: transport.fetcher }));
  }
  assert.equal(transport.calls(), 0);
});

test('the client returns a dry-run quote without exposing credentials', async () => {
  const transport = unsignedTransport('10000');
  const client = createBiqClient({
    env: { BIQ_DRY_RUN: '1', BIQ_PRIVATE_KEY: SYNTHETIC_KEY },
    fetch: transport.fetcher,
  });
  const result = await client.request('brief');
  assert.equal(transport.calls(), 1);
  assert.equal((result as { signatureCreated: boolean }).signatureCreated, false);
  assert.equal((result as { paymentSubmitted: boolean }).paymentSubmitted, false);
  assert.equal(JSON.stringify(result).includes(SYNTHETIC_KEY), false);
});

test('requested paid mode rejects an over-cap quote before the transport blocker', async () => {
  const transport = unsignedTransport('50001');
  const client = createBiqClient({
    env: { BIQ_DRY_RUN: '0', BIQ_PRIVATE_KEY: SYNTHETIC_KEY },
    fetch: transport.fetcher,
  });
  await assert.rejects(client.request('brief'), /Payment refused.*exceeds cap/);
  assert.equal(transport.calls(), 1);
});

test('paid client rejects a missing resource binding before signer loading', async () => {
  const transport = unsignedTransport('10000');
  const client = createBiqClient({
    env: { BIQ_DRY_RUN: '0', BIQ_PRIVATE_KEY: SYNTHETIC_KEY },
    fetch: transport.fetcher,
  });
  await assert.rejects(client.request('brief'), /does not identify the requested resource/);
  assert.equal(transport.calls(), 1);
});
