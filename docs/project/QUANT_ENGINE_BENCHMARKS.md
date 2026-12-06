# Quant engine benchmarks (4.1A.1.6, 4.1A.5.8; register PERF-001)

Measured on 2026-12-02 on the development container (Intel Xeon @ 2.10 GHz, 4 logical CPUs, 15 GB RAM). Shared cloud runners and small hosting instances are slower; treat these as relative numbers and orders of magnitude.

**Reproduce:**
- `cd services/quant-engine && uv run python -m benchmarks.run [--quick]`
- `node --experimental-strip-types scripts/quant/bench-ts.ts`
- `cd services/quant-engine && uv run python -m benchmarks.matrix` (§7: real HTTP, the 4.1A.5.8 matrix)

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
| /v1/options/price, 5,000 contracts with implied-volatility solves and Greeks (re-measured 2026-12-06, see note) | 499 |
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

## 7. Benchmark matrix over real HTTP (4.1A.5.8, 2026-12-06)

**Label: LOCAL SYNTHETIC.** Generated random-walk candles; the engine as a real HTTP server (uvicorn, one worker, production default limits) on 127.0.0.1 of the development container. **Not** staging, production or live-market numbers, and not a full-NSE-universe scan. Earlier sections used FastAPI's in-process test client; this one goes through a socket, so it includes the server's own request handling.

Reproduce: `cd services/quant-engine && uv run python -m benchmarks.matrix [--quick] --md out.md --json out.json`.

How to read the columns:
- **Calc**: the indicator formulas alone, in-process, summed over the indicators in the cell (for batches and chains this is inside the server and not separable: "—").
- **Serialisation**: client-side JSON encoding of the request and decoding of the response.
- **Transport+server**: total minus calc minus serialisation: loopback network, request parsing, validation and the server's JSON encoding. Network across hosts is not measured here.
- **Total p50 / p95 / p99**: client wall-clock for all requests of one repetition. With 3–5 samples, p95 and p99 are simply the largest observations, not stable tail estimates.
- **Server CPU**: user + system CPU seconds of the engine process over the whole cell (all samples together). **RSS / peak**: the process's memory after the cell and its high-water mark.
- **Failures**: samples with a non-200 answer or, for option chains, any contract returned without an implied volatility and Greeks (none in this run).
- **Option-chain inputs** (corrected 2026-12-06 after review): each premium is the Black-Scholes price at a known volatility (a smile from 14% at the money) for strikes 90–110% of spot, so every implied-volatility solve has a solution. The first run used premiums of which about half were below the no-arbitrage bound; the engine returned those contracts without Greeks and the timings understated the work. Those figures are replaced below.
- **Cache hit rate: NOT MEASURED.** The engine has no cache; the app's calculation cache sits in front of it, and its hit rate depends on real traffic. The readiness dashboard reports it once the engine runs in production. The warm-cache effect on a rerun is in §6 and the TypeScript table (300 items: 31 ms cold, 1.5 ms warm).

Label: **LOCAL SYNTHETIC**. x86_64, 4 logical CPUs, Python 3.12.3, NumPy 2.5.5. Engine: uvicorn, 1 worker, 127.0.0.1, body limit default (8,000,000 bytes).

| Cold start: process → healthy | First calculation | Warm same call p50 / p95 |
|---|---|---|
| 1,485 ms | 7.0 ms | 5.2 / 6.3 ms |

| Workload | Requests | Samples | Calc | Serialisation | Transport+server | Total p50 | p95 | p99 | Server CPU s (all samples) | RSS / peak MiB | Failures |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1,000 candles × 5 indicators | 5 | 20 | 2.1 | 7.8 | 18.6 | 28.5 | 33.2 | 34.5 | 0.36 | 157 / 157 | 0% |
| 1,000 candles × 10 indicators | 10 | 20 | 3.3 | 15.9 | 38.6 | 57.8 | 74.8 | 76.9 | 0.69 | 157 / 157 | 0% |
| 1,000 candles × 20 indicators | 20 | 20 | 10.4 | 39.1 | 87.0 | 136.5 | 162.6 | 178.1 | 1.72 | 157 / 157 | 0% |
| 1,000 candles × 50 indicators | 50 | 20 | 49.4 | 99.6 | 246.1 | 395.1 | 434.3 | 473.3 | 5.05 | 158 / 158 | 0% |
| 10,000 candles × 5 indicators | 5 | 10 | 31.3 | 131.8 | 75.3 | 238.3 | 271.9 | 271.9 | 1.08 | 161 / 162 | 0% |
| 10,000 candles × 10 indicators | 10 | 10 | 38.4 | 186.7 | 130.8 | 355.9 | 472.1 | 472.1 | 1.70 | 161 / 163 | 0% |
| 10,000 candles × 20 indicators | 20 | 10 | 157.9 | 369.1 | 248.9 | 776.0 | 904.8 | 904.8 | 3.85 | 165 / 169 | 0% |
| 10,000 candles × 50 indicators | 50 | 10 | 644.9 | 942.5 | 756.6 | 2,344.0 | 2,548.3 | 2,548.3 | 12.95 | 165 / 169 | 0% |
| 50,000 candles × 5 indicators | 5 | 3 | 114.8 | 457.4 | 339.5 | 911.7 | 928.6 | 928.6 | 1.27 | 171 / 190 | 0% |
| 50,000 candles × 10 indicators | 10 | 3 | 155.0 | 911.8 | 609.0 | 1,675.8 | 1,692.9 | 1,692.9 | 2.23 | 187 / 191 | 0% |
| 50,000 candles × 20 indicators | 20 | 3 | 575.9 | 1,772.5 | 1,115.1 | 3,463.4 | 3,740.8 | 3,740.8 | 4.99 | 200 / 221 | 0% |
| 50,000 candles × 50 indicators | 50 | 3 | 2,447.9 | 4,564.6 | 3,291.8 | 10,304.2 | 10,408.8 | 10,408.8 | 16.50 | 201 / 221 | 0% |
| 100,000 candles × 5 indicators | 5 | 3 | 235.6 | 1,183.3 | 651.6 | 2,070.5 | 2,135.5 | 2,135.5 | 2.57 | 215 / 229 | 0% |
| 100,000 candles × 10 indicators | 10 | 3 | 247.1 | 2,056.6 | 1,351.3 | 3,655.0 | 4,149.0 | 4,149.0 | 4.79 | 216 / 229 | 0% |
| 100,000 candles × 20 indicators | 20 | 3 | 1,058.5 | 3,909.0 | 2,224.2 | 7,191.6 | 7,610.1 | 7,610.1 | 10.21 | 218 / 261 | 0% |
| 100,000 candles × 50 indicators | 50 | 3 | 4,642.1 | 9,503.4 | 6,183.7 | 20,329.3 | 20,900.9 | 20,900.9 | 32.15 | 238 / 261 | 0% |

