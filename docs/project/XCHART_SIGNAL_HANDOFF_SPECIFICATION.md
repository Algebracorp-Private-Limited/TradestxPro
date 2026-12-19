# Send to specification (S.06)

Send to is the integration required by Addendum E. Any supported indicator signal, detected pattern or combined
(consensus) rule can be sent to XStrategy Builder, XBacktest, XOptimizer, MarketScan, XReplay, Paper Trading, Alert
Monitoring and the Research Archive. It adds no strategy, backtesting, pattern or alert engine: every target reuses the
engine that already owns that job. Live order execution is not activated.

Code: `lib/xchart-pro/handoff/source.ts` (sources), `backtest.ts` (backtest and optimiser), `strategy.ts` (builder
translation), `series.ts` (off-chart evaluation), `paper.ts` (paper ticket), `store.ts` (scan and archive);
`app/api/charts/handoff/{scan,archive}/route.ts`; `lib/intelligence/monitoring/{conditions,alerts}.ts` (durable
alerts); `lib/migrations/013-xchart-handoff.ts`; `components/chart/pro/handoff-panel.tsx` (the panel).
Tests: `tests/xchart-pro-handoff.test.ts`, `tests/xchart-pro-handoff-db.test.ts`.

## One source, one evaluator

A source is one of:

| Source | Becomes |
| --- | --- |
| Indicator signal rule (S.01 registry, 50+ rules) | BUY rule = the rule's bullish signal; SELL rule = its bearish signal |
| Auto Patterns detector (S.03, directional types only) | BUY rule for bullish detections and/or SELL rule for bearish ones; optionally confirmed detections only |
| XSignal Consensus rule (S.04) | The rule itself, with its BUY, SELL, long/short entry/exit and NO TRADE rules |

Every source is normalised into a consensus rule and evaluated by the S.04 evaluator (`evaluateConsensus`), so every
target reads the same events. An event is dated at the **close of the bar where it became known** (`confirmedAt`):
for a pattern this is the detection bar, not the earlier bar where the drawing starts; for a signal with confirmation
bars, the last confirming bar. Only completed bars are evaluated. Indecision patterns (no direction) are not offered,
because they would make no BUY or SELL reading. A source is plain data, validated on the server (size limit, known
ids only); no code is executed.

A signal source is the registry rule with its default parameters and every confirmed signal (no cooldown, no
duplicate suppression). When the same rule is on the chart with other settings (indicator parameters, cooldown,
hidden repeats), the picker marks it ◐ and the panel names the differences, so the source is never presented as the
chart's own markers.

## Targets

| Target | What happens | Engine reused |
| --- | --- | --- |
| XStrategy Builder | An exact translation into a builder strategy (compare, rising/falling, AND/OR/at least N), opened for review; otherwise the parts with no exact equivalent are named and nothing is translated approximately | B.21 builder, `checkUserStrategy` |
| XBacktest | Backtest of the source's events on the chart's completed bars with stop, target, time exit, costs and slippage | B.19 `runStrategy`, `testReport` |
| XOptimizer | Ranges stop %, target R and time exit over the source's own entries (the source is not refitted) with walk-forward and CSCV/PBO | B.22 `paramGrid`, `analyseCombos` |
| MarketScan | Which instruments in an index universe (or a list, max 200) had an outcome in the last 1–20 sessions | Stored end-of-day history (`daily_bars`) |
| XReplay | Starts replay 5 bars before a chosen event, later bars hidden | XReplay |
| Paper Trading | A prefilled order for an outcome on the last completed session, confirmed by the user | Existing paper account (`/api/intelligence/paper`) |
| Alert Monitoring | Durable alert evaluated after each end-of-day load, notified also when the chart is closed | Existing `price_alerts` monitor, condition `xchart_source` |
| Research Archive | Definition saved with the server's own evaluation at save time (daily charts) | New table `xchart_research_archive` |

## Backtest assumptions

