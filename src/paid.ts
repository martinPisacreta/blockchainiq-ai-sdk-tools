import { randomBytes } from 'node:crypto';
import {
  assertWithinCap, BASE_NETWORK, BASE_USDC,
  quoteBaseUsdc, readPaymentChallenge, usdToAtomic,
} from './payment-policy.js';
import { API_URL, RESOURCE_PATHS, type HttpFetch, type ResourceId } from './probe.js';

const EXPECTED_PAY_TO = '0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e';

export interface PaidRequestOptions {
  privateKey: `0x${string}`;
  maxUsd?: string;
  fetch?: HttpFetch;
}

/**
 * Explicit paid entry point. Not called by the existing client yet.
 * Implements the Base USDC EIP-3009 path only; live settlement is unverified.
 */
export async function requestPaidResource(
  resource: ResourceId,
  options: PaidRequestOptions,
) {
  if (!Object.hasOwn(RESOURCE_PATHS, resource)) {
    throw new Error('Unsupported Blockchain IQ resource.');
  }
  const maxUsd = options.maxUsd ?? '0.05';
  usdToAtomic(maxUsd);
  const fetcher = options.fetch ?? globalThis.fetch;
  const sourceUrl = API_URL + RESOURCE_PATHS[resource];
  const get = (headers: Record<string, string>) => fetcher(sourceUrl, {
    method: 'GET',
    headers: { accept: 'application/json', ...headers },
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(20_000),
  });

  const initial = await get({});
  if (initial.status !== 402) {
    if (!initial.ok) throw new Error(`Unsigned request failed: HTTP ${initial.status}.`);
    return {
      resource, sourceUrl, httpStatus: initial.status,
      signatureCreated: false, paymentSubmitted: false,
      settlementVerified: false, data: await initial.json() as unknown,
    };
  }

  const challenge = await readPaymentChallenge(initial);
  const quote = quoteBaseUsdc(challenge, maxUsd);
  assertWithinCap(quote);
  const requirement = quote.requirement;
  if (requirement.payTo.toLowerCase() !== EXPECTED_PAY_TO.toLowerCase()) {
    throw new Error('Payment destination differs from the pinned Blockchain IQ destination.');
  }
  const advertisedResource = challenge.resource;
  if (advertisedResource === null || typeof advertisedResource !== 'object' ||
      Array.isArray(advertisedResource) ||
      !('url' in advertisedResource) || advertisedResource.url !== sourceUrl) {
    throw new Error('Payment challenge does not identify the requested resource.');
  }
  const extra = requirement.extra;
  if (extra === null || typeof extra !== 'object' || Array.isArray(extra) ||
      !('name' in extra) || extra.name !== 'USD Coin' ||
      !('version' in extra) || extra.version !== '2') {
    throw new Error('Unsupported Base USDC authorization domain.');
  }
  if (requirement.maxTimeoutSeconds > 300) {
    throw new Error('Payment authorization timeout exceeds 300 seconds.');
  }

  // Import and instantiate the signer only after every payment-policy check.
  const { privateKeyToAccount } = await import('viem/accounts');
  const account = privateKeyToAccount(options.privateKey);
  const now = Math.floor(Date.now() / 1000);
  const authorization = {
    from: account.address,
    to: EXPECTED_PAY_TO,
    value: requirement.amount,
    validAfter: String(now - 30),
    validBefore: String(now + requirement.maxTimeoutSeconds),
    nonce: `0x${randomBytes(32).toString('hex')}` as `0x${string}`,
  };
  const signature = await account.signTypedData({
    domain: {
      name: 'USD Coin', version: '2', chainId: 8453,
      verifyingContract: BASE_USDC,
    },
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization',
    message: {
      from: account.address,
      to: EXPECTED_PAY_TO,
      value: BigInt(authorization.value),
      validAfter: BigInt(authorization.validAfter),
      validBefore: BigInt(authorization.validBefore),
      nonce: authorization.nonce,
    },
  });
  const payment = {
    x402Version: 2,
    resource: advertisedResource,
    accepted: { ...requirement, network: BASE_NETWORK },
    payload: { signature, authorization },
  };
  const header = Buffer.from(JSON.stringify(payment)).toString('base64');

  // Exactly one signed retry. A transport failure leaves settlement unknown.
  let response: Response;
  try {
    response = await get({ 'PAYMENT-SIGNATURE': header });
  } catch {
    throw new Error(
      'Signed request attempted; settlement is unknown. Do not automatically retry.',
    );
  }
  let responseBody: string;
  try {
    responseBody = await response.text();
  } catch {
    throw new Error(
      'Signed request received a response, but its body could not be read; settlement is unknown. Do not automatically retry.',
    );
  }
  return {
    resource, sourceUrl, httpStatus: response.status,
    signatureCreated: true, paymentSubmitted: true,
    settlementVerified: false,
    quote,
    settlementHeader: response.headers.get('PAYMENT-RESPONSE'),
    responseBody,
    scope: 'A signed request was submitted. HTTP status and settlement headers alone do not independently verify an on-chain payment.',
  };
}
