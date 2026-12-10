# XChart PRO — Strategy Registry and Execution Engine (B.19)

## 1. What B.19 delivers and how it is counted

| Component | Location |
|---|---|
| Declarative strategy specification and validator | `lib/xchart-pro/strategy/spec.ts` |
| Indicator resolver for rules (24 indicators on `lib/ta`) | `lib/xchart-pro/strategy/indicators.ts` |
| Execution engine and statistics | `lib/xchart-pro/strategy/engine.ts` |
| Registry | `lib/xchart-pro/strategy/registry.ts` |
| Chart integration | `components/chart/pro/use-chart-strategy.ts`, strategy strip in `chart-terminal.tsx` |

The registry holds four strategies. All four are the technical examples already listed in `lib/algo-examples.ts`, ported to executable specifications:

1. EMA crossover trend follower.
2. RSI pullback in an uptrend.
3. Opening range breakout.
4. Supertrend with trailing stop.

They are the same strategies, so the distinct technical strategy count stays at **5** (these 4 plus the equity setup engine).

The library of new strategies is B.20. The options short-straddle example is not a chart strategy and is not ported.

## 2. Specification (no code)

A strategy is a typed JSON object with these parts:

* Four optional conditions: `entryLong`, `entryShort`, `exitLong` and `exitShort`. Each uses the B.03 rule contract (`contracts/rules.ts`) operators: comparisons, crosses, `and`, `or` and `not`.
* Numeric parameters, which conditions reference as `{ "param": "fast" }`.
* Exit settings:
  * a stop: percent, ATR multiple, or an indicator level read on the signal bar;
  * a target: percent or R multiple;
  * a trailing stop: an indicator level that only tightens;
  * a time exit, in bars;
  * an IST square-off time for intraday strategies.

`resolveStrategy` checks and resolves a specification:

* It rejects unknown top-level fields, so a `code` field is refused.
* It substitutes parameter values within their declared bounds.
* It validates every condition with the B.03 validator. Limits: 64 nodes, depth 8, and offsets of 0–500 past bars only.
* It checks indicator ids, outputs and parameter bounds against the resolver.
* It collects the data capabilities the strategy needs.

Execution uses the fixed rule interpreter `evaluate`. Nothing user-supplied or AI-generated is executed as JavaScript, Python or a script. Specifications are the format the B.21 builder will produce.

## 3. Execution rules

* **Signals.** Rules are evaluated at the close of bar *i*, using bars up to and including *i*. Orders fill at the open of bar *i* + 1.
* **Missing data.** A rule reading a warm-up or missing value is treated as *unavailable* for that bar, never as true or false. Such bars are reported as warm-up.
  * This is conservative: a NaN anywhere in an `or` makes the whole condition unavailable for that bar.
  * A strategy that needs data the chart lacks returns `unavailable` with the missing capability, for example volume.
  * An intraday strategy on daily bars also returns `unavailable`.
* **Stops and targets.** These are checked inside each later bar.
  * A gap through a level fills at the open.
  * When one bar reaches both the stop and the target, the stop is assumed first, because the order of prices within a bar is unknown.
  * An entry whose stop is already breached at the fill is skipped and counted.
* **Trailing stops.** They move at a close, only in the tightening direction, and only while the level is on the correct side of the close. They apply from the next bar.
* **Time exits.** These fill at the close of the bar that reaches the limit.
* **Intraday.** Intraday strategies:
  * square off at the close of the first bar at or after the square-off time;
  * close at the end of the session;
  * take no new entries at or after square-off;
  * never carry a signal into the next session.
* **Position model.** One position at a time, with full allocation, no leverage and no pyramiding.
  * An opposite entry signal reverses the position at the next open.
  * Simultaneous long and short entries while flat are counted as conflicts and not traded.
* **Costs.** Costs default to 0.03% per side. Slippage defaults to 0.02% per side and applies to market-type fills; targets fill at their level.
* **Open positions.** A position still open at the end of the data is shown with its mark-to-market return and is not counted in the statistics.
* **Pending signal.** A signal on the last completed bar is reported as the latest signal, with the note that it would fill at the next open.
* **Forming bar.** The chart excludes a forming bar before running, using the same rule as the pattern route.

## 4. Statistics

All statistics are computed on closed trades, net of costs:

* trades and wins;
* win rate, with a Wilson 95% interval and the sample size;
* average and median net return, best and worst trade;
* profit factor;
* compounded total return;
* maximum drawdown of the closed-trade equity curve;
* average bars held and exposure;
* average R, when the strategy has a stop;
* exits by reason;
* buy and hold over the same evaluated window.

These are observed results on the loaded sample, not probabilities or forecasts. B.22 (Strategy Tester) adds out-of-sample splits, walk-forward analysis and optimisation on this engine.

## 5. Tests (`tests/xchart-pro-strategy-engine.test.ts`, 12)

* **Registry.** Integrity, and each strategy's origin traces to an existing algo example.
* **Validation.** Refusals for a code field, unknown parameter or indicator references, bad outputs, out-of-bound parameters, offsets, a missing entry rule, an R target without a stop, a bad square-off time, bad parameter bounds and over-deep rules.
* **Fills and exits.** Hand-computed checks of fills, the percent stop and target, costs and R; intrabar, gap and both-hit stops; the breached-stop skip; signal, time and reverse exits; and trailing stops.
* **Intraday.** The opening range is causal; square-off and session end apply; nothing carries into the next session.
* **Data.** A missing-data case returns `unavailable`.
* **No look-ahead.** For all four strategies at three cut points, the closed trades on a prefix are identical when later bars are appended or replaced.
* **Indicators.** All 24 resolver indicators are causal (prefix values equal full-series values).
* **Statistics.** Compounding, drawdown, profit factor and the Wilson interval are checked by hand.
* **Performance.** Each strategy runs 5000 bars in roughly 15–35 ms here (budget under 1 s).

## 6. Limitations

* The registry is the four ported examples. The strategy library is B.20, and the builder, tester and optimiser are B.21–B.22.
* Fills follow the OHLC rules above. There is no order-book, queue or liquidity model, and fills are bar-level only.
* Results reflect the bars loaded on the chart, which may be a short sample.
* Multi-timeframe conditions, OI and other non-OHLCV fields are not yet resolvable in strategy rules. The rule contract defines them, and they report `unavailable`.
