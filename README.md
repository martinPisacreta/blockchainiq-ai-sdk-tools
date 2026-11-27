# Blockchain IQ AI SDK tools

TypeScript tools for Blockchain IQ using Vercel AI SDK and Zod.

**Status: builds with `tsc` and passes 43 of 43 tests on Node 22 (39 offline, plus 4 live unsigned checks against the real API: free catalog and three HTTP 402 challenges). No test signs or pays.** The client uses a Base USDC x402 v2 transport implemented with viem. A real signed payment and settlement have not been exercised yet.

## Tools

- `biqCatalog`: free resource catalog.
- `biqBrief`: market brief, advertised at USD 0.01.
- `biqStablecoins`: USDC/EURC snapshot, advertised at USD 0.02.
- `biqX402Market`: seller roster and protocol conformance grades, advertised at USD 0.02.

The actual HTTP 402 determines payment requirements. Conformance grades do not establish service quality or trustworthiness.

## Configuration

| Variable | Meaning |
| --- | --- |
| `BIQ_DRY_RUN` | `1` prevents signing. Missing credentials also select dry-run. |
| `BIQ_MAX_USD` | Per-request cap, default `0.05`, with at most six decimal places. |
| `BIQ_PRIVATE_KEY` | Signing key for explicitly configured paid operation. Never commit it. |
| `BIQ_MODEL` | AI Gateway model ID used by the example. |
| `AI_GATEWAY_API_KEY` | Model credential used by the example. |

Keep `BIQ_DRY_RUN=1` during unsigned testing. Providing a valid key without that flag enables the paid branch. Tools cannot change application payment settings. The cap applies per request, not to cumulative spending.

## Dependency-free local tests

Use a Node.js release that provides `stripTypeScriptTypes` from `node:module`.

```sh
node scripts/test-core.mjs
```

The runner strips types into `evidence/core-runtime`, removes the payment key from the test environment and disables live tests. It saves output to `evidence/core-runner-tests.txt`. It does not type-check the package or exercise the AI SDK tools.

Evidence of each run is kept in `evidence/` (full build: `full-build-tests.txt` and `full-build-live-unsigned-tests.txt`). These results do not establish signing or settlement compatibility.

## Full setup and example

```sh
npm ci --ignore-scripts
npm test                      # 39 offline tests, live tests skipped
BIQ_LIVE_TESTS=1 npm test     # adds 4 unsigned checks against the real API
```

No test signs or pays. `BIQ_PRIVATE_KEY` is removed from the test environment by the dependency-free runner and is never needed by the suite.

After a successful build, configure an available AI Gateway model and credential:

```sh
export BIQ_DRY_RUN=1
export BIQ_MAX_USD=0.05
export BIQ_MODEL='provider/model-id'
npm run example -- 'Use biqBrief once and report the payment terms.'
```

The example calls `generateText` and can incur model charges. It has not been executed.

## Payment behavior and validation limits

Dry-run sends an unsigned GET and reports the Base USDC quote without loading a signer. Amount comparisons use integer USDC atomic units.

The paid implementation checks the cap, network, asset, pinned recipient, requested resource URL, authorization domain and timeout before importing the signer. It constructs an EIP-3009 authorization and attempts one signed retry. A transport failure after that attempt leaves settlement unknown; it must not trigger an automatic retry.

The pinned recipient is `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e`, observed in the unsigned challenges collected on 2026-11-27. A changed recipient requires review.

No signature or payment was created during validation. The tests stop before signer loading and do not validate the successful paid path. Returned paid responses explicitly keep `settlementVerified: false`. A future authorized paid check must inspect settlement evidence and independently verify the Base transaction, USDC amount and recipient. HTTP 200 alone does not prove settlement.

Validated: TypeScript compilation, the 39 offline tests (including the AI SDK tool wrappers) and a clean `npm ci` install in CI. Not validated yet: a real signed payment, the signed retry against the live API, settlement on Base, and the example with a real model.

## License

MIT, copyright 2026 Martin Pisacreta.
