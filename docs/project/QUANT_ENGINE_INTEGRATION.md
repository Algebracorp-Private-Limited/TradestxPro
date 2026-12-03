# Quant engine integration: typed client and calculation router (4.1A.1.5)

How the Next.js app uses the Python quant engine (`services/quant-engine`) without depending on it.

## Pieces

| Piece | File | What it does |
|---|---|---|
| Types | `lib/quant/types.gen.ts` | Request types **generated** from the engine's OpenAPI contract (`docs/project/quant-engine-openapi.json`) by `scripts/quant/gen-types.mjs`. CI fails if the file is stale, so the client and the service cannot drift. |
| Client | `lib/quant/client.ts` | `QuantClient`: one typed method per route. It sends a bearer token, an `X-Request-ID` correlation id and an `X-Client-Id`. Timeout 8 s by default (30 s maximum). It refuses plain HTTP except on localhost, and turns the engine's error envelope into `QuantError` (status, code, request id, and whether the error is transient). Server-side only. |
| Router | `lib/quant/router.ts` | `CalcRouter`: one entry point for analytics both engines compute (option price, Greeks and IV; indicators). It chooses TypeScript or Python by mode, falls back, compares engines in shadow mode, and has a circuit breaker. Analytics only the engine has go through `engineOnly`. |
| Contract test | `scripts/quant/contract-test.ts` | Runs the real client and router (shadow mode) against a **running** engine. CI starts the engine it just built and runs this. |

## Modes (`QUANT_ENGINE_MODE`)

| Mode | Who answers | Engine called? | Use |
|---|---|---|---|
| `off` (default) | TypeScript | No | Today. No engine is deployed. |
| `shadow` | TypeScript | Yes. Results are compared, and any disagreement above 1e-6 (scaled) is logged as `shadow_mismatch`. | Proving a deployed engine against production inputs before switching. |
| `primary` | Python | Yes. On a timeout, network error, HTTP 429 or a 5xx, the router answers in TypeScript and the result carries `fallback` with the reason. A 4xx (bad input) is an error, not silently recomputed. | After a clean shadow period. |

**Circuit breaker:** after 3 consecutive transient failures, the engine is not called for 60 seconds (`circuit_open` is logged).

**Engine-only analytics** never fall back to a made-up value. When the engine is off or failing they return `{ available: false, reason }`. They are:
- candlestick and chart patterns;
- second-order Greeks;
- GARCH;
- VaR;
- the volatility surface;
- payoff and futures analytics.

**Environment** (Vercel, server-side; never `NEXT_PUBLIC_`):
- `QUANT_ENGINE_URL` (https)
- `QUANT_ENGINE_TOKEN` (the engine's `QUANT_ENGINE_TOKEN`)
- `QUANT_ENGINE_MODE`
- optional `QUANT_ENGINE_TIMEOUT_MS`

Without a URL and token the router is `off`, whatever the mode says.

## What uses it today

- **Market scan:** chart-pattern evidence (`lib/intelligence/market-scan/patterns.ts`). When a scan completes and the mode is `shadow` or `primary`, the top 10 equity candidates get `payload.patterns`. This holds recent chart patterns (last 20 sessions, forming or confirmed, reported at their confirmation bar) found by the engine, or the reason they are unavailable. It is labelled supporting evidence, not a trade signal. With the mode `off` nothing is called and results are unchanged.
- **Ready for the app's pricing and indicator call sites.** `router().optionsPrice(...)` and `router().indicator(...)` are drop-in. In `off` mode they return exactly what the app computes today, through the same validated TypeScript functions.

## Measured agreement

From the CI contract test, TypeScript and Python through the client and router:

| Check | Values compared | Worst difference |
|---|---|---|
| Option price, Greeks, implied volatility (BSM and Black-76) | 636 | 1.4e-10 (scaled) |
| 15 indicators on 400 bars | 11,898 | 1.7e-13 (relative) |

GARCH also answered through the router.

## Rollout (each step needs the owner's approval)

1. **Host the engine.**
   - Options and costs are in `INFRASTRUCTURE_COST_MODEL.md` (4.1A.1.6).
   - Nothing is provisioned until approved.
   - The container image is built and probed in CI (`quant-engine container` job).
2. Set the variables above with `QUANT_ENGINE_MODE=shadow`. Watch the logs for `shadow_mismatch`, `engine_error` and `circuit_open`.
3. After a clean shadow period, switch to `primary`. Revert by setting `off`; no redeploy of code is needed.

## Not done

- **Caching:** results are not cached. Every input is client-supplied, and the engine is stateless, so a cache key would be the full input. That is left until measurements show a need.
- **Call sites:** the Options Agent, Equity AI and TradeVision still call their TypeScript functions directly. They move to `router()` when the engine is deployed and has passed shadow mode.
