# Quant engine benchmarks (4.1A.1.6, register PERF-001)

Measured on 2026-12-02 on the development container (Intel Xeon @ 2.10 GHz, 4 logical CPUs, 15 GB RAM). Shared cloud runners and small hosting instances are slower; treat these as relative numbers and orders of magnitude.

**Reproduce:**
- `cd services/quant-engine && uv run python -m benchmarks.run [--quick]`
- `node --experimental-strip-types scripts/quant/bench-ts.ts`

These are not CI gates, because runner speeds vary too much.

## Python quant engine

Machine: x86_64, 4 logical CPUs, Python 3.12.3, NumPy 2.5.5

### 1. Indicator formulas (NumPy), median ms

| Indicator | 1,000 bars | 10,000 bars | 100,000 bars |
|---|---|---|---|
| sma | 0.1 | 0.5 | 5.9 |
| ema | 0.2 | 2.0 | 20.6 |
| rsi | 0.5 | 4.2 | 44.9 |
| atr | 0.2 | 2.0 | 22.2 |
| macd | 0.7 | 6.3 | 65.7 |
| bb | 0.3 | 1.9 | 16.9 |
| supertrend | 0.9 | 8.7 | 101.4 |
| adx | 0.9 | 9.1 | 94.6 |
| vwap | 1.0 | 10.2 | 115.3 |
| ichimoku | 1.0 | 7.6 | 55.1 |
| maxdd | 1.5 | 19.8 | 173.8 |
| linreg | 0.2 | 2.0 | 19.8 |

### 2. HTTP API in-process (/v1/indicators/calculate: validation + calculation + JSON), median ms

| Indicator | 1,000 bars | 10,000 bars | 100,000 bars |
|---|---|---|---|
| ema | 11.9 | 50.1 | 374.6 |
| rsi | 11.6 | 46.4 | 489.8 |
| supertrend | 12.0 | 54.5 | 500.5 |
| ichimoku | 11.5 | 52.4 | 451.3 |

### 3. Scan-sized workload (/v1/indicators/batch, 6 indicators × 250 daily bars per instrument)

| Instruments | Requests | Total ms | ms per instrument |
|---|---|---|---|
| 50 | 1 | 514 | 10.3 |
| 500 | 6 | 5409 | 10.8 |

### 4. Derivatives, patterns and risk, median ms

| Workload | ms |
|---|---|
| /v1/options/price, 5,000 contracts with implied-volatility solves | 221 |
| /v1/options/payoff, bull call spread with Greeks and probability of profit | 8 |
| chart patterns, 1,000 bars (swings, all 19 patterns, status) | 7 |
| chart patterns, 10,000 bars (swings, all 19 patterns, status) | 74 |
| GARCH(1,1) fit + forecast, 2,500 returns | 30 |
| /v1/risk/var, 2,500 returns | 10.3 |

**Process footprint** (measured):
- Import and app creation take 0.5–0.7 s.
- About 91 MB resident per worker, about 225 MB for the default 2 Uvicorn workers.
- The container runs with a 512 MB limit in CI.

### 5. Greeks, optimisation and simulation (4.1A.3C), through the API, median ms

Measured on 2026-12-05 on the same development container (`uv run python -m benchmarks.run --quick`).

| Workload | ms | Solver status |
|---|---|---|
| /v1/options/positions, 100 positions (per unit, lot, position, portfolio) | 12 | — |
| /v1/options/scenarios, 20 positions, 84 scenarios (full revaluation + Taylor) | 15 | — |
| /v1/strategy/optimize minMaxLoss, 18 contracts, one expiry, ≤4 legs, ≤5 lots | 41 | OPTIMAL |
| /v1/strategy/optimize minCapital, 18 contracts, one expiry, ≤4 legs, ≤5 lots | 65 | OPTIMAL |
| /v1/strategy/optimize maxRewardRisk, 18 contracts, one expiry, ≤4 legs, ≤5 lots | 651 | OPTIMAL |
| /v1/strategy/optimize targetDelta, 18 contracts, one expiry, ≤4 legs, ≤5 lots | 1363 | OPTIMAL |
| /v1/strategy/optimize minVolExposure, 18 contracts, one expiry, ≤4 legs, ≤5 lots | 218 | OPTIMAL |
| /v1/strategy/optimize minMaxLoss, 36 contracts, two expiries | 121 | OPTIMAL |
| /v1/portfolio/covariance, 1,000 periods × 20 assets, Ledoit-Wolf | 24 | — |
| /v1/portfolio/optimize minVariance, 1,000 × 20 | 25 | OPTIMAL |
| /v1/portfolio/optimize maxSharpe, 1,000 × 20 | 58 | OPTIMAL |
| /v1/portfolio/optimize riskParity, 1,000 × 20 | 26 | OPTIMAL |
| /v1/portfolio/optimize minExpectedShortfall, 1,000 × 20 | 58 | OPTIMAL |
| /v1/simulation/portfolio gbm, 3 assets, 10,000 paths × 21 steps | 32 | — |
| /v1/simulation/portfolio blockBootstrap, 3 assets, 10,000 paths × 21 steps | 22 | — |
| /v1/simulation/strategy, iron condor, 10,000 paths, 5-day horizon | 37 | — |

