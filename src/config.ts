import { usdToAtomic } from './payment-policy.js';

export interface BiqEnvironment {
  BIQ_DRY_RUN?: string;
  BIQ_MAX_USD?: string;
  BIQ_PRIVATE_KEY?: string;
}

export type BiqConfig =
  | { dryRun: true; maxUsd: string; maxAtomic: bigint }
  | { dryRun: false; maxUsd: string; maxAtomic: bigint; privateKey: `0x${string}` };

/** Configuration belongs to the application, never to model-generated inputs. */
export function resolveBiqConfig(env: BiqEnvironment = process.env): BiqConfig {
  const maxUsd = env.BIQ_MAX_USD ?? '0.05';
  const maxAtomic = usdToAtomic(maxUsd);
  const flag = env.BIQ_DRY_RUN;
  if (flag !== undefined && flag !== '0' && flag !== '1') {
    throw new Error('BIQ_DRY_RUN must be 0 or 1.');
  }

  // Missing credentials always select dry-run, even with BIQ_DRY_RUN=0.
  // The returned dry-run configuration contains no private key.
  if (flag === '1' || !env.BIQ_PRIVATE_KEY) {
    return { dryRun: true, maxUsd, maxAtomic };
  }

  const key = env.BIQ_PRIVATE_KEY;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error('BIQ_PRIVATE_KEY must be a 0x-prefixed 32-byte hexadecimal key.');
  }
  const scalar = BigInt(key);
  const curveOrder = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
  if (scalar === 0n || scalar >= curveOrder) {
    throw new Error('BIQ_PRIVATE_KEY is outside the valid secp256k1 range.');
  }
  return { dryRun: false, maxUsd, maxAtomic, privateKey: key as `0x${string}` };
}
