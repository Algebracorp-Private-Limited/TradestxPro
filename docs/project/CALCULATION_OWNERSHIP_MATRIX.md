# Calculation ownership matrix (4.1A.4.1)

Audit of where TradeStxPro's financial calculations live and which engine owns each one. Audited on 2026-12-06 against `main` at bb0e9e3 (after Package 4). Method:
- per-module import listing of the shared maths libraries;
- a search for inline statistics (volatility, beta, correlation, drawdown, VaR, √252/√365 annualisation, risk-free literals, day-count helpers);
- reading each hit.

The rule this programme sets is followed: not every calculation goes through Python. Each use case keeps the most appropriate validated engine.

## Engines

| Engine | Where | Validated by | Use |
|---|---|---|---|
| **TS shared maths** | `lib/ta/indicators.ts` (SMA, EMA, stdev, RSI, MACD, Bollinger, ATR, ADX, Supertrend, VWAP); `lib/options/bs.ts` (Black–Scholes–Merton price, Greeks, IV, `yearsToExpiry`); `lib/intelligence/options/pricing.ts` (Black-76 and the model switch); `lib/stats.ts` (beta, correlation); `lib/intelligence/technical/regime.ts` (regime metrics) | `tests/*.test.ts`; cross-checked against the Python engine (`validation/quant`, FINANCIAL_VALIDATION_REPORT.md) | Server-side analytics, agents, screens |
| **XChart SDK** | `lib/xchart-sdk/indicators/` (built-in + native definitions, incremental nodes) | SDK tests; the router's `localIndicator` runs these same definitions, and CI compares them with the engine | Charts in the browser: computed locally, incrementally, no network |
| **Python quant engine** | `services/quant-engine` (200+ indicators, chart patterns, stats/regression/time series, volatility models, VaR/ES, higher-order Greeks, strategy and portfolio optimisation, Monte Carlo) | `pytest` (615), `validation.quant`, OpenAPI contract test | Engine-only analytics; Python primary only for calculations approved after shadow |
| **Router** | `lib/quant/router.ts` (+ `cache.ts`) | `tests/quant-router.test.ts`, `tests/quant-cache.test.ts`, `scripts/quant/verify-engine.ts` | Chooses the engine per calculation; shadow comparison; batching; cache |

## Ownership by application module

**Columns:**
- **Direct TS**: calculations done in TypeScript.
- **Python-routed**: calls that go through the router.
- **Owner**: the engine that should own each calculation.
- **Provenance**: what the output says about how it was computed.

### XChart (`lib/xchart-sdk`, `app/xchart-demo`)
- **Direct TS:** every chart indicator, incremental on live bars.
- **Python-routed:** none.
- **Owner:** XChart SDK (stays local: redraws on every tick, no network).
- **Provenance:** indicator definition, parameters, and the validation and limits text per indicator.

### Equity AI (`lib/intelligence/equity`)
- **Direct TS:** lib/ta indicators, regime metrics, sizing, costs.
- **Python-routed:** none yet.
- **Owner:** TS shared maths.
- **Provenance:** grounding and freshness via `validation/grounding`, `core/freshness`.

### Investment AI / Equity Agent (`lib/agent/equity`)
- **Direct TS:** returns, 52-week range, max drawdown, annual volatility (√252 on log returns), beta (log returns, ≤252 days, >60 pairs), local SMA/stdev helpers.
- **Python-routed:** shadow indicators (`quant/shadow`).
- **Owner:**
  - TS shared maths;
  - beta should come from `lib/stats.betaCorr`; see finding F-1.
- **Provenance:** metrics are labelled with their windows; no engine label.

### MarketScan AI (`lib/intelligence/market-scan`)
- **Direct TS:** lib/ta, data cleaning (`ta/clean`), regime, strategy evaluation.
- **Python-routed:** chart patterns (`engineOnly("patterns.chart")`), now cached per instrument and bar set.
- **Owner:**
  - TS for indicators and regime;
  - **Python** for patterns (engine-only).
- **Provenance:** `source: "python-quant-engine"` on pattern evidence; `available: false` with a reason when off.

### Options AI (`lib/intelligence/options`)
- **Direct TS:** BSM / Black-76 price, Greeks and IV (`pricing.ts`); chain analytics; regime.
- **Python-routed:** shadow options pricing.
- **Owner:**
  - TS for first-order Greeks;
  - **Python** for second-order Greeks.
- **Provenance:** the model (`bsm` / `black76`) is reported; grounding.

