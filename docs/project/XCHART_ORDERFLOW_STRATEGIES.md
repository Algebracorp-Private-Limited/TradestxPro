# Order-flow strategy library (B.47)

B.47 adds six strategies whose rules read order flow: bar delta, cumulative delta (CVD), absorption, exhaustion,
stacked imbalances and delta divergence. They run on the B.19 strategy engine, on a B.34 footprint built from
individual trades.

They run in **Footprint → Strategies**: load trades, pick a strategy, and the results appear for that sample.

Code:
- `lib/xchart-pro/strategy/flow-indicators.ts`: seven rule operands.
- `lib/xchart-pro/strategy/order-flow.ts`: the library and the runner, version `xflow-strategies-1`.
- `components/chart/pro/footprint-panel.tsx`: the Strategies view.

## 1. Data path, and where real trades come from

```
any trade source ──► TradeEvent ──► footprintFromTrades (B.34) ──► footprint bars ──► runFlowStrategy ──► result
  (file now; broker or                (one record = one executed        (final bars only)    (B.19 engine)
   vendor trade feed later)            trade with an id and a side)
```

Nothing after the `TradeEvent` contract depends on where the trades came from. A trades CSV today, a broker's trade
line, or a data vendor's tick-by-tick trade feed (for example a TrueData line a user subscribes to) all reach the
strategies the same way, once an adapter turns that source's records into `TradeEvent`s.

This package builds no vendor adapter. Connecting a specific paid feed needs the owner's authorization and the
user's own credentials and licence. The rest of the pipeline is built and tested, so trades from any source the
user is entitled to can run as soon as they arrive.

**The data, not the vendor name, decides the basis:**

| Input | Footprint basis | Strategies |
|---|---|---|
| Individual executed trades, each with an id | `classified-trades` | Run. The result reports the side quality: exchange flag, file-supplied, quote rule, tick rule or unknown. |
| Quote snapshots (a broker WebSocket, B.33 recordings) | `snapshot-approximation` | Refused by default. A snapshot feed does not see every trade, and cumulative-volume changes are not individual trades. With the explicit **Run on the approximation** opt-in, the whole result is marked approximate. |
| Chart candles (OHLCV) | none | Unavailable: the strategies need `classified-trades`. They are not in the chart's strategy list or the no-code builder. |

## 2. Operands

Each operand wraps an existing XFlow calculation; none re-implements it.

| Id | Outputs | Source |
|---|---|---|
| `of_delta` | delta, deltaPct, unknownShare | B.34 footprint bar |
| `of_delta_z` | value, selling (= −value) | Bar delta against the mean and SD of the **previous** n bars (the current bar is not in its own baseline) |
| `of_cvd` | cvd, signal | B.35 `deltaSeries` (session reset). The EMA signal restarts each session. |
| `of_absorption` | bull, bear (1 = present) | B.36 `flowEvents` absorption (extreme and effort rules) |
| `of_exhaustion` | bull, bear | B.36 exhaustion |
| `of_stacked` | buy, sell (count of stacks) | B.34 stacked imbalances |
| `of_divergence` | barBull, barBear, cvdBull, cvdBear | B.35 bar divergence and CVD divergence at new closing extremes |

**Causality.**
- The footprint is cut to the bars the engine can see before anything is computed.
- The status fields that later bars fill in (`revisitedAt`, `testedAt`) are never read.
- Without an attached footprint whose bar times match the strategy bars, every output is NaN, so no rule fires.

## 3. Strategies

All six trade both sides, are intraday only, and square off at 15:15 IST. Mirrors are not counted separately.

| Id | Entry | Exit |
|---|---|---|
| `of-delta-breakout` | Close beyond the prior n-bar high (low), **and** delta z-score ≥ z in the breakout's direction | ATR stop; R-multiple target |
| `of-cvd-trend` | Session CVD crosses its EMA, with the close on the same side of the price EMA | CVD crosses back; ATR stop |
| `of-absorption-reversal` | Bullish (bearish) absorption in the bar | Stop beyond the signal bar's extreme; R-multiple target; time exit |
| `of-exhaustion-fade` | Exhaustion at the low (high), and the bar closed above (below) its open | ATR stop; time exit |
| `of-stacked-continuation` | Stacked buy (sell) imbalance, delta of the same sign, close on the trend side of the EMA | Opposing stack, or the close crosses the EMA; ATR stop |
| `of-cvd-divergence` | New session closing low (high) with CVD above (below) its level at the previous closing extreme | Stop beyond the signal bar; R-multiple target; time exit |

Execution is the B.19 engine's:
- Rules are evaluated at a bar's close.
- Orders fill at the next bar's open, with the stated slippage.
- Costs are charged on both sides.
- When a stop and a target fall in the same bar, the stop is assumed first.
- Only **final** footprint bars are used, so a bar that is still forming never produces a signal. A minute with no
  trades has no bar.

## 4. Results

Results show:
- closed trades, win rate with a Wilson interval, net return, maximum drawdown and profit factor;
- the bars used (and any still forming);
- the unknown-side share of volume;
- the share of volume by side method;
- the trade list and the assumptions.

Results describe the loaded sample under the stated costs. They are not probabilities or forecasts, and they do
not identify who traded. The panel shows no backtest result for data that was not loaded.

## 5. Validation

`tests/xchart-pro-orderflow-strategies.test.ts` (6 tests) runs on synthetic trade fixtures. These are not market
measurements. The tests check:
- **Registry.** Six unique ids and unique rule signatures. Kept out of `STRATEGIES`, so the OHLCV library is still
  62 entries. Each strategy resolves, needs `classified-trades`, uses every parameter and reads an order-flow
  operand.
- **Operands.** Registered once. NaN without a footprint and with a misaligned one. Prefix outputs equal full
  outputs (causal), and each operand produces values.
- **Trading.** Every strategy trades on five synthetic sessions, with entries inside the entry bar's range.
- **No look-ahead.** The trades from a prefix of the trade stream are unchanged when the remaining trades
  arrive, or when different later trades arrive.
- **Gating.** Unavailable on candles. Snapshot approximations are refused without the opt-in and labelled with it.
- **Metadata.** Bars still forming are excluded and counted. Side-method shares sum to 1. Invalid parameters
  return unavailable.

Performance (synthetic benchmark in the development container, not a production measurement):
- Building the footprint from 37,500 trades (five sessions, 1,875 one-minute bars) took about 50 ms.
- Each strategy then ran in 5–46 ms. Absorption is the slowest, because B.36 event detection runs per bar.

## 6. Counting

- **Strategies:** +6 (67 → 73). These six are order-flow strategies that need identified trades; they are kept
  separate from the OHLCV library.
- **Indicators:** no change. The seven operands are rule inputs over existing B.34–B.36 calculations, not new
  chart indicators.

## 7. Limits

- No live trade feed is connected. The competitive-audit row "All Orderflow Indicators" stays blocked on live data.
- Tick-rule sides are an inference. Results carry the side-method shares so the user can judge them.
- Six strategies, not an exhaustive library. Order-flow and liquidity backtesting across many sessions is B.48.
