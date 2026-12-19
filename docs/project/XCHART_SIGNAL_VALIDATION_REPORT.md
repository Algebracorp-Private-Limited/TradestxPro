# XChart signal validation report

Validation evidence for indicator signals, auto-pattern signals and consensus signals (addendum "XPattern AutoDraw, XIndicator Signals and XSignal Consensus"). Each corrective package adds its section. Figures marked **synthetic** come from generated price series, not from market data or production measurements; nothing here is a measure of trading performance.

## S.01 — Indicator signal registry and evaluator

**Scope.** `lib/xchart-pro/signals/registry.ts` (110 rules on 88 of the 195 chart indicators; 106 distinct methods once equivalent rules and filtered variants are excluded) and `lib/xchart-pro/signals/evaluate.ts`. The full rule list is in `XCHART_INDICATOR_SIGNAL_INVENTORY.md`.

### Checks (tests/xchart-pro-signal-registry.test.ts, 17 tests, all pass)

| Check | What it proves | Result |
|---|---|---|
| Coverage | Each of the 195 chart indicators has at least one rule, or is classified as non-directional with a stated reason. No non-directional indicator has a buy/sell rule (ATR, NATR, historical volatility, standard deviation and BB width are checked by name). | Pass |
| Rule integrity | Rule ids are unique. Every indicator and every output a rule reads exists in the chart catalogue. Each rule has a name, bullish and bearish conditions, a confirmation condition and a methodology. Rules declared equivalent point to a real rule. | Pass |
| Addendum coverage | All 34 indicators listed in addendum item B.04 have rules. The 8 MACD modes of item B.03 exist in order. MACD defaults are 12 / 26 / 9. | Pass |
| MACD reference | The signal-line crossovers equal crossovers computed independently from `lib/ta/indicators.ts` `macd()`. The histogram sign reversal gives exactly the same signals (so it is recorded as an equivalent, not as a second method). Other settings change the signals. The trend, volume and higher-timeframe variants only remove signals, and each kept signal names the filter it passed. | Pass |
| No future-bar leakage | For **every** rule, the signals from the first 150, 333 and 520 bars equal the full run's signals before those bars (so later bars never add, move or remove a past signal). Every signal falls after the rule's warm-up and reads only finite inputs. Each signal's reference price is its bar's close, and its availability time is that bar's close. | Pass (110 rules × 3 cuts) |
| No leakage at any setting | For every rule and every numeric setting of its indicator, at its minimum and at its maximum (lengths capped at 120), the signals on a 300-bar prefix equal the full run's. The VWAP display offset is ignored by signals: a negative offset would draw VWAP from later bars. A mutation that removes this guard is caught. | Pass |
| Confirmed by default | With a forming bar present, only completed bars give signals. Developing signals appear only on request and are marked `developing`. When the last completed bar is older than 5 bar periods, the run is flagged stale and developing signals are withheld. | Pass |
| Missing data | Volume rules (OBV, CMF, VWMA, MFI and the volume-confirmed MACD) report *unavailable* on a series without volume rather than returning signals. Bars next to a gap in the closes give no signal. | Pass |
| Direction semantics | On a noisy flat base followed by an exact linear rise and fall, 40+ trend-following rules (moving averages, trailing stops, Ichimoku, DMI, Vortex, Aroon, MACD, TSI, Fisher, Instantaneous Trendline and the signed momentum oscillators) never end the rise bearish, and all end the fall bearish. A few rules are excluded and documented in the test: lines that reproduce an exact linear trend (linear regression, TEMA), PPO (which fades on a linear rise because it divides by a growing average), and filtered variants. This test found that the Instantaneous Trendline rule was inverted, and it is now fixed; restoring the inverted rule fails the test. | Pass |
| TDI direction | On flat closes followed by a decline, TDI gives no bullish signal. Its rule reads the signed direction output, gated by TDI ≥ 0, and not the strength line. Restoring the old rule fails the test. | Pass |
| Missing candles | For every rule, with open, high, low or close missing at scattered bars, no signal falls on a missing candle or on the bar after it, and every reference price is finite. An indicator may carry its last value across a gap; a signal may not. A mutation that removes the check is caught. Volume rules also skip candles with missing volume, since a VWAP or OBV can stay finite across one. A price indicator whose source is set to Volume counts as a volume rule. | Pass |
| Display-only settings | VWAP's offset, "hide on 1D" and band switches, Ichimoku's lagging span and RSI's zone switches are reset for signal calculation, so changing what the chart shows never changes signals. Any new on/off setting on an indicator that has a signal rule must be classified, or the test fails. | Pass |
| Duplicates and cooldown | With duplicate suppression on (the default), consecutive signals alternate in direction. A cooldown of N bars keeps every pair of signals more than N bars apart. A developing signal is checked against confirmed history the same way, so a bar gives the same answer whether it is forming or complete. | Pass |
| Divergence | A constructed lower low on weaker momentum gives a bullish MACD divergence on the bar that confirms the second swing (3 bars after it), not on the swing bar itself. | Pass |
| Generated documents | The inventory and the addendum status documents equal their generated output. Every addendum item claimed as implemented or in progress names its evidence, and every blocked item states its reason. | Pass |

