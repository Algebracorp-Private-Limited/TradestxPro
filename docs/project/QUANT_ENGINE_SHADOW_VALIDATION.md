# Quant engine shadow validation (Phase 4.1A.2.6)

Status on 2026-12-05: **not started.** The engine is not deployed and migration 008 is not applied. No observations exist; none may be fabricated or back-filled.

## Purpose

Before any calculation moves to the Python engine, both engines compute it on real production inputs for a sustained period and every disagreement is recorded. TypeScript stays authoritative throughout: the user always sees the TypeScript answer.

## What is compared

Before this milestone the router's shadow path existed but no production code called it, so `QUANT_ENGINE_MODE=shadow` would have produced no comparisons. Now:

| Call site | Inputs (real) | Compared | Op |
|---|---|---|---|
| Options Agent chain load (`lib/agent/service.ts` loadChain: analysis, contract page, scans, monitor) | live broker premiums: three strikes either side of the money and the two farthest at each end, calls and puts | implied volatility (as its price effect), price, delta, gamma, theta, vega, rho | `options.price` |
| Options Agent bar load (loadBars: 5-minute intraday or daily, 300 bars) | broker or stored candles | SMA, EMA, RSI, MACD, ATR, ADX, Bollinger, stochastic, Supertrend, CCI, OBV, MFI (every output, every bar) | `indicators.core` |
| Equity Agent daily bars (barsFor: up to 3 stocks per load) | stored EOD candles | same 12 indicators | `indicators.core` |

The TypeScript side is the indicator registry the app's charts and agents use (`lib/ta` via the XChart SDK definitions) and the app's option pricing (`lib/options/bs.ts`, `lib/intelligence/options/pricing.ts`).

## Rules

- **Tolerance**: `SHADOW_TOL = 1e-6` in scaled units (price ÷ spot, delta, gamma × spot, theta ÷ (spot/365), vega and rho ÷ (spot/100); indicators ÷ the series' median absolute value). One side producing a value and the other not is a mismatch (stored with `max_diff` NULL, i.e. infinite).
- **Timing**: comparisons run after the response is sent (`next/server` `after()`); a user request never waits for the engine.
- **Sampling**: each (operation, symbol, timeframe) at most once per `QUANT_SHADOW_COOLDOWN_MIN` minutes (default 10) per server process; at most 3 Equity Agent stocks per load.
- **Failures**: an engine error or timeout is recorded (`engine-error`, `timeout`, with the error code) and counts toward the circuit breaker; it never affects the page.
- **Privacy**: rows hold calculation metadata only: symbol, timeframe or expiry, counts, differences, latencies, conditions. No user id, no prices.

## Register: `quant_shadow_observations` (migration 008)

| Column | Meaning |
|---|---|
| observed_at, session_d | when, and the NSE (IST) session date |
| market_phase | pre-open, opening (first 30 min), session, closing (last 30 min), after-close, closed-day |
| op, symbol, timeframe | what was compared (`timeframe` holds the expiry for options) |
| outcome | agreed, mismatch, engine-error, timeout |
| compared, max_diff, tolerance | values compared, worst scaled difference, tolerance used |
| ts_ms, py_ms | TypeScript compute time; engine round trip from Vercel |
| error_code | for failures |
| missing_bars | bars with a missing OHLC value in the input |
| conditions | JSON: bars, intraday, efficiencyRatio20, trend (trending/range), realizedVolAnn20; for options: contracts, daysToExpiry, expiryDay (true only when the NSE/IST session date is the expiry date and the market is open), deepItm, deepOtm, nearAtm |
| engine_revision | Cloud Run revision that answered this comparison (from that response's own `x-quant-revision` header, so concurrent requests during a rollout are attributed correctly) |

Apply (owner, after review): `npm run db:migrate -- --database-url <production-url>` (dry run: lists pending migrations), then the same with `--apply`. The script never reads the URL from the environment, so production cannot be migrated by accident. Until it is applied, comparisons are only logged (`shadow_mismatch` events) and the dashboard says the register is missing.

## Acceptance criteria (evaluated live on `/admin/readiness`, `lib/quant/shadow-report.ts`)

Only **completed comparisons** (outcome `agreed` or `mismatch`) count toward the period, the sessions and coverage. Engine errors and timeouts are kept and reported separately; an engine that fails every call never starts the period.

1. At least **14 calendar days** from the first completed comparison and at least **10 NSE trading sessions** with a completed comparison during market hours.
2. Each condition covered at least once by a completed comparison: trending; range-bound; high volatility (top third of observed realised volatility); low volatility (bottom third); daily; intraday; market opening; market closing; expiry session; deep ITM; deep OTM; bars with missing values.
3. **Zero unresolved mismatches.** Any mismatch turns the check *degraded*; it must be investigated and the cause fixed (or the tolerance justified in FINANCIAL_VALIDATION_REPORT.md) before approval.
4. Engine errors and timeouts at most **5%** of all attempts (`SHADOW_MAX_FAILURE_RATE`; a proposed limit the owner may change). Above it the verdict stays in progress.
5. Failure rate, engine latency (p50/p95/p99) and cost reviewed and accepted by the owner.

If the period ends without full coverage (for example, no expiry session with live chains), it is extended; observations are never synthesised.

## Useful queries

```sql
-- progress by day
SELECT session_d, op, outcome, count(*) FROM quant_shadow_observations GROUP BY 1, 2, 3 ORDER BY 1 DESC;
-- every mismatch, newest first
SELECT observed_at, op, symbol, timeframe, compared, max_diff, conditions, engine_revision
FROM quant_shadow_observations WHERE outcome = 'mismatch' ORDER BY observed_at DESC;
-- engine latency by phase
SELECT market_phase, percentile_cont(0.95) WITHIN GROUP (ORDER BY py_ms) AS p95_ms, count(*)
FROM quant_shadow_observations WHERE outcome IN ('agreed', 'mismatch') GROUP BY 1;
```

## Observation log

| Period | Observations | Sessions | Agreed | Mismatch | Failures | Coverage gaps | Notes |
|---|---|---|---|---|---|---|---|
| — | 0 | 0 | — | — | — | all | Not started (engine not deployed) |

Pre-production check (local engine, synthetic inputs, 2026-12-05; not part of the observation period): 12 indicators on 300 daily bars with one missing high, 5,349 values, max scaled difference 2.0e-13; 22 option contracts on a 3-day chain (4 deep ITM, 4 deep OTM), 140 values, max 1.8e-12.
