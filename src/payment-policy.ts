import { Buffer } from 'node:buffer';

export const BASE_NETWORK = 'eip155:8453';
export const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

export interface PaymentRequirement {
  scheme: string;
  network: string;
  asset: string;
  amount: string;
  payTo: string;
  maxTimeoutSeconds: number;
  [key: string]: unknown;
}

export interface PaymentQuote {
  requirement: PaymentRequirement;
  amountAtomic: string;
  amountUsd: string;
  network: string;
  asset: string;
  payTo: string;
  maxUsd: string;
  withinCap: boolean;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Parse dollars as USDC atomic units without floating-point arithmetic. */
export function usdToAtomic(value: string): bigint {
  if (!/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,6})?$/.test(value)) {
    throw new Error('BIQ_MAX_USD must be a nonnegative decimal with at most six decimal places.');
  }
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
}

export function atomicToUsd(value: bigint): string {
  if (value < 0n) throw new Error('Negative payment amount.');
  return `${value / 1_000_000n}.${(value % 1_000_000n).toString().padStart(6, '0')}`;
}

/** Read the x402 v2 challenge. An invalid header never falls back silently. */
export async function readPaymentChallenge(response: Response): Promise<Record<string, unknown>> {
  if (response.status !== 402) throw new Error('Expected HTTP 402.');
  const header = response.headers.get('payment-required');
  let decoded: unknown;
  if (header !== null) {
    if (header.length === 0 || header.length > 65_536 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(header)) {
      throw new Error('Invalid PAYMENT-REQUIRED header.');
    }
    try {
      decoded = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
    } catch {
      throw new Error('PAYMENT-REQUIRED does not contain valid JSON.');
    }
  } else {
    const body = await response.clone().text();
    if (body.length > 65_536) throw new Error('Payment challenge is too large.');
    try {
      decoded = JSON.parse(body);
    } catch {
      throw new Error('Missing PAYMENT-REQUIRED header and invalid JSON body.');
    }
  }
  if (!object(decoded) || decoded.x402Version !== 2 ||
      !Array.isArray(decoded.accepts) || decoded.accepts.length === 0) {
    throw new Error('Expected an x402 v2 challenge with payment requirements.');
  }
  return decoded;
}

/** Only exact Base USDC is eligible; arbitrary token decimals are never trusted. */
export function quoteBaseUsdc(
  challenge: Record<string, unknown>,
  maxUsd = '0.05',
): PaymentQuote {
  const cap = usdToAtomic(maxUsd);
  if (challenge.x402Version !== 2 || !Array.isArray(challenge.accepts)) {
    throw new Error('Invalid x402 v2 challenge.');
  }
  const eligible: PaymentRequirement[] = [];
  for (const candidate of challenge.accepts) {
    if (!object(candidate) || candidate.scheme !== 'exact' ||
        candidate.network !== BASE_NETWORK ||
        typeof candidate.asset !== 'string' ||
        candidate.asset.toLowerCase() !== BASE_USDC.toLowerCase()) continue;
    if (typeof candidate.amount !== 'string' ||
        !/^(0|[1-9][0-9]{0,77})$/.test(candidate.amount) ||
        typeof candidate.payTo !== 'string' ||
        !/^0x[0-9a-fA-F]{40}$/.test(candidate.payTo) ||
        /^0x0{40}$/i.test(candidate.payTo) ||
        typeof candidate.maxTimeoutSeconds !== 'number' ||
        !Number.isSafeInteger(candidate.maxTimeoutSeconds) ||
        candidate.maxTimeoutSeconds <= 0) {
      throw new Error('Malformed Base USDC payment requirement.');
    }
    eligible.push(candidate as PaymentRequirement);
  }
  if (eligible.length === 0) throw new Error('No supported exact Base USDC payment option.');
  eligible.sort((a, b) => {
    const left = BigInt(a.amount);
    const right = BigInt(b.amount);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const requirement = eligible[0]!;
  const amount = BigInt(requirement.amount);
  return {
    requirement,
    amountAtomic: amount.toString(),
    amountUsd: atomicToUsd(amount),
    network: requirement.network,
    asset: requirement.asset,
    payTo: requirement.payTo,
    maxUsd: atomicToUsd(cap),
    withinCap: amount <= cap,
  };
}

/** Call before invoking any signer, including zero-price promotional requests. */
export function assertWithinCap(quote: PaymentQuote): void {
  const amount = BigInt(quote.requirement.amount);
  if (amount > usdToAtomic(quote.maxUsd)) {
    throw new Error(`Payment refused: USD ${atomicToUsd(amount)} exceeds cap USD ${quote.maxUsd}.`);
  }
}