### Performance (synthetic)

Each rule is evaluated over a generated daily series; the figure is the median of 5 runs, measured on the development container.

| Bars | All 110 rules | Median rule | Slowest rules |
|---|---|---|---|
| 1,000 | 98 ms | 0.8 ms | FRAMA, VFI, Ultimate oscillator, Z-score (2.4–2.7 ms) |
| 5,000 | 356 ms | 2.6 ms | Connors RSI, Ultimate oscillator, Z-score, VFI (11–13 ms) |

### Limitations

- Signal outcomes (forward returns, hit rates) are not measured in S.01. Historical outcome statistics will only be shown where a validated backtest exists (S.06). No signal is described as a probability.
- The higher-timeframe filter groups a fixed number of chart bars (5 by default), starting from the first loaded bar. Its alignment is not the exchange calendar's week or month.
- Divergence uses 3-bar swings within 60 bars and compares the indicator at the two swing bars. It has been checked on constructed cases, not on market data.
- SafeZone has no rule, because its stops are set from the current bar's own range.

## S.02 — Signals menu, markers, information panel and persistence

The Signals menu runs the S.01 evaluator in the browser on the chart's completed bars. It adds no indicator or signal
engine: the signal reads the same parameters as the indicator drawn on the chart (or a saved copy when the indicator is
removed).

| Check | Test | Result |
| --- | --- | --- |
| Five display modes; what each draws and whether it alerts | `display modes` | Pass |
| Signals only hides the pane; the signal is identical to the visible indicator's | `a hidden oscillator keeps signalling` | Pass |
| Saved settings sanitised (unknown rules, ids, shapes, colours, text, limits); layouts saved before S.02 load | `saved configs are sanitised` | Pass |
| Label vocabularies; SELL and exits never imply opening a short; no label is an order | `label vocabulary` | Pass |
| Marker text: name, reference price, time, developing flag, info icon | `marker label` | Pass |
| Direction toggles, latest only, spacing (display only) | `which signals are drawn` | Pass |
| Alerts only for a new confirmed signal on the latest completed bar, recently closed, once, never developing, never during replay | `alerts` | Pass |
| Live bars count as confirmed only in a snapshot fetched after the bar closed (no wall-clock promotion of a forming bar) | `live confirmation follows the bar snapshot` | Pass |
| Alert baseline: signals present when a chart opens or alerts are switched on never alert; alerts only for the loaded symbol and timeframe | `alert baseline`, `alerts are gated` | Pass |
| Apply to other instruments re-links or adds the indicator; defaults for new charts; restore defaults | `apply to other instruments`, `parameters are snapshotted` | Pass |
| Info panel: reference price is not an execution price; no win rate or probability | `info panel wording` | Pass |

Screenshots (synthetic fixture, light and dark, desktop and mobile) are attached to the pull request.

Limitations:
- Alerts fire in the open chart tab only. Delivery while the chart is closed uses the durable alert monitor (S.06).
- Signal settings are saved with the instrument's layout in this browser. Server-saved charts do not carry them yet.
- No historical performance is shown for any signal: none has been validated. S.06 sends signals to the existing tester.

## S.03 — XPattern AutoDraw

The Auto Patterns menu reuses the existing detectors (engine candlestick and chart patterns, XVolume, XInterest,
stop-run sweeps, XPattern Builder). The specification is in `XCHART_AUTO_PATTERN_SPECIFICATION.md`.

