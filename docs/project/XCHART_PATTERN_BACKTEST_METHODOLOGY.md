# XChart PRO — Pattern Backtester methodology (B.61)

Module: `lib/xchart-pro/patterns/pattern-backtest.ts` (version `xpattern-backtest-1`).
UI: XPattern Builder dialog → **Backtest** tab (`components/chart/pro/pattern-backtest-view.tsx`), opened from the bottom panel
"Pattern Backtester" or from the Build tab. Tests: `tests/xchart-pro-pattern-backtest.test.ts`.

This is an original event-study design. It does not reproduce any competitor's backtester, statistics or wording.

## What it answers

"On this chart's completed bars, what happened after this pattern matched, net of costs, compared with what happened
after any bar?" It is a **historical simulation**, not a forecast. Shares shown are past frequencies in this sample,
never probabilities, and the page says so.

## Events

| Step | Rule |
|---|---|
| Match | B.60 `runPattern` on completed bars only (the forming bar is excluded with `completedCount`). A match at bar *i* is known at *i*'s close. |
| Entry | Bar *i + 1*'s **open**. Nothing at or after *i + 1* is used to decide the entry. |
| De-clustering | A match is taken only when it is at least `maxBars` bars after the previous taken match, so holding windows never overlap. Skipped matches are counted and reported. |
| Pending | A match whose `maxBars` window is not complete yet is excluded and counted as pending. |
| Side | `auto`: long for bullish and neutral patterns, short for bearish; or chosen. |

## Per event

- **Forward return** at each horizon *h* (default 1, 5, 10, 20 bars, all ≤ `maxBars`): `side × (close[i+h] / entry − 1)` in percent,
  minus the round-trip cost (`costBps`, default 10 bps).
- **MFE / MAE**: best and worst signed excursion of the high and low from the entry over `maxBars` bars (gross).
- **Target / stop / time exit**: target `entry + side × targetAtr × ATR(14)`, stop `entry − side × stopAtr × ATR(14)`, using
  the Wilder ATR at the signal bar. The first level touched wins. When one bar touches both, the **stop is assumed first**
  (the bar's path is unknown, so the conservative reading). A gap through a level fills at that bar's open. If neither is
  touched, the exit is the close of bar *i + maxBars*. Before ATR exists (first 14 bars) the event is "no levels".
- **Regime** at the signal bar: trend = close vs SMA(50); volatility = ATR% vs its median over the previous 250 bars (at
  least 50 needed). Both use bar *i* and earlier only.

## Comparisons

- **All-bars baseline**: the same forward return from every bar's next open with a complete window (same side, same cost).
  *Excess* = pattern mean − baseline mean. A pattern that only rides the chart's overall drift shows ≈ 0 excess.
- **In-sample / out-of-sample**: bars split at `isShare` (default 60%); each side's events against that side's baseline.
- **Walk-forward folds**: `folds` (default 4) consecutive blocks of bars; per fold the events' mean net return and excess
  over the fold's own baseline, and the count of folds with positive excess.
- **Regime slices**: up/down trend × high/low volatility.
- **Win share**: share of events with a positive net return, with a 95% Wilson interval (`analytics/forecast.ts`).
- Rows with fewer events than `minEvents` (default 10) are flagged "few".

## Warnings shown with every result

- Too few independent events (below `minEvents`).
- Overlapping matches that were not counted again.
- A pattern designed after looking at this chart is fitted to it; out-of-sample and walk-forward rows are the fairer read.

## Validation of inputs

`side` ∈ auto/long/short; 1–6 integer horizons within 1…250; `maxBars` integer ≥ the longest horizon and ≤ 250;
`targetAtr`, `stopAtr` within (0, 20]; `costBps` within 0…500; `folds` 2…10; `isShare` 0.3…0.9; `minEvents` integer ≥ 3.
Invalid options throw; the UI only offers values in range.

## Tests (summary)

1. Known answer: entry at the next open, net forward returns, MFE/MAE, ATR target hit, and the short side.
2. Stop-first rule on a bar touching both levels; gap below the stop fills at the open.
3. No look-ahead: on prefixes of the data, every completed event is identical to the full-data run; tail matches are pending;
   de-clustering spacing; no-match is unavailable; option validation.
4. A planted post-pattern drift is recovered with positive excess in-sample, out-of-sample and in every fold; the same pattern
   on a driftless random walk shows no excess.
5. The bottom-panel "Pattern Backtester" entry is active and wired to the `pattern-backtester` action.

## Limits

- Single chart, single symbol and timeframe; no portfolio, position sizing, slippage model beyond the flat cost, or
  market-wide scan.
- Daily OI conditions use the chart's OI series when present; otherwise those patterns are unavailable (no fabricated OI).
- Results depend on the history loaded on the chart; they are not production performance and not investment advice.