### Option Chain Intelligence (`lib/options/chain.ts`, `option-screener.ts`, `analysis.ts`)
- **Direct TS:** IV and Greeks per strike (bs.ts), PCR, max pain.
- **Python-routed:** shadow options pricing (sampled).
- **Owner:** TS (an interactive chain of ~100 strikes prices in under 1 ms locally).
- **Provenance:** the `RISK_FREE` constant; the chain timestamp.

### Options Agent (`lib/agent`)
- **Direct TS:** BSM via bs.ts, payoff curves and scenario grid (`payoff.ts`), lib/ta wrappers.
- **Python-routed:**
  - second-order Greeks (`engineOnly("options.secondOrder")`);
  - futures analytics;
  - shadow.
- **Owner:**
  - TS for price, first-order Greeks and payoff;
  - **Python** for second-order Greeks.
- **Provenance:** second-order Greeks are marked as engine-sourced and are absent with a reason when off.

### Strategy AI (`lib/intelligence/strategy`)
- **Direct TS:** leg pricing (bs.ts), payoff, `pnlAt`, costs.
- **Python-routed:** none in the app. The engine's strategy optimiser (`/v1/strategy/optimize`) is not wired into the app yet (Package 6).
- **Owner:**
  - TS for evaluation;
  - **Python** for constrained optimisation.
- **Provenance:** plan validation (`validation/plans`).

### Futures AI (`lib/intelligence/futures`, `lib/quant/futures.ts`)
- **Direct TS:** basis, simple annualised carry (basis% × 365 / days), roll, price–OI pattern.
- **Python-routed:** futures analytics panel (`engineOnly("futures.analytics")`).
- **Owner:**
  - TS for basis and carry;
  - **Python** for fair value, implied dividend and continuous carry.
- **Provenance:** the panel is absent or says why when the engine is off. The carry convention is identical in both engines (checked).

### TradeVision AI (`lib/intelligence/tradevision`)
- **Direct TS:** scenario repricing (BSM), stress tests (σ-day = IV/√252), lib/ta.
- **Python-routed:** none.
- **Owner:** TS (scenario grids are small and interactive).
- **Provenance:** grounding; notes when IV is missing.

### Paper trading (`lib/intelligence/paper`)
- **Direct TS:** fills, P&L, charges (`risk/costs`).
- **Python-routed:** none.
- **Owner:** TS (accounting, not analytics).
- **Provenance:** charges itemised.

### Backtesting (`lib/intelligence/backtest`)
- **Direct TS:** trade simulation, win rate, profit factor, R-multiple drawdown, Wilson interval.
- **Python-routed:** none.
- **Owner:** TS (its own definitions, in R units).
- **Provenance:** the sample size is shown with every statistic.

### Risk calculations (`lib/intelligence/risk`)
- **Direct TS:** position sizing, costs.
- **Python-routed:** VaR/ES, Monte Carlo, portfolio optimisation (engine endpoints; not yet called from screens).
- **Owner:**
  - TS for sizing and costs;
  - **Python** for VaR/ES, simulation and optimisation.
- **Provenance:** engine results carry `provenance` (engine, version, libraries, request id).

### Index components / EOD (`lib/stats.ts`, `lib/eod.ts`, `lib/index-components.ts`)
- **Direct TS:** beta and correlation against NIFTY 50 (simple returns, ≤250 days, ≥30 pairs).
- **Python-routed:** none.
- **Owner:** TS shared maths (`lib/stats.betaCorr`).
- **Provenance:** the window is stated on the page ("one year of daily").

### XScript (`lib/xscript`)
- **Direct TS:** lib/ta.
- **Python-routed:** none.
- **Owner:** TS.
- **Provenance:** none.

## Findings