| Check | Test | Result |
| --- | --- | --- |
| Catalogue equals the Python engine's detectors (72 candlestick, 42 chart, harmonic windows) | `the catalogue matches the Python engine` | Pass |
| Every type has full information; ids unique; no aliases; no probability wording | `every pattern type has an id` | Pass |
| 14 categories; order-flow unavailable with a reason, no invented detectors | `all 14 categories are present` | Pass |
| Selection, favourites, recent, templates; sanitising is safe and idempotent | `selection` | Pass |
| Settings clamped; defaults equal the route's earlier values | `settings` | Pass |
| Data-dependent confirmations disabled without data | `data-dependent confirmations` | Pass |
| Adapters keep detection time and levels | `engine adapter`, `liquidity and custom adapters` | Pass |
| Unclassified XABCD structures not shown as harmonics; fit is not a probability | `harmonic check` | Pass |
| Filters, each with a reason | `applySettings` | Pass |
| Volume, OI and higher-timeframe confirmation are causal | `confirmations are causal` | Pass |
| Confirmed detections kept with original timestamps | `history keeps confirmed detections` | Pass |
| Overlay shapes, zoom visibility, compact labels | `overlay shapes` | Pass |
| Route clamps settings and caches by them | `the patterns route clamps` | Pass |
| Separate menu; overlays never create drawings by themselves | `Auto Patterns is its own toolbar menu` | Pass |

The screenshots use a synthetic fixture with mocked engine detections, in light and dark, on desktop and mobile. They
are attached to the pull request.

Limitations:
- In production, engine detection waits for the Python engine to be hosted.
- No built-in pattern shows historical statistics: none has a validated backtest.

## S.04 — XSignal Consensus

Consensus rules combine conditions read from existing engines (B.19 indicator resolver, S.01 signal evaluator, S.03
Auto Patterns detections). The specification is in `XCHART_SIGNAL_CONSENSUS_SPECIFICATION.md`.

| Check | Test | Result |
| --- | --- | --- |
| Templates, blank rule and every library preset validate; the 17 addendum families are listed; families without data say why | `templates, the blank rule and every library preset` | Pass |
| No code: unknown keys rejected at every depth, unknown indicators and rules rejected, size and nesting limits, no `eval` or `Function` | `validation rejects code` | Pass |
| Missing data is unknown, never true or false; NOT of unknown stays unknown; insufficient-data state | `missing data is unknown` | Pass |
| AND, OR, NOT, mandatory, at least N, weighted score, nesting, unknown handling | `group logic` | Pass |
| Correlated conditions identified; "count each family once"; wording is a count, never a probability | `correlated conditions` | Pass |
| Causal: states and outcomes on a prefix never change when later bars arrive (templates, higher timeframe, consecutive, within, signals, cooldown) | `causal` | Pass |
| Forming bar never evaluated; confirmation time is the bar close; reference price is the close | `the forming bar is never evaluated` | Pass |
| Conflict, NO TRADE (exits still shown), confirmation bars, cooldown, session filter, WAIT; SELL and short wording | `C.03 outcomes` | Pass |
| Pattern conditions at the bar the detection became known; confirmation, invalidation, coverage and engine availability | `pattern conditions` | Pass |
| Totals, failed mandatory, missing data, supporting and conflicting evidence | `C.04 information` | Pass |
| Builder edits, revisions (enable/disable is not a revision), duplicate, defaults, persistence | `builder edits` | Pass |

Three templates on 3,000 synthetic 5-minute bars evaluate in about 10–40 ms each in Node.

Limitations:
- Futures basis, gamma exposure, implied volatility and Greeks have no per-bar history on the chart, and order flow
  needs a licensed trade feed: those families are listed as unavailable.
- Multi-timeframe conditions use complete groups of N chart bars counted from the first loaded bar, as the S.01
  signal filter does; they are not calendar-aligned sessions.
- Pattern conditions from the candlestick and chart engine wait for the Python engine to be hosted in production.
- Outcomes have no historical performance statistics; sending rules to the backtester is S.06.

## S.05 — Auto Draw

The Auto Draw menu draws the 17 Addendum D entries from existing engines and chart modules. The specification is in
`XCHART_AUTO_DRAW_SPECIFICATION.md`.

| Check | Test | Result |
| --- | --- | --- |
| Exactly the 17 listed entries, each with engine, data, methodology and limits, one mechanism each | `catalogue` | Pass |
| Derivative and liquidity entries state what they are not; no probability or performance wording | `honest wording` | Pass |
| Every drawing entry's output is accepted by the shared drawing engine; no anchor after the evaluation bar | `every drawing entry produces specs` | Pass |
| No future-bar leakage or repaint: output at bars 180, 260 and 340 identical with and without later bars | `no future-bar leakage` | Pass |
| Reuse: trendlines, S/R, supply/demand, Fibonacci retracement/extension/confluence and pitchfork equal the existing tools; volume profile levels equal the B.23 profile | `reuse, not duplication` | Pass |
| Parallel channel bounds every bar since its first anchor | `parallel channel` | Pass |
| Regression channel minimum history; breakout levels and their first crossing close | `regression channel`, `breakout levels` | Pass |
| Volume entries refuse a series without volume; availability by data and bar count | `data requirements` | Pass |
| Liquidity zones: clusters not closed through and confirmed sweeps only | `liquidity zones` | Pass |
| Settings sanitised; shared configuration, per-instrument override, apply to all, restore defaults; own storage key | `settings`, `scope` | Pass |
| Label de-overlap keeps the higher-priority label and labels in separate columns | `label plan` | Pass |
| Auto Draw is an active top-level menu action | `workspace` | Pass |

