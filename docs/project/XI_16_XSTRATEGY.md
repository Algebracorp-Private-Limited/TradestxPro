# XI.16: XStrategy workspace

The workspace is an owner-only page at `/agent/xintelligence/strategy`. The matching API is `GET /api/agent/xintelligence/strategy?series=&tf=&strategies=`.

## Audit

| Area | Found | Decision |
|---|---|---|
| Engine | B.19 `runStrategy`, a causal engine: signal at close, fill at the next open, stop-first, costs and slippage. | Reused. XStrategy adds **no second backtesting engine**; a test checks it produces the same trades. |
| Library | B.20/B.21: 85 registry strategies in 17 categories, plus the no-code builder. | Reused. Each strategy is selectable by id. |
| Tester | B.22: report, parameter grid, anchored walk-forward, CSCV/PBO, comparison. | Reused for walk-forward and PBO. |
| Options strategies | `lib/intelligence/strategy`: registry, evaluation and optimiser on the current chain. | Linked as live evaluation. Historical chains are not stored, so options strategies cannot be backtested. |
| XScript | A sandboxed interpreter (no JavaScript, network, page or loops). | It stays in XScript Lab in the browser. The server never runs user code, so it has no access to broker credentials or order APIs. |
| Paper trading | `/ai-intelligence/paper`. | Linked from each result. |

## What a run reports

The owner picks an instrument (`NSE:…`, `NSEIDX:…`, `DELTA:…`), a timeframe (5m to 1W) and up to four strategies. Bars are the completed bars from the shared XI sources, with provenance. Intraday frames need a connected broker, except for Delta crypto.

For each strategy, a run reports:
- **Version id:** `id@hash` of the spec, parameters, costs, slippage and layer version. It changes whenever any of them changes.
- **Full sample, in-sample and out-of-sample:** a chronological hold-out of the last 30% of evaluable bars. For each: trades, net return after costs, max drawdown, profit factor, expectancy (average net per trade), win rate and exposure.
- **Walk-forward:** anchored, 5 folds, on a small grid (the default and one step either side for up to two parameters). It includes PBO, the probability of backtest overfitting: a frequency over CSCV splits, not a probability.
- **Benchmark:** buy and hold, plus NIFTY 50 over the same dates for daily NSE runs.
- **Regime suitability:** trades are grouped by the market regime at entry. The regime is classified only on bars before the entry, and a test checks that later bars cannot change it. Each group is rated favourable, unfavourable, neutral or too few trades.
- **Repaint check:** trades closed before an 80% cut must be identical when the later bars are removed. A test checks that a tampered trade is caught.

## Coverage of the programme's strategy bases

There are 21 bases, shown on the page:
- **15 are backtestable** with registry strategies: Bollinger, MACD, Supertrend, MAs, Keltner, Donchian, channel breakout, ORB, VWAP, momentum, mean reversion, support/resistance, price action, volume and volatility. ORB and VWAP need intraday bars.
- **4 are live evaluation only:** chart patterns (per-pattern XChart backtester), Greeks, spreads and hedging (current chain).
- **2 need data:** OI and futures positioning (no per-bar OI or futures series yet).

## Limitations

- Local history in this development database is short (283 daily sessions). Production keeps up to 2,500.
- One instrument per run, so survivorship bias is not addressed (as in B.22).
- Performance is private and is not published (compliance review required).
