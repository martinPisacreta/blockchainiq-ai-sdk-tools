import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createBiqTools, type BiqToolClient } from '../src/tools.js';

function fixture() {
  const calls: string[] = [];
  const client: BiqToolClient = {
    async catalog() {
      calls.push('catalog');
      return { resources: ['brief', 'stablecoins', 'x402-market'] };
    },
    async request(resource) {
      calls.push(resource);
      return { resource, signatureCreated: false, paymentSubmitted: false };
    },
  };
  return { calls, tools: createBiqTools(client) };
}

test('creating SDK tools performs no client operations', () => {
  const { calls, tools } = fixture();
  assert.equal(Object.keys(tools).length, 4);
  assert.deepEqual(calls, []);
});

test('SDK tool execution routes each request and preserves unsigned results', async () => {
  const { calls, tools } = fixture();
  const scenarios = [
    ['biqCatalog', 'catalog'],
    ['biqBrief', 'brief'],
    ['biqStablecoins', 'stablecoins'],
    ['biqX402Market', 'x402-market'],
  ] as const;

  for (const [name, resource] of scenarios) {
    const execute = tools[name].execute;
    assert.ok(execute, `${name} must expose an SDK execution function`);
    const result = await execute({}, { toolCallId: name, messages: [] });
    assert.deepEqual(result, resource === 'catalog'
      ? { resources: ['brief', 'stablecoins', 'x402-market'] }
      : { resource, signatureCreated: false, paymentSubmitted: false });
  }
  assert.deepEqual(calls, scenarios.map(([, resource]) => resource));
});

test('tool schemas reject model-supplied payment and destination overrides', () => {
  const { calls, tools } = fixture();
  const overrides = [
    { privateKey: 'synthetic-fixture' },
    { maxUsd: '999' },
    { dryRun: false },
    { url: 'https://example.invalid/' },
    { resource: 'unapproved-resource' },
    { BIQ_PRIVATE_KEY: 'synthetic-fixture' },
  ];

  for (const tool of Object.values(tools)) {
    const schema = tool.inputSchema;
    assert.ok(schema instanceof z.ZodType);
    assert.equal(schema.safeParse({}).success, true);
    for (const input of overrides) {
      assert.equal(schema.safeParse(input).success, false);
    }
  }
  assert.deepEqual(calls, []);
});

test('SDK execution propagates payment-policy rejection without fabricating a result', async () => {
  let requests = 0;
  const refusal = new Error('Payment refused: requested amount exceeds cap');
  const tools = createBiqTools({
    async catalog() { return {}; },
    async request() {
      requests++;
      throw refusal;
    },
  });
  const execute = tools.biqBrief.execute;
  assert.ok(execute);
  await assert.rejects(
    async () => { await execute({}, { toolCallId: 'refused', messages: [] }); },
    error => error === refusal,
  );
  assert.equal(requests, 1);
});