The leakage test was checked against a deliberate mutation (breakout crossing scanned past the evaluation bar): it
fails as expected. All 13 drawing entries together take about 16 ms on 3,000 synthetic 5-minute bars in Node
(supply/demand and liquidity zones about 6 ms each, the others ≤ 1 ms); they run once per completed bar.

Limitations:
- Volume entries need traded volume; OI concentration needs end-of-day F&O data on daily or longer charts; Gamma
  Exposure levels need an option chain and are modelled.
- Liquidity zones are read from bars; order-book depth is not integrated.
- Settings are per browser; server-saved charts do not carry them yet.

## S.06 — Send to

Signals, patterns and consensus rules are sent to the builder, backtest, optimiser, scan, replay, paper trading,
durable alerts and the research archive. The specification is in `XCHART_SIGNAL_HANDOFF_SPECIFICATION.md`.

| Check | Test | Result |
| --- | --- | --- |
| Eight targets; every signal rule, directional pattern type and consensus template is a valid source; indecision patterns refused | `targets`, `sources` | Pass |
| A signal source's BUY/SELL events equal the S.01 evaluator's signal starts | `a signal source produces…` | Pass |
| Backtest fills at the next open after the detection bar, with slippage and costs; equal to the same strategy run directly on the B.19 engine | `backtest: entries fill…` | Pass |
| A SELL reading never opens a short | `backtest: SELL never…` | Pass |
| No look-ahead: events and trades on a prefix are unchanged by later bars | `backtest: no look-ahead` | Pass |
| Insufficient-data bars make no order; BUY+SELL conflicts are counted and skipped | `backtest: unknown bars…` | Pass |
| Optimiser: exit grid with walk-forward folds and PBO on the B.22 analysis | `optimiser: ranges the exits…` | Pass |
| Builder translation equals the consensus evaluation where exact (root NOT, conflict and NO TRADE guards kept; impossible thresholds refused); otherwise named reasons | `strategy builder` | Pass |
| Off-chart detectors (volume, sweeps) are prefix-invariant; engine, OI and custom patterns refused off the chart | `off the chart` | Pass |
| Off-chart targets refuse pattern sources when the chart's analytical Auto Patterns settings differ from the server's defaults; display-only settings never block | `off the chart: analytical Auto Patterns settings…` | Pass |
| Paper ticket: last completed session only, BUY or SELL-to-close, never short, no indices | `paper ticket` | Pass |
| No broker, order-routing or eval code in the handoff modules | `no live execution path` | Pass |
| Source alert parameters: strict source check, chart-only sources refused | `chart-source alert params` (database) | Pass |
| Durable alerts refused before migration 013; after it, a BUY on the correct session notifies once per user | `durable alerts on a chart source` (database) | Pass |
| Scan within window; archive snapshot recomputed by the server; per-user isolation and delete | `MarketScan and the research archive` (database) | Pass |
| Send to is an active top-level menu action | `workspace` | Pass |

Limitations:
- Migration 013 is not applied in production, so durable source alerts and the archive answer 503 there until the
  owner approves it.
- MarketScan and durable alerts run on stored daily bars and accept bar-only detectors; engine patterns, OI events
  and custom patterns are chart-only.
- MarketScan uses current index constituents (survivorship bias is stated with the results).

## S.07 — Addendum acceptance

S.07 accepts the addendum against its own section G. `PROGRAMME_INTEGRATION` in
`lib/xchart-pro/signals/addendum.ts` maps every listed programme package to the S packages that correct it and the
evidence; the generated `XCHART_SIGNALS_ADDENDUM_STATUS.md` prints it with the requirement register.

### Corrective work found during acceptance

TradeVision (B.28) and the Multi-AI readings (B.29) did not receive the chart's signals: their facts held the
validated levels, zones, analytics and setup status only. S.07 closes the gap without a new engine or route:

- The chart sends the ids of its enabled signals that it evaluates (markers or alerts on, not "Indicator only") and
  whose settings are the registry's (`signalConfigDiff` is empty), at most 12, and only when the chart is served from the stored end-of-day files. A signal with other settings is not
  sent; a chart on a broker's history sends none and the panels say why.
