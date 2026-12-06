# Milestone 4.1A.4A report: routing, caching, performance (Package 5)

Date: 2026-12-06. Branch `feature/phase-4-1a-4a-routing-caching-performance`, based on `main@bb0e9e3` (PR #46).

**Verdict: IMPLEMENTED and VALIDATED in CI; NOT deployed, NOT operationally verified.**
- The calculation audit is written up as an ownership matrix with nine findings.
- The router routes per calculation by an explicit, tested policy.
- A safe in-process calculation cache is in place, and batch indicator processing goes through the router.
- The two slowest Python formulas are vectorised with byte-identical output.
- No new calculation engine was created. The router chooses between the existing validated TypeScript functions and the existing Python engine.
- Nothing was moved to Python by default: no calculation is approved for primary until its shadow period is complete.
- The quant engine is still undeployed (the Package 1 hosting decision is pending). So nothing here is DEPLOYED or OPERATIONALLY VERIFIED, and no cache hit rate under production traffic exists yet.

## 1. Scope

### 4.1A.4.1 Call-site audit
**Delivered:**
- Fourteen application modules traced to the engines they use (imports and inline statistics).
- Duplicate implementations, conventions (day count, annualisation, standard deviation, risk-free rate, σ-day scaling), validation coverage and provenance checked.
- An ownership matrix with routing defaults.

**Where:** `CALCULATION_OWNERSHIP_MATRIX.md`

### 4.1A.4.2 Unified routing
**Delivered:** the existing router was extended, not replaced. `decide(op, ctx)` applies the mode, then:
- approval per calculation (`QUANT_PRIMARY_OPS`; default none);
- withdrawn calculations (`QUANT_BLOCKED_OPS`);
- circuit state;
- request size: interactive requests up to 5,000 values stay local; there is a per-call limit;
- the caller's latency budget;
- entitlement, for engine-only analytics.

TypeScript fallback works as before. Engine-only analytics return explicit `available: false` with a reason. Every result records `decision` and `computedAt`, and `cached` where it applies.

**Where:** `lib/quant/router.ts`

### 4.1A.4.3 Caching
**Delivered:** `CalcCache`:
- **Key:** instrument, data version, timeframe, parameters (order-independent), engine, engine version, model version, market-data source, entitlement scope, freshness class and as-of time.
- **Lifetimes:** per freshness class. Live values are capped at 10 s and always labelled cached with their original computation time.
- **Invalidation:** by instrument and by stale data version.
- **Concurrency and failures:** in-flight duplicate suppression; failures are never cached.
- **Bounds and monitoring:** LRU bound; counters (hit rate, shared in flight, evictions, refused unscoped writes) shown on `/admin/readiness`.
- **Privacy:** a broker data source without a user scope is refused.

Wired into market-scan chart-pattern evidence (EOD, public) and the batch indicator path.

**Where:** `lib/quant/cache.ts`, `lib/readiness-quant.ts`, `lib/intelligence/market-scan/patterns.ts`

### 4.1A.4.4 Batch and performance
**Delivered:**
- `router.indicators(items)`: several indicators per instrument, one indicator across instruments, or both.
  - Identical items are computed once; the cache is reused across calls.
  - Engine items are chunked within the engine's limits (500 items; values per call).
  - On engine failure, each chunk falls back on its own, labelled.
  - Rejected items return their error.
- Option chains and Greeks are already one request (`optionsPrice(contracts)`); measured below.
- Python: Tail Ratio and Fibonacci retracement run on 2-D sliding windows (one partition for both percentiles; window extremes found once for all six Fibonacci outputs).
- Multiprocessing and JIT acceleration were evaluated and not adopted (reasons in QUANT_ENGINE_BENCHMARKS.md).
- Chart calculations stay in the browser (XChart).

**Where:** `lib/quant/router.ts`, `app/indicators/formulas_ext.py`, `benchmarks/run.py` §6, `scripts/quant/bench-ts.ts`

## 2. Audit findings (summary)

The full table is in `CALCULATION_OWNERSHIP_MATRIX.md`.

| # | Finding | Outcome |
|---|---|---|
| F-1 | Beta is computed twice with different conventions: the Equity Agent uses log returns over ≤252 days and needs >60 pairs; index components (`lib/stats.betaCorr`) use simple returns over ≤250 days and need ≥30 pairs | **Open.** Reconciling it changes a displayed figure: Package 6 |
| F-2 | Realised volatility: (a) one internal label uses 250 sessions a year, not 252; (b) the population stdev (`lib/ta`) vs the sample stdev (Equity Agent) | (a) accepted (internal only); (b) **open**, Package 6 |
| F-3 | 6.5% risk-free rate repeated as a literal (all values agree) | **Open**, low risk |
| F-4 | Three time-to-expiry helpers | Accepted: all use 15:30 IST, calendar days / 365 |
| F-5 | Local `sma` duplicates | Accepted: identical arithmetic |
| F-6 | σ-day = IV/√252 next to T = days/365 | Accepted: market convention; the missing comment in `payoff.ts` was added |
| F-7 | Backtest and paper accounting have no second engine | Accepted: bookkeeping definitions, unit-tested |
| F-8 | Router results lacked routing provenance | **Fixed** |
| F-9 | Two slow Python formulas | **Fixed** |

## 3. Evidence

### Tests

| Suite | Result |
|---|---|
| `npm test` | 441 pass (21 new, including 8 review regressions: routing policy, cache keys, user scoping, live lifetime, in-flight sharing, invalidation, LRU, batch dedupe/cache/engine/fallback/chunking, engine-only sharing, readiness check) |
| `pytest` | 615 pass (1 new: the vectorised windows equal the per-bar loop exactly, with gaps and ties) |
| `validation.compare --check` | All indicators match the TypeScript engine on complete data. `app/indicators/validation.json` is unchanged. |
| `validation.derivatives`, `validation.statistics`, `validation.quant` | Pass; their summaries are unchanged. |
| Engine verification (`verify-engine.ts`) against a local engine | 25/25 pass |
| Contract test (`contract-test.ts`) against a local engine | Client, router and engine agree (21,724 indicator values, worst 1.7e-13) |
| `tsc`, `eslint`, `ruff`, `mypy`, OpenAPI contract | Clean |

### Benchmarks

Development container, 2026-12-06, in-process (no network).

| Workload | Before / separate | After / batched | |
|---|---|---|---|
| 300 indicator calculations (6 × 50 instruments × 250 bars) via the engine API | 2,626 ms | 577 ms | 4.5× |
| 200-contract option chain via the engine API | 1,228 ms | 15 ms | 81× |
| Tail Ratio, 20,000 bars | 1,119–1,150 ms | 87–109 ms | ~10×, identical output |
| Fibonacci retracement, 20,000 bars | 536 ms | 11–14 ms | ~45×, identical output |
| Router batch, 300 items (TypeScript) | 31 ms cold | 1.5 ms warm cache | |

## 3a. Defects found in review and fixed

Each fix has a regression test that fails on the previous code.

| Round | Defect | Fix | Test |
|---|---|---|---|
| 1 | Batch dedupe ignored timeframe, source and freshness. Two items with the same instrument and caller data version on different timeframes (daily `[1,2,3]`, weekly `[10,20,30]`) shared one result. | The dedupe identity holds every field of the cache key. A broker item without a user scope is now computed but not cached, instead of failing the batch. | `batch: same instrument and data version on different timeframes or sources are not merged` |
| 1 | Pattern-cache data version was the last bar's time, the bar count and the last close. A corrected historical candle, or a corrected latest high/low with the same close, kept the old key for up to six hours. | The data version hashes every bar's time and OHLCV. | `pattern evidence: the cache key changes when any candle is corrected` |
| 1 | Batch chunks were sized by input values, but the engine limits a batch by output values (bars × outputs). Multi-output indicators could exceed it, and the engine's 413 failed every item. | Chunks are sized by bars × outputs. A 413 on a multi-item chunk halves it and retries. | `batch: chunks are sized by the values the engine returns` |
| 2 | In shadow mode the batch path computed only in TypeScript while its decision said the engine was compared, so batches produced no shadow evidence. | Shadow batches send the same items to the engine (chunked, same limits), compare with `compareSeries` at the shadow tolerance, log `shadow_mismatch`, and return the TypeScript values with a `shadow` summary per item. If the engine fails, the TypeScript values stand. | `batch in shadow mode: the engine computes the same items…` |
| 3 | `QUANT_BLOCKED_OPS` was not applied to `shadowCompare()`, which production pages use for sampled shadow comparisons (`lib/quant/shadow.ts`). A withdrawn calculation still reached the engine. | `shadowCompare()` returns null for a withdrawn calculation, so nothing is sent. | `withdrawn calculations are not sent to the engine by production shadow comparisons either` |
| 4 | Production indicator shadowing sends all core indicators under one aggregate name (`indicators.core`), so withdrawing a single indicator (`indicator.rsi`) did not stop it reaching the engine. | `shadowIndicators()` drops each indicator the router reports withdrawn (`router.isBlocked`). If every indicator is withdrawn, nothing is sent. | `production shadow indicators leave out individually withdrawn indicators` |
| 4 | A batch kept sending chunks after the circuit breaker opened, waiting up to the timeout on each. | The circuit is checked before each chunk. Once it is open, the remaining items are computed locally and labelled. | `batch: once the circuit opens, remaining chunks are computed locally` |
| 5 | In shadow mode a cache hit returned the cached TypeScript value without an engine comparison, while its decision still said the engine was compared. A failed or mismatching first comparison was not retried until the entry expired (six hours for EOD). | Cache hits in shadow mode are queued for comparison too; the cached TypeScript value is compared and gets its `shadow` summary. Only TypeScript values are cached, never the comparison. | `batch in shadow mode: cached TypeScript values are still compared with the engine` |

## 4. Governance

- **No engine activated or deployed.** No paid API, no infrastructure, no migration. The existing TypeScript remains the default engine everywhere.
- **No calculation approved for Python primary.** Approval stays per calculation, after the 14-day, 10-session shadow period (`QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md` §6).
- **No displayed value changed by this package.** Findings that would change a displayed value (F-1, F-2(b)) are recorded for Package 6, not applied silently.
- **Indicator and strategy counts unchanged.**
- **No market data used; no results fabricated.** Benchmarks are synthetic and labelled as development-container measurements.

## 5. Remaining dependencies

| Dependency | Blocks |
|---|---|
| Engine hosting decision (Package 1) | Deployment, shadow evidence, primary approvals, production cache hit rate |
| Shadow period (≥ 14 days, ≥ 10 NSE sessions) per calculation | Listing it in `QUANT_PRIMARY_OPS` |
| Owner decision on F-1 / F-2(b) | Package 6 reconciliation of displayed beta and volatility |