The strategy optimiser's time grows with the number of contracts, expiries, legs and lots. During development a 68-contract, multi-expiry universe reached the time limit; such a run is labelled `FEASIBLE (time limit reached; may not be optimal)`, never optimal. The time limit is capped at the calculation timeout minus 1 s.

### 6. Batching and vectorisation (4.1A.4A, Package 5), median ms

Measured on 2026-12-06 on the same container: `--quick` run, in-process, with **no network** between the caller and the engine. Real network round trips widen the gap in favour of batching.

| Workload | Separate requests | One request | Speed-up |
|---|---|---|---|
| 6 indicators × 50 instruments, 250 bars (300 calculations) | 2,626 | 577 | 4.5× |
| Option chain, 200 contracts with implied volatility and Greeks | 1,228 | 15 | 81× |

| Formula, 20,000 bars | Before (per-window loop) | After (vectorised windows) | Output |
|---|---|---|---|
| Tail Ratio (`tailratio`) | 1,119–1,150 | 87–109 | identical (max difference 0) |
| Fibonacci retracement (`fibretrace`, 6 outputs) | 536 | 11–14 | identical (max difference 0) |

## The app's TypeScript (in-process, Node)

Node v22.23.5
| Workload | ms |
|---|---|
| lib/ta EMA + RSI + ATR + MACD + Bollinger + ADX, 1,000 bars | 1.9 |
| lib/ta EMA + RSI + ATR + MACD + Bollinger + ADX, 10,000 bars | 4.6 |
| lib/ta EMA + RSI + ATR + MACD + Bollinger + ADX, 100,000 bars | 52.7 |
| scan: 50 instruments × 6 indicators × 250 bars (in-process) | 3 |
| scan: 500 instruments × 6 indicators × 250 bars (in-process) | 33 |
| router batch, 6 indicators × 50 instruments (300 items), cold cache (2026-12-06) | 31 |
| router batch, the same 300 items each requested twice (duplicates computed once) | 32 |
| router batch, 300 items, warm cache (rerun on unchanged bars) | 1.5 |

## What the numbers mean

1. **Indicator arithmetic is cheap in both engines.** Six indicators on 100,000 bars take about 50 ms in TypeScript; single NumPy indicators take 6–175 ms at that size.
2. **Over HTTP, payload encoding dominates.** One indicator on 100,000 bars costs about 0.4–0.5 s through `/v1/indicators/calculate`, against tens of milliseconds for the arithmetic. Large series should stay in-process unless an engine-only analytic needs them.
3. **Scans should not route indicators through the engine.**
   - A 500-instrument scan costs about 5.4 s through the batch API, against about 35 ms in-process in TypeScript: roughly 160 times more.
   - The calculation router therefore defaults to TypeScript.
   - The engine is used for what only it provides (patterns, second-order Greeks, GARCH, VaR, the surface) and for shadow validation (`QUANT_ENGINE_INTEGRATION.md`).
4. **Batch, never loop (Package 5).**
   - When work does go to the engine, one batch request is 4.5 times faster than separate requests for scan-sized indicator work, and 81 times faster for a 200-contract chain.
   - The router's `indicators()` batches and splits within the engine's limits.
   - Duplicate items and reruns on unchanged bars are served once, or from the cache.
5. **Multiprocessing and numerical acceleration (Numba and the like) were evaluated and not adopted.**
   - Per-request work is milliseconds and is dominated by JSON encoding.
   - Cloud Run already runs requests in parallel across workers and instances.
   - A JIT dependency would add image size and cold-start time for no measured gain.
   - Vectorising the two slow formulas (above) removed the only hot spots measured.
6. **Engine-only analytics are fast enough for interactive use.**
   - 5,000 option contracts with implied-volatility solves: about 0.2 s.
   - A strategy payoff: about 10 ms.
   - Chart patterns on 1,000 bars: about 7 ms.
   - GARCH on 2,500 returns: about 30–40 ms.
   - VaR: about 10 ms.
7. **Limits hold the worst case.** Series are capped at 100,000 bars, batches at 2,000,000 output points, and rolling work is chunked (memory about 70–100 MB on the largest windows: `FINANCIAL_VALIDATION_REPORT.md`). Calculations are bounded by the request timeout.

These figures feed `INFRASTRUCTURE_COST_MODEL.md`.
