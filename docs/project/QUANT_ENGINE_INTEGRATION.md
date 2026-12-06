# Quant engine integration: typed client and calculation router (4.1A.1.5)

How the Next.js app uses the Python quant engine (`services/quant-engine`) without depending on it.

## Pieces

| Piece | File | What it does |
|---|---|---|
| Types | `lib/quant/types.gen.ts` | Request types **generated** from the engine's OpenAPI contract (`docs/project/quant-engine-openapi.json`) by `scripts/quant/gen-types.mjs`. CI fails if the file is stale, so the client and the service cannot drift. |
| Client | `lib/quant/client.ts` | `QuantClient`: one typed method per route. It sends a bearer token, an `X-Request-ID` correlation id and an `X-Client-Id`. Timeout 8 s by default (30 s maximum). It refuses plain HTTP except on localhost, and turns the engine's error envelope into `QuantError` (status, code, request id, and whether the error is transient). Server-side only. |
| Router | `lib/quant/router.ts` | `CalcRouter`: one entry point for analytics both engines compute (option price, Greeks and IV; indicators, singly or in batches). It chooses TypeScript or Python by mode and routing policy, falls back, compares engines in shadow mode, and has a circuit breaker. Analytics only the engine has go through `engineOnly`. Every result says which engine answered, why (`decision`) and when (`computedAt`). |
| Cache | `lib/quant/cache.ts` | `CalcCache` (4.1A.4.3): in-process cache of calculation results. See *Caching* below. |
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

## Routing policy (4.1A.4.2)

The mode is the ceiling; the policy decides per calculation (`router.decide(op, ctx)`, pure and tested):

| Rule | Result |
|---|---|
| No engine configured, or mode `off` | TypeScript |
| Listed in `QUANT_BLOCKED_OPS` (validation withdrawn) | TypeScript; an engine-only analytic is reported unavailable |
| Circuit open | TypeScript |
| Mode `shadow` | TypeScript answers; the engine is compared |
| Mode `primary`, not listed in `QUANT_PRIMARY_OPS` | TypeScript, `decision: "<op> is not approved for Python primary"` |
| Interactive request (`ctx.interactive`) of at most `QUANT_LOCAL_MAX_POINTS` values (default 5,000) | TypeScript: no network call for a chart-sized calculation |
| Caller's `latencyBudgetMs` below `QUANT_ENGINE_LATENCY_MS` (default 150) | TypeScript |
| Input above `QUANT_MAX_POINTS_PER_CALL` (default 2,000,000) | TypeScript (batches are split into chunks instead) |
| Otherwise | Python, with TypeScript fallback on transient failure |

Engine-only analytics return `{ available: false, reason }` when the engine is not configured, the calculation is withdrawn, the caller says the user is not entitled (`ctx.entitled === false`), the input is too large, or the circuit is open. The router never substitutes another value.

**Batches:** `router.indicators(items)` computes several indicators over several instruments in one call.
- Identical items (same instrument, data version, indicator and parameters) are computed once.
- Results are reused from the cache.
- Items routed to the engine go in as few `/v1/indicators/batch` requests as its limits allow (500 items; output values, bars × outputs, per call). A chunk the engine still finds too large (413) is halved and retried.
- If the engine fails, only that chunk falls back to TypeScript, and each of its items says so.
- An item the engine rejects reports the error; no value is substituted.
- In `shadow` mode the engine computes the same items in one batch. The TypeScript values are returned with a per-item `shadow` summary, and disagreements are logged as `shadow_mismatch`.

## Caching (4.1A.4.3)

`lib/quant/cache.ts`, in-process. There is one cache per server instance; a cold instance recomputes.
- **Key:**
  - calculation;
  - instrument;
  - data version (for example the last bar's time, count and close, or a content hash);
  - timeframe;
  - parameters (order-independent);
  - engine, engine version and model version;
  - market-data source;
  - entitlement scope (`public` or `user:<id>`);
  - freshness class;
  - as-of time where the clock matters.
- **Private broker data:** a key with a broker source (`dhan`, `kite`, …) must be user-scoped, or the cache refuses it. One user's broker-derived results can never be served to another.
- **Lifetimes:**
  - `live`: 2 s (`QUANT_CACHE_LIVE_TTL_MS`, capped at 10 s);
  - `intraday`: 60 s;
  - `eod`: 6 h;
  - `static`: 24 h.
  - Every served value carries `cached: true` and its original `computedAt`, so it is never presented as freshly computed live data.
- **Failures** are not cached. Concurrent identical requests share one computation.
- **Invalidation:**
  - `invalidate(instrument)` (corporate action, corrected bar);
  - `invalidateStale(instrument, currentVersion)`;
  - a new data version is a new key anyway.
- **Bounded:** LRU, `QUANT_CACHE_MAX_ENTRIES` (default 5,000).
- **Monitoring:** hit rate, shared in-flight requests, misses, evictions and refused unscoped writes are shown on `/admin/readiness` ("Calculation routing and cache").
- **Users today:**
  - market-scan chart-pattern evidence: EOD, public, keyed by instrument and a hash of every bar;
  - the batch indicator path.
- **Not cached:** futures analytics. They use live quotes, and the page already bounds the engine call to 3 s.

**Environment** (Vercel, server-side; never `NEXT_PUBLIC_`):
- `QUANT_ENGINE_URL` (https)
- `QUANT_ENGINE_TOKEN` (the engine's `QUANT_ENGINE_TOKEN`)
- `QUANT_ENGINE_MODE`
- optional `QUANT_ENGINE_TIMEOUT_MS`
- optional policy:
  - `QUANT_PRIMARY_OPS`
  - `QUANT_BLOCKED_OPS`
  - `QUANT_LOCAL_MAX_POINTS`
  - `QUANT_ENGINE_LATENCY_MS`
  - `QUANT_MAX_POINTS_PER_CALL`
- optional cache settings:
  - `QUANT_CACHE_LIVE_TTL_MS`
  - `QUANT_CACHE_MAX_ENTRIES`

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
3. After a clean shadow period for a calculation (at least 14 days and 10 NSE sessions), switch to `primary` and list that calculation in `QUANT_PRIMARY_OPS`. Revert by removing it from the list, or by setting `off`; no code redeploy is needed.

## Not done

- **Call sites:** the Options Agent, Equity AI and TradeVision still call their TypeScript functions directly. They move to `router()` when the engine is deployed and has passed shadow mode.