| # | Kind | Finding | Status / owner |
|---|---|---|---|
| F-1 | Duplicate implementation, inconsistent convention | Beta is computed twice with different conventions. `lib/agent/equity/engine.ts` uses log returns over ≤252 days and needs >60 pairs. `lib/stats.betaCorr` (index components) uses simple returns over ≤250 days and needs ≥30 pairs. The same stock can show slightly different betas on the Equity Agent and on the index page. | **Open.** Recommended: the Equity Agent calls `betaCorr(…, 252)`. This changes a displayed figure, so it belongs to Package 6 (application integration and AI acceptance), not this package. **Package 6: still open. Awaiting the owner's decision because it changes displayed betas.** |
| F-2 | Inconsistent convention | Realised volatility differs in two ways. (a) Annualisation: the Equity Agent and regime engine use √252; `lib/quant/shadow.ts` uses 250 sessions a year when labelling market conditions on shadow observations; the Python engine defaults to 252. (b) Standard deviation: the regime engine's 20-day realised volatility uses `lib/ta.stdev`, which is the population form (÷n), while the Equity Agent's one-year volatility uses a local sample form (÷n−1). The gap is about 2.6% of the value on 20 bars and 0.2% on 252. | **(a) accepted.** The shadow label is internal: it buckets observations into high/low volatility and is never displayed. Everything users see uses √252. **(b) open.** The two are different displayed metrics (20-day regime vs one-year), but they should share one estimator. Recommended: the sample form, as in the Python engine's realised-volatility endpoint. This changes displayed values, so it belongs to Package 6. **Package 6: still open. Awaiting the owner's decision because it changes the displayed 20-day volatility by about 2.6%.** |
| F-3 | Duplicate constant | The 6.5% risk-free rate appears as a literal in about 10 files alongside `RISK_FREE` in `lib/options/chain.ts` (and a second `RISK_FREE` in `lib/agent/payoff.ts`). All values agree. | **Resolved (Package 6).** `lib/options/conventions.ts` holds the rate, day counts, NSE expiry time and time-to-expiry. All 15 modules that use them import it. No displayed value changed. |
| F-4 | Duplicate helpers, consistent | Time to expiry is written three ways (`bs.yearsToExpiry`, `options/contract.yearsTo`, `tradevision/scenarios.yrs`). All three use 15:30 IST (= 10:00 UTC) and calendar days / 365, which matches the engine. | **Accepted.** Consistent. |
| F-5 | Duplicate helpers | Local `sma` in `lib/agent/equity/engine.ts` and a local `sma` series in `lib/agent/equity/service.ts` duplicate `lib/ta.sma`, with identical arithmetic. The local `stdev` there is the sample form, unlike `lib/ta.stdev`; see F-2(b). | **`sma` accepted** (consistent; cleanup candidate). **`stdev`:** see F-2. |
| F-6 | Convention note | σ-day scaling uses IV/√252 (trading days) in `agent/payoff.ts` and `tradevision/scenarios.ts`, while option time to expiry uses calendar days / 365. This is standard market practice: IV is quoted per calendar year, and one-day moves are scaled by trading days. | **Accepted.** Documented in both files (the comment in `payoff.ts` was added in this package). |
| F-7 | Unvalidated against an independent engine | Backtest statistics and paper-trading accounting have no second engine. They are tested only against hand-computed cases. | **Accepted.** They are bookkeeping definitions, not models. |
| F-8 | Missing provenance | Router results did not say why an engine answered or when the value was computed. | **Fixed in this package:** `Routed` carries `decision` and `computedAt`; cached values say `cached: true` with their original time. |
| F-9 | Performance | Tail Ratio (per-window percentile sort) and Fibonacci retracement (six passes per window) were the slowest Python formulas. | **Fixed in this package:** vectorised windows, identical output. |

No other duplicate pricing model was found. Everything prices through `lib/options/bs.ts` or `lib/intelligence/options/pricing.ts`, which itself calls bs.ts for BSM. No module computes VaR, GARCH, chart patterns or second-order Greeks in TypeScript; those are engine-only and report `available: false` when the engine is off.

## Routing defaults (4.1A.4.2)

| Calculation | Default engine | Engine when approved | Why |
|---|---|---|---|
| Chart indicators (XChart) | XChart SDK, in the browser | (never routed) | Interactive and incremental; a network call per tick would be slower and costly |
| Indicators server-side (`indicator.*`, batch) | TypeScript | Python, if listed in `QUANT_PRIMARY_OPS` after shadow | Small interactive requests (≤ `QUANT_LOCAL_MAX_POINTS`) stay local even when approved |
| Option price, IV, first-order Greeks (`options.price`) | TypeScript | Python, if approved | Agreement already proven in CI; shadow in production first |
| Second-order Greeks, patterns, futures analytics, GARCH, VaR/ES, optimisation, Monte Carlo | Python (engine-only) | — | No TS implementation. Reported unavailable, with a reason, when the engine is off, failing, the calculation is withdrawn (`QUANT_BLOCKED_OPS`), the user is not entitled, or the input is too large. |
| Backtest, paper trading, sizing, costs | TypeScript | (not routed) | Accounting definitions |
