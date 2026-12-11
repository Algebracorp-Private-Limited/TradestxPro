# XReplay bar replay and strategy comparison — methodology (B.27)

| Part | File |
|---|---|
| Replay helpers (cursor, visible bars, OI cut-off, hidden drawings, label) | `lib/xchart-pro/replay.ts` |
| Replay strip and visible-series hook | `components/chart/pro/replay-panel.tsx` |
| Terminal wiring (action `replay`: top menu Replay, Bottom panel → Replay) | `components/chart/chart-terminal.tsx`, `lib/xchart-pro/workspace.ts` |
| Pattern detections as of a bar (`asOf`) | `app/api/charts/patterns/route.ts`, `lib/xchart-pro/pattern-markers.ts` (`barsAsOf`) |
| Strategy comparison | `lib/xchart-pro/strategy/compare.ts`, Compare tab in `components/chart/pro/strategy-tester.tsx` (action `strategy-compare`: Strategies → Compare strategies) |
| Tests | `tests/xchart-pro-xreplay.test.ts` |

Replay and comparison are **research tools**. They place no order, connect to no broker and change no regulatory
feature flag. Comparison results are historical simulations on the loaded bars, not forecasts or probabilities.

## 1. Reused code (no second engine)

| Need | Reused from |
|---|---|
| Strategy execution, fills, costs | B.19 `runStrategy` / `resolveStrategy` (one shared indicator `seriesSource` across strategies) |
| Per-strategy report (trades, win rate with 95% Wilson interval, profit factor, drawdown, exposure) | B.22 `testReport` |
| Every study, script, automatic tool, XVolume, XInterest, XRisk | unchanged: each receives the replay's visible bars |

## 2. Replay: how future bars are kept out

The terminal keeps the loaded series and derives the **visible series** `bars.slice(0, cursor + 1)`. The visible
series replaces the loaded one for every consumer: the chart, indicators, XScript scripts, strategies and the tester,
automatic tools, XVolume, XInterest, XRisk and the comparison. No consumer is given the loaded array, so none can read
a bar after the cursor.

Data that does not come from the bar array is cut explicitly:

| Source | Cut |
|---|---|
| End-of-day OI sessions and option chains (XInterest) | kept only when dated before the IST date of the next loaded bar (`oiCutoff`). A weekly or monthly bar therefore includes every session until the next bar starts and none after. At the last bar there is no cut. |
| Server pattern detections | requested with `asOf` = the cursor bar's time; the route evaluates bars with `t ≤ asOf` only (`barsAsOf`; an invalid value is rejected). While playing, detections refresh from the bar where play started, and on each pause or step, so the server is not called every bar. |
| Drawings made before replay started | hidden while any anchor is after the cursor bar (`hiddenDrawingIds`), and kept intact in the saved layout. Drawings made during replay are the user's own and stay visible. |
| Drawing alerts | do not fire in replay. |
| Live updates | keep loading into the full series but stay hidden until the cursor reaches them. |

Limitation: the OI **strike profile** exists only for the latest session (there is no historical snapshot), so it is
not shown for earlier cursor positions.

A test replays more than 15 daily strategies to two cursor positions and checks that every trade closed before the
cursor is identical to the same trade in the full-series run. It also checks the OI cut-off on weekly bars, the
hidden-drawing rule and `barsAsOf`.

## 3. Replay controls

- Start: 100 bars before the end, keeping at least 50 bars of history when the series is long enough. Replay starts
  paused.
- Back 10, back 1, play/pause, forward 1, forward 10. Speeds 1, 2, 5 and 10 bars per second. Play stops at the
  last bar.
- Jump to date: the last bar at or before the end of that IST day.
- Status shows the bar number and the bar's date (time in IST on intraday charts).
- Exit replay returns to the full series. Changing symbol or timeframe ends replay.

## 4. Strategy comparison

2 to 4 strategies run on the **same loaded bars** (the replay's visible bars while replaying), with the same costs
(0.03% per side) and slippage (0.02% per side) as the tester.

- The current strategy uses its current parameters; the others use their default parameters.
- **Common window:** starts at the latest first evaluated bar among the strategies (the longest warm-up) and ends at
  the last bar. Every row is `testReport` restricted to trades entered in that window, so each row matches what the
  tester reports for that strategy on that window.
- A strategy that cannot run on the chart (for example an intraday-only strategy on daily bars) is listed as
  unavailable with the reason. Nothing is estimated for it.
- **Buy and hold:** open of the first window bar to the last close, with no costs.
- **In-market overlap:** for each pair, the bars on which both strategies hold a position divided by the bars on which
  either does. It describes similar exposure, not correlation of returns.
- **Warnings:** always, that picking the best of several strategies from the same in-sample figures overstates its
  result (selection bias), with a pointer to the tester's walk-forward. When any strategy has fewer than 30 trades in
  the window, that differences are highly uncertain.
- No ranking, score or "best" label is produced.

## 5. Performance

Four strategies on 3,000 bars compare in under 3 seconds in the test (one shared indicator cache). Replay steps
re-slice the series; studies recompute on the visible bars.

## 6. Limitations

- Replay shows completed bars only; it does not replay ticks or the inside of a bar.
- The OI strike profile is latest-session only (section 2).
- The comparison uses default parameters for every strategy except the current one. Optimising several strategies on
  the same window would add selection bias.
- There are no portfolio-level combined results; portfolio backtesting is a later package.