| Workload | Requests | Samples | Calc | Serialisation | Transport+server | Total p50 | p95 | p99 | Server CPU s (all samples) | RSS / peak MiB | Failures |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 50 instruments × 6 indicators × 250 bars | 1 | 5 | — | 131.9 | 294.2 | 426.1 | 569.5 | 569.5 | 1.58 | 238 / 261 | 0% |
| 100 instruments × 6 indicators × 250 bars | 2 | 5 | — | 270.2 | 585.5 | 855.8 | 937.8 | 937.8 | 2.99 | 247 / 261 | 0% |
| 200 instruments × 6 indicators × 250 bars | 3 | 5 | — | 561.5 | 1,140.2 | 1,701.7 | 1,868.5 | 1,868.5 | 5.87 | 247 / 261 | 0% |
| 500 instruments × 6 indicators × 250 bars | 6 | 5 | — | 1,372.7 | 3,002.4 | 4,375.1 | 4,861.4 | 4,861.4 | 15.32 | 247 / 261 | 0% |

| Workload | Requests | Samples | Calc | Serialisation | Transport+server | Total p50 | p95 | p99 | Server CPU s (all samples) | RSS / peak MiB | Failures |
|---|---|---|---|---|---|---|---|---|---|---|---|
| chain of 50 contracts (IV + Greeks) | 1 | 10 | — | 0.6 | 7.0 | 7.6 | 17.3 | 17.3 | 0.07 | 248 / 261 | 0% |
| chain of 200 contracts (IV + Greeks) | 1 | 10 | — | 2.4 | 20.2 | 22.6 | 69.1 | 69.1 | 0.24 | 248 / 261 | 0% |
| chain of 500 contracts (IV + Greeks) | 1 | 10 | — | 6.0 | 47.5 | 53.5 | 61.6 | 61.6 | 0.48 | 248 / 261 | 0% |
| chain of 1,000 contracts (IV + Greeks) | 1 | 10 | — | 11.3 | 90.3 | 101.5 | 149.4 | 149.4 | 0.96 | 248 / 261 | 0% |

What this adds to §1–§6:
1. **The candle × indicator grid scales linearly**, and JSON dominates: at 100,000 candles × 50 indicators the formulas take about 4.6 s of the 20 s total; serialisation (9.5 s client side) and transport+server (6.2 s) take the rest. The grid sends the same candles once per indicator, which is the worst case; the router's batch path sends them once.
2. **Scans:** 500 instruments × 6 indicators take about 4.4 s over HTTP (6 batch requests), consistent with §3. The TypeScript in-process path takes about 33 ms (table above), so the router default (TypeScript for indicators) stands.
3. **Option chains** of 1,000 contracts with implied-volatility solves take about 100 ms per request (p50, 150 ms p95), with every contract solved and given Greeks; a full NIFTY chain is interactive.
4. **Memory** stayed under 261 MiB peak for one worker across the whole run, including 100,000-candle requests; **cold start** to a healthy process was about 1.5 s, and the first calculation about 7 ms. The default 8 MB body limit accepted 100,000 OHLCV candles at 4 decimals.
5. **No failures** at any size with the production default limits.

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
   - 5,000 option contracts with implied-volatility solves and Greeks: about 0.5 s (corrected 2026-12-06: the first measurement, 221 ms, used premiums of which about half were below the no-arbitrage bound, so those contracts were returned without Greeks; with valid premiums every contract is solved).
   - A strategy payoff: about 10 ms.
   - Chart patterns on 1,000 bars: about 7 ms.
   - GARCH on 2,500 returns: about 30–40 ms.
   - VaR: about 10 ms.
7. **Limits hold the worst case.** Series are capped at 100,000 bars, batches at 2,000,000 output points, and rolling work is chunked (memory about 70–100 MB on the largest windows: `FINANCIAL_VALIDATION_REPORT.md`). Calculations are bounded by the request timeout.

These figures feed `INFRASTRUCTURE_COST_MODEL.md`.
