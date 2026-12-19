# XPattern AutoDraw, XIndicator Signals and XSignal Consensus: addendum status

Generated from `lib/xchart-pro/signals/addendum.ts` by `scripts/signal-inventory-md.ts`. Do not edit by hand.

Packages B.01–B.70 are all merged, so every requirement of the addendum is corrective work on a completed package. It is delivered in corrective packages S.01–S.07; the B.01–B.70 numbering is unchanged. Merging, deployment, production migrations and live trading still need owner authorisation; XScript (Phase 4.1Q) stays deferred.

Statuses: Implemented, In progress, Pending, Blocked.

## Corrective packages

| Package | Scope | Corrects |
|---|---|---|
| S.01 | Universal indicator signal registry and evaluator, MACD modes, signal inventory | B.03, B.19, B.20 |
| S.02 | Signals menu: display modes, markers on the price chart, marker settings, information panel, persistence | B.02, B.15, B.16, B.19 |
| S.03 | XPattern AutoDraw: Auto Patterns menu, selection library, detection settings, drawings, pattern information | B.02, B.08, B.17, B.18, B.60 |
| S.04 | XSignal Consensus builder: declarative condition groups, consensus information, correlated-evidence handling | B.21, B.23, B.24, B.25, B.47, B.69 |
| S.05 | Auto Draw menu over the existing automatic drawing engines | B.04, B.05, B.06, B.07, B.23, B.24, B.62, B.64 |
| S.06 | Send to XStrategy Builder, XBacktest, XOptimizer, MarketScan, XReplay, paper trading, alerts and research archive | B.22, B.27, B.28, B.29 |
| S.07 | Signal validation report and addendum acceptance | B.70 |

## Requirements

