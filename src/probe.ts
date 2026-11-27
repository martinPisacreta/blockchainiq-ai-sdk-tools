import { readPaymentChallenge, quoteBaseUsdc, usdToAtomic } from './payment-policy.js';

export const API_URL = 'https://www.blockchainiq.co/api/x402/v1';
export const RESOURCE_PATHS = {
  brief: '/brief',
  stablecoins: '/stablecoins',
  'x402-market': '/x402-market',
} as const;

export type ResourceId = keyof typeof RESOURCE_PATHS;
export type HttpFetch = typeof globalThis.fetch;

export interface ProbeOptions {
  maxUsd?: string;
  fetch?: HttpFetch;
}

async function unpaidGet(url: string, fetcher: HttpFetch): Promise<Response> {
  // Explicit request options prevent redirects and payment headers.
  return fetcher(url, {
    method: 'GET',
    headers: { accept: 'application/json' },
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(20_000),
  });
}

export async function readCatalog(fetcher: HttpFetch = globalThis.fetch) {
  const response = await unpaidGet(API_URL, fetcher);
  if (!response.ok) {
    throw new Error(`Catalog request failed: HTTP ${response.status}.`);
  }
  const catalog: unknown = await response.json();
  if (catalog === null || typeof catalog !== 'object' ||
      !('data' in catalog) || !Array.isArray(catalog.data)) {
    throw new Error('Catalog response does not contain a resource list.');
  }
  return {
    sourceUrl: API_URL,
    readAt: new Date().toISOString(),
    paymentSubmitted: false as const,
    catalog,
  };
}

/** Unpaid requests only. This module never imports or invokes a signer. */
export async function probeResource(id: ResourceId, options: ProbeOptions = {}) {
  if (!Object.hasOwn(RESOURCE_PATHS, id)) {
    throw new Error('Unsupported Blockchain IQ resource.');
  }
  const maxUsd = options.maxUsd ?? '0.05';
  usdToAtomic(maxUsd);
  const sourceUrl = API_URL + RESOURCE_PATHS[id];
  const response = await unpaidGet(sourceUrl, options.fetch ?? globalThis.fetch);
  const common = {
    resource: id,
    sourceUrl,
    readAt: new Date().toISOString(),
    dryRun: true as const,
    paymentSubmitted: false as const,
    signatureCreated: false as const,
    httpStatus: response.status,
  };
  if (response.status === 402) {
    const challenge = await readPaymentChallenge(response);
    const quote = quoteBaseUsdc(challenge, maxUsd);
    return {
      ...common,
      outcome: 'payment-required' as const,
      x402Version: 2 as const,
      quote,
      message: quote.withinCap
        ? 'Payment required; dry-run stopped before signing.'
        : 'Payment exceeds the configured cap; no signature created.',
    };
  }
  if (!response.ok) {
    throw new Error(`${id} request failed: HTTP ${response.status}; no payment attempted.`);
  }
  const data: unknown = await response.json();
  return {
    ...common,
    outcome: 'unpaid-response' as const,
    data,
    message: 'The server returned data without a payment or signature.',
  };
}
