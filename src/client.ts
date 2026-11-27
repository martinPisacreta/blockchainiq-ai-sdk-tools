import { resolveBiqConfig, type BiqEnvironment } from './config.js';
import { probeResource, readCatalog, type HttpFetch, type ResourceId } from './probe.js';
import type { BiqToolClient } from './tools.js';

export interface BiqClientOptions {
  env?: BiqEnvironment;
  fetch?: HttpFetch;
}

/** Application-controlled configuration; credentials are never exposed to tools. */
export function createBiqClient(options: BiqClientOptions = {}): BiqToolClient {
  const config = resolveBiqConfig(options.env);
  const fetcher = options.fetch ?? globalThis.fetch;

  return {
    catalog: () => readCatalog(fetcher),
    async request(resource: ResourceId): Promise<unknown> {
      if (config.dryRun) {
        return probeResource(resource, { maxUsd: config.maxUsd, fetch: fetcher });
      }

      // The paid transport performs its own unsigned request and validates
      // the actual challenge before importing or instantiating a signer.
      const { requestPaidResource } = await import('./paid.js');
      return requestPaidResource(resource, {
        privateKey: config.privateKey,
        maxUsd: config.maxUsd,
        fetch: fetcher,
      });
    },
  };
}
