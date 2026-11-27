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

Before adding this runner, the integrated client passed 31 local tests with four live tests skipped. Evidence: `evidence/integrated-client-tests.txt`. An earlier execution passed the free catalog and three real unsigned 402 tests; see `evidence/native-node-tests.txt`. Those results do not establish signing or settlement compatibility.

## Full setup and example

Dependency installation previously exited with code 137, and disk space subsequently fell to 88 MB. Check available space before another installation; this project's preparation threshold is 580 MiB. Once resources are available:

```sh
npm install --ignore-scripts --no-audit --no-fund ai zod viem
npm install --save-dev --ignore-scripts --no-audit --no-fund typescript @types/node
npm run build
npm test
```

The custom v2 transport does not use the inspected legacy `x402-fetch` wrapper. The commands above and a clean-directory setup remain unverified.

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

Remaining work includes full compilation, SDK integration validation, signing and retry validation, and a clean-directory setup. Real settlement and submission remain pending.

## License

MIT, copyright 2026 Martin Pisacreta.