- The TradeVision route evaluates those rules itself with the S.01 evaluator on the series such a chart shows
  (`getBars` without a user: the stored candles, cleaned, up to 2,500), so indicator warm-up and multi-timeframe
  grouping match the chart's markers (`signalFacts` in `lib/xchart-pro/signals/ai-context.ts`). Completion uses the
  chart's cutoff (`completedCount` for 1D): a session's candle stored by the evening loader is not reported as
  confirmed before the chart confirms it. The browser never sends signal results, so they cannot be fabricated by the
  client.
- The facts give each rule's latest confirmed event (direction, date, bars ago, reference close) and the bullish and
  bearish counts in the reading's window, or the reason the rule is unavailable. The note says these are rule events,
  not probabilities or trade instructions; a bearish event does not mean opening a short; the reference close is not an
  execution price. The prompts (`xchart.consensus@2`, `tradevision.annotate@3`) say the same.
- The TradeVision and Multi-AI panels list which signals the AI facts held. The signal list is part of both request
  keys, so changing the chart's signals never sends an AI request without a click.
- Still outside the AI facts: Auto Patterns detections and consensus rules. They reach the downstream workflows through
  Send to (S.06).

| Check | Test | Result |
| --- | --- | --- |
| Every requirement is Implemented or Blocked; nothing Pending or In progress; Blocked items name the owner action | `every addendum requirement is accepted` | Pass |
| Section G: each of the 25 listed packages is mapped once, to S packages that list it as corrected; S.01–S.07 only | `section G` | Pass |
| Every repository path quoted as evidence (requirements, programme map, implementation register) exists | `every repository path quoted as evidence exists` | Pass |
| The four required documents exist; this report covers S.01–S.07 | `the four required documents exist` | Pass |
| Implementation register: S.01–S.06 merged with pull requests #120–#125; S.07 recorded | `implementation register` | Pass |
| No panel presents agreement, fit or signals as a probability of profit (each mention is a negation) | `governance wording` | Pass |
| AI signal ids sanitised: unknown, malformed and duplicate ids dropped, capped at 12 | `AI signal ids` | Pass |
| AI signal facts equal the S.01 evaluator on the same bars | `AI signal facts equal the S.01 evaluator` | Pass |
| AI signal facts are causal: a prefix's latest event is an event of the full series | `AI signal facts are causal` | Pass |
| Completed-bar cutoff equals the chart's: today's stored candle is not confirmed before the next UTC day | `AI signal facts use the chart's completed-bar cutoff` | Pass |
| Missing data is reported as unavailable, never as no signal | `missing data is reported as unavailable` | Pass |
| Facts reach the grounded consensus snapshot; non-probability wording | `AI signal facts reach the grounded consensus snapshot` | Pass |
| The route evaluates from ids on the end-of-day chart series; only end-of-day charts send; changing signals needs a new click | `the route evaluates signals itself` | Pass |

### Addendum test inventory

| Package | Test file | Tests |
| --- | --- | --- |
| S.01 | `tests/xchart-pro-signal-registry.test.ts` | 17 |
| S.02 | `tests/xchart-pro-signal-settings.test.ts` | 14 |
| S.03 | `tests/xchart-pro-autodraw.test.ts` | 36 |
| S.04 | `tests/xchart-pro-consensus.test.ts` | 24 |
| S.05 | `tests/xchart-pro-auto-draw.test.ts` | 21 |
| S.06 | `tests/xchart-pro-handoff.test.ts`, `tests/xchart-pro-handoff-db.test.ts` (database) | 17 + 3 |
| S.07 | `tests/xchart-pro-addendum-acceptance.test.ts` | 13 |

The existing TradeVision and Multi-AI suites (`tests/intelligence-tradevision.test.ts`, 13 tests;
`tests/xchart-pro-multi-ai.test.ts`, 11 tests) pass unchanged.

### Governance

- No new engine, market-data gateway, application route or database table in S.07.
- No probability-of-profit wording: agreement is a count of conditions, geometric fit is not a probability, and
  signals are rule events.
- No fabricated history: built-in patterns show no historical statistics; the B.61 backtester serves user patterns.
- SELL never opens a short anywhere in the addendum work; nothing places orders; live trading stays disabled.
- No user-supplied or AI-generated code is executed: consensus rules and sources are strict declarative data, and AI
  output passes the existing grounding and drawing validators.

### Open owner actions

- **A.02 engine patterns:** production detection of the 114 engine patterns needs the Python engine to be hosted
  (Phase 4.1A).
- **Migration 013:** durable source alerts and the research archive answer 503 in production until the owner approves
  applying it.
- **Settings scope:** signal, pattern, consensus and Auto Draw settings are kept per browser. Server-saved charts do
  not carry them yet.