- **Detection time, not formation time.** The order series is built from `confirmedAt`: the order is evaluated at the
  close of the detection bar and filled at the **next bar's open**. A pattern drawn from an earlier bar is never
  entered at that earlier bar.
- **Costs.** Commission, taxes and fees per side (default 0.03 %) and adverse slippage on market fills (default
  0.02 %), both editable; targets fill at their level without slippage; a gap through a stop fills at the open.
- **No look-ahead.** Events on a prefix of the bars are identical whether or not later bars exist (tested); the
  engine never reads a bar after the decision bar.
- **Direction.** BUY and long entry open a long; SELL and long exit close it (SELL closing a long can be switched off;
  an explicit Long exit rule always closes).
  A SELL reading never opens a short. Short trades are simulated only from a rule's explicit short-entry rule and only
  when the user asks; they are a historical simulation, not an instruction.
- **Unknown and conflicting bars.** Bars with insufficient data produce no order; a bar where BUY and SELL both hold
  is counted as a conflict and produces nothing.
- **Survivorship.** The chart backtest uses one instrument's own history. MarketScan uses the current constituents of
  the chosen index and the history stored for them, so delisted or removed instruments are absent; the scan says so.
- Results are observed figures on this sample (win rate with a 95 % Wilson interval and the trade count); they are not
  probabilities of profit or forecasts.

## Off-chart evaluation (MarketScan and alerts)

MarketScan and durable alerts run on the server on stored daily bars (UTC-midnight session times). They use the same
evaluator with the same warm-up and gap rules. Detectors that need only the bar series (volume events, stop-run
sweeps) run there. Engine candlestick and chart patterns need the Python engine, OI events need an aligned OI series,
and custom patterns are stored in the user's browser, so sources using them are refused off the chart with that
reason; they remain available on the chart.

Off the chart, detections use the default Auto Patterns analytical settings. When the chart's analytical settings
differ (minimum size or duration, volume, OI or higher-timeframe confirmation, detection timeframe), the chart and
the server would evaluate different conditions, so MarketScan, alerts and the daily archive snapshot refuse pattern
sources and name the settings; display-only settings (lookback, maximum shown, direction, labels) never block.

## Alerts

A source alert is a `price_alerts` row with condition `xchart_source` and the source in `params`. After each
end-of-day load the existing monitor evaluates it on the last 800 daily bars and notifies new outcomes after the
alert's creation (idempotent per session, per user). The notification states the outcome and the reference close,
which is not an execution price, and that nothing was ordered. Source alerts need migration 013 (which widens the
condition check); until it is applied the API answers 503 with that reason.

## Paper trading

Only an outcome on the **last completed session** can be sent, because a paper order placed now fills at a later
session's open; older signals are not back-filled. BUY prefills a buy; SELL prefills a sell of the paper position
held and is refused when nothing is held. Short entries, NO TRADE and conflicts make no order. Indices cannot be
traded. The user confirms every order; nothing is sent to a broker.

## Research archive

Each item stores the source definition, instrument, timeframe, a note and a snapshot. On daily charts of NSE
instruments the snapshot is recomputed by the server from stored daily bars (event count and the last events); on
other timeframes the definition only is stored. Nothing is copied from the browser, so the archive cannot hold
figures the server did not compute. Items are private to the user (max 500). Needs migration 013.

## Limits and owner actions

- Migration 013 (alert condition and archive table) is not applied in production; it needs owner approval.
- The builder accepts exact translations only (root NOT, the evaluator's conflict and NO TRADE guards are kept; every
  condition must become available on the same bars, because the builder treats a missing value as unavailable for the
  whole rule while the consensus decides OR/NOT groups from the members already known); signal, pattern, change, consecutive/within, higher-timeframe,
  weighted, cooldown, confirmation and session conditions keep running through XBacktest directly.
- Intraday backtests do not square off automatically; use a time exit.
- No live order execution and no broker connection.