| Addendum item | Requirement | Package | Status | Evidence | Note |
|---|---|---|---|---|---|
| B.02 | Indicator signal registry (typed rules with every required field) | S.01 | Implemented | lib/xchart-pro/signals/registry.ts; tests/xchart-pro-signal-registry.test.ts |  |
| B.03 | MACD signal modes (8) with configurable 12/26/9 defaults | S.01 | Implemented | MACD_RULES; MACD test against the TA engine | Histogram sign reversal is mathematically the signal-line crossover; recorded as an equivalent, not counted twice. |
| B.04 | Signal rules for the listed indicators, expanded to all compatible indicators | S.01 | Implemented | SIGNAL_RULES; every chart indicator has a rule or a documented non-directional reason | SafeZone stays without a rule: its stops are set from the current bar, so price cannot cross them on that bar. |
| B.07 | Confirmed bar-close signals, developing signals marked, no leakage, no repainting, availability time recorded | S.01 | Implemented | lib/xchart-pro/signals/evaluate.ts; prefix-equality test over every rule |  |
| B.01 | Display modes (indicator only, signals only, both, alerts only, all) with hidden panes still signalling | S.02 | In progress | lib/xchart-pro/signals/settings.ts (modeShows, applyModes); tests/xchart-pro-signal-settings.test.ts |  |
| B.05 | Signal marker customisation | S.02 | In progress | MarkerStyle in settings.ts; engine.ts markers (shape, size, hollow developing, collision stacking); components/chart/pro/signals-panel.tsx |  |
| B.06 | Signal information panel | S.02 | In progress | SignalInfo in components/chart/pro/signals-panel.tsx | In-chart alerts fire in the open tab; delivery while the chart is closed uses the durable monitor in S.06. |
| A.01 | Pattern selection library (14 categories, multi-select, favourites, recent, search, templates) | S.03 | Implemented | lib/xchart-pro/patterns/autodraw.ts (122 detectors: 72 candlestick and 42 chart/harmonic/structure from the engine, checked against the Python source; 8 TypeScript volume, OI and liquidity detectors; the user's XPattern Builder patterns); components/chart/pro/auto-patterns-panel.tsx; tests/xchart-pro-autodraw.test.ts | Order-flow is listed as unavailable: it needs a licensed trade and depth feed. Liquidity uses the stop-run sweep detector on OHLC bars. |
| A.02 | Automatic recognition and drawing on the price chart | S.03 | Blocked | components/chart/pro/use-auto-patterns.ts (B.03 overlay layer and markers, history that keeps confirmed detections, replay-safe asOf); volume, OI, liquidity and custom detectors run in the browser | Implemented and tested; production detection of the 114 engine patterns waits for the Python engine to be hosted (Phase 4.1A owner action). Until then the panel shows the engine's reason, and the volume, OI, liquidity and custom detectors work. |
| A.03 | Detection settings | S.03 | Implemented | AutoSettings, sanitizeSettings, settingAvailability, applySettings (autodraw-run.ts); pivot, tolerance, depth and swing settings reach the engine through /api/charts/patterns (clamped, part of the cache key) | Volume, OI and higher-timeframe confirmation are disabled with the reason when their data is missing. |
| A.04 | Pattern information icon and panel (historical statistics only where validated backtests exist) | S.03 | Implemented | TypeInfo and DetectionInfo in auto-patterns-panel.tsx: methodology, conditions, observed vs expected ratios, geometric fit (not a probability), formation, detection, confirmation and first-seen times, PRZ, conditional entry, invalidation, target, volume/OI/higher-timeframe confirmation, supporting and conflicting signals, data source, limitations | Historical statistics are offered only for user-defined patterns through the B.61 backtester; every built-in pattern says no validated backtest exists. |
| A.05 | Pattern visualisation with label collision avoidance and zoom-dependent visibility | S.03 | Implemented | shapesFor, zoomVisibility, compactLabel (autodraw-run.ts); overlay layer in use-auto-patterns.ts; marker minTextSpacing in engine.ts | Unclassified XABCD structures are never drawn as harmonics. Candlestick, volume, OI and custom detections are markers only. |
| C.01 | Condition builder over all data families, enabled only when data and engines exist | S.04 | Pending | B.21 builder and the B.03 rule contract are reused |  |
| C.02 | Rule construction (AND/OR/NOT, nesting, mandatory, minimum count, weights, consecutive, MTF, sessions, cooldown) | S.04 | Pending | — |  |
| C.03 | Separate BUY/SELL, entries/exits, WAIT, NO TRADE, conflict and insufficient-data outcomes | S.04 | Pending | — |  |
| C.04 | Consensus information with correlated-indicator handling (no probability wording) | S.04 | Pending | Rule `family` field (S.01) groups correlated rules |  |
| D | Auto Draw menu over existing automatic drawing engines | S.05 | Pending | AUTO_TOOLS (B.04–B.10), XSmart Zones, XFrame, XVolume, XInterest, XGamma engines exist |  |
| E | Send signals, patterns and consensus rules to builder, backtest, optimiser, scan, replay, paper trading, alerts and archive | S.06 | Pending | Durable alert monitor and B.22 tester exist | Backtests will use the signal's availability time. Live order execution stays disabled. |
| F | Saved signal, pattern, consensus and Auto Draw settings; apply to other instruments and timeframes; defaults | S.03 | In progress | Layout.signals (S.02); Auto Patterns selection, favourites, templates and settings in txp.xpro.autopatterns.v1 (sanitised, every chart) | Signal (S.02) and pattern (S.03) settings are done; consensus and Auto Draw settings follow in S.04 and S.05. Server-saved charts do not carry them yet. |
| G | Four documents: auto-pattern spec, signal inventory, consensus spec, signal validation report | S.07 | In progress | XCHART_INDICATOR_SIGNAL_INVENTORY.md and XCHART_SIGNAL_VALIDATION_REPORT.md (S.01), XCHART_AUTO_PATTERN_SPECIFICATION.md (S.03); the consensus specification follows in S.04 |  |
