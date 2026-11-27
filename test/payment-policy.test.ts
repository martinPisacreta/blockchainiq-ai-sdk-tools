import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  BASE_NETWORK, BASE_USDC, usdToAtomic, atomicToUsd,
  readPaymentChallenge, quoteBaseUsdc, assertWithinCap,
} from '../src/payment-policy.js';

function challenge(amount = '20000') {
  return {
    x402Version: 2,
    accepts: [{
      scheme: 'exact',
      network: BASE_NETWORK,
      asset: BASE_USDC,
      amount,
      payTo: '0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e',
      maxTimeoutSeconds: 60,
    }],
  };
}

test('USD conversion preserves every USDC atomic unit', () => {
  assert.equal(usdToAtomic('0.05'), 50000n);
  assert.equal(usdToAtomic('0.050001'), 50001n);
  assert.equal(usdToAtomic('990'), 990000000n);
  assert.equal(atomicToUsd(1n), '0.000001');
  assert.equal(atomicToUsd(50000n), '0.050000');
});

test('invalid caps fail closed', () => {
  for (const value of ['NaN', 'Infinity', '-1', '1e3', '', ' 0.05', '0.0000001']) {
    assert.throws(() => usdToAtomic(value));
  }
});

test('a quote at the cap is allowed; one atomic unit above is refused', () => {
  const exact = quoteBaseUsdc(challenge('50000'));
  assert.equal(exact.withinCap, true);
  assert.doesNotThrow(() => assertWithinCap(exact));
  const over = quoteBaseUsdc(challenge('50001'));
  assert.equal(over.withinCap, false);
  assert.throws(() => assertWithinCap(over), /Payment refused/);
});

test('expensive catalog prices cannot pass the default cap', () => {
  for (const amount of ['19000000', '990000000']) {
    const quote = quoteBaseUsdc(challenge(amount));
    assert.equal(quote.withinCap, false);
    assert.throws(() => assertWithinCap(quote), /exceeds cap/);
  }
});

test('only the approved network, asset and scheme are eligible', () => {
  for (const patch of [
    { network: 'eip155:1' },
    { asset: '0x1111111111111111111111111111111111111111' },
    { scheme: 'arbitrary' },
  ]) {
    const value = challenge();
    Object.assign(value.accepts[0]!, patch);
    assert.throws(() => quoteBaseUsdc(value), /No supported/);
  }
});

test('malformed supported requirements are rejected', () => {
  for (const patch of [
    { amount: '-1' }, { amount: '1.5' }, { amount: '1e6' },
    { payTo: 'invalid' },
    { payTo: '0x0000000000000000000000000000000000000000' },
    { maxTimeoutSeconds: 0 }, { maxTimeoutSeconds: 1.5 },
  ]) {
    const value = challenge();
    Object.assign(value.accepts[0]!, patch);
    assert.throws(() => quoteBaseUsdc(value), /Malformed/);
  }
});

test('PAYMENT-REQUIRED is decoded without a wallet or signer', async () => {
  const value = challenge();
  const response = new Response(null, {
    status: 402,
    headers: { 'PAYMENT-REQUIRED': Buffer.from(JSON.stringify(value)).toString('base64') },
  });
  const quote = quoteBaseUsdc(await readPaymentChallenge(response));
  assert.equal(quote.amountUsd, '0.020000');
  assert.equal(quote.network, BASE_NETWORK);
  assert.equal(quote.payTo, value.accepts[0]!.payTo);
});

test('a malformed payment header cannot fall back to a valid body', async () => {
  const response = new Response(JSON.stringify(challenge()), {
    status: 402, headers: { 'PAYMENT-REQUIRED': '!!!' },
  });
  await assert.rejects(readPaymentChallenge(response), /Invalid PAYMENT-REQUIRED/);
});

test('JSON challenge fallback requires HTTP 402 and x402 v2', async () => {
  const response = new Response(JSON.stringify(challenge()), { status: 402 });
  assert.equal((await readPaymentChallenge(response)).x402Version, 2);
  await assert.rejects(readPaymentChallenge(new Response('{}')), /Expected HTTP 402/);
  const old = new Response(JSON.stringify({ ...challenge(), x402Version: 1 }), { status: 402 });
  await assert.rejects(readPaymentChallenge(old), /Expected an x402 v2 challenge/);
});
