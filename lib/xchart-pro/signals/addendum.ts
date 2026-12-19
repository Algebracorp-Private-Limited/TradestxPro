/**
 * Status register for the "XPattern AutoDraw, XIndicator Signals and XSignal Consensus" addendum to Phase 4.1B.
 *
 * B.01–B.70 are all merged, so each addendum requirement is corrective work on a completed package. The work is
 * delivered in corrective packages S.01–S.07 without renumbering the programme. Status words:
 * Implemented (code and tests merged in its S package), In progress (in the open S package), Pending (planned S package
 * not started), Blocked (needs an owner action or data that is not available).
 */
export const ADDENDUM_STATUSES = ["Implemented", "In progress", "Pending", "Blocked"] as const;
export type AddendumStatus = (typeof ADDENDUM_STATUSES)[number];

export type CorrectivePackage = { id: string; title: string; corrects: string[] };
export const CORRECTIVE_PACKAGES: CorrectivePackage[] = [
  { id: "S.01", title: "Universal indicator signal registry and evaluator, MACD modes, signal inventory", corrects: ["B.03", "B.19", "B.20"] },
  { id: "S.02", title: "Signals menu: display modes, markers on the price chart, marker settings, information panel, persistence", corrects: ["B.02", "B.15", "B.16", "B.19"] },
  { id: "S.03", title: "XPattern AutoDraw: Auto Patterns menu, selection library, detection settings, drawings, pattern information", corrects: ["B.02", "B.08", "B.17", "B.18", "B.60"] },
  { id: "S.04", title: "XSignal Consensus builder: declarative condition groups, consensus information, correlated-evidence handling", corrects: ["B.21", "B.23", "B.24", "B.25", "B.47", "B.69"] },
  { id: "S.05", title: "Auto Draw menu over the existing automatic drawing engines", corrects: ["B.04", "B.05", "B.06", "B.07", "B.23", "B.24", "B.62", "B.64"] },
  { id: "S.06", title: "Send to XStrategy Builder, XBacktest, XOptimizer, MarketScan, XReplay, paper trading, alerts and research archive", corrects: ["B.22", "B.27", "B.28", "B.29"] },
  { id: "S.07", title: "Signal validation report and addendum acceptance", corrects: ["B.70"] },
];

export type AddendumItem = { id: string; title: string; pkg: string; status: AddendumStatus; evidence: string; note?: string };

export const ADDENDUM_ITEMS: AddendumItem[] = [
  // B. XIndicator Signals
  { id: "B.02", title: "Indicator signal registry (typed rules with every required field)", pkg: "S.01", status: "Implemented", evidence: "lib/xchart-pro/signals/registry.ts; tests/xchart-pro-signal-registry.test.ts" },
  { id: "B.03", title: "MACD signal modes (8) with configurable 12/26/9 defaults", pkg: "S.01", status: "Implemented", evidence: "MACD_RULES; MACD test against the TA engine", note: "Histogram sign reversal is mathematically the signal-line crossover; recorded as an equivalent, not counted twice." },
  { id: "B.04", title: "Signal rules for the listed indicators, expanded to all compatible indicators", pkg: "S.01", status: "Implemented", evidence: "SIGNAL_RULES; every chart indicator has a rule or a documented non-directional reason", note: "SafeZone stays without a rule: its stops are set from the current bar, so price cannot cross them on that bar." },
  { id: "B.07", title: "Confirmed bar-close signals, developing signals marked, no leakage, no repainting, availability time recorded", pkg: "S.01", status: "Implemented", evidence: "lib/xchart-pro/signals/evaluate.ts; prefix-equality test over every rule" },
  { id: "B.01", title: "Display modes (indicator only, signals only, both, alerts only, all) with hidden panes still signalling", pkg: "S.02", status: "Implemented", evidence: "lib/xchart-pro/signals/settings.ts (modeShows, applyModes); tests/xchart-pro-signal-settings.test.ts" },
  { id: "B.05", title: "Signal marker customisation", pkg: "S.02", status: "Implemented", evidence: "MarkerStyle in settings.ts; engine.ts markers (shape, size, hollow developing, collision stacking); components/chart/pro/signals-panel.tsx" },
  { id: "B.06", title: "Signal information panel", pkg: "S.02", status: "Implemented", evidence: "SignalInfo in components/chart/pro/signals-panel.tsx", note: "In-chart alerts fire in the open tab; delivery while the chart is closed uses the durable monitor in S.06." },
  // A. XPattern AutoDraw
  { id: "A.01", title: "Pattern selection library (14 categories, multi-select, favourites, recent, search, templates)", pkg: "S.03", status: "Implemented", evidence: "lib/xchart-pro/patterns/autodraw.ts (122 detectors: 72 candlestick and 42 chart/harmonic/structure from the engine, checked against the Python source; 8 TypeScript volume, OI and liquidity detectors; the user's XPattern Builder patterns); components/chart/pro/auto-patterns-panel.tsx; tests/xchart-pro-autodraw.test.ts", note: "Order-flow is listed as unavailable: it needs a licensed trade and depth feed. Liquidity uses the stop-run sweep detector on OHLC bars." },
  { id: "A.02", title: "Automatic recognition and drawing on the price chart", pkg: "S.03", status: "Blocked", evidence: "components/chart/pro/use-auto-patterns.ts (B.03 overlay layer and markers, history that keeps confirmed detections, replay-safe asOf); volume, OI, liquidity and custom detectors run in the browser", note: "Implemented and tested; production detection of the 114 engine patterns waits for the Python engine to be hosted (Phase 4.1A owner action). Until then the panel shows the engine's reason, and the volume, OI, liquidity and custom detectors work." },
  { id: "A.03", title: "Detection settings", pkg: "S.03", status: "Implemented", evidence: "AutoSettings, sanitizeSettings, settingAvailability, applySettings (autodraw-run.ts); pivot, tolerance, depth and swing settings reach the engine through /api/charts/patterns (clamped, part of the cache key)", note: "Volume, OI and higher-timeframe confirmation are disabled with the reason when their data is missing." },
  { id: "A.04", title: "Pattern information icon and panel (historical statistics only where validated backtests exist)", pkg: "S.03", status: "Implemented", evidence: "TypeInfo and DetectionInfo in auto-patterns-panel.tsx: methodology, conditions, observed vs expected ratios, geometric fit (not a probability), formation, detection, confirmation and first-seen times, PRZ, conditional entry, invalidation, target, volume/OI/higher-timeframe confirmation, supporting and conflicting signals, data source, limitations", note: "Historical statistics are offered only for user-defined patterns through the B.61 backtester; every built-in pattern says no validated backtest exists." },
  { id: "A.05", title: "Pattern visualisation with label collision avoidance and zoom-dependent visibility", pkg: "S.03", status: "Implemented", evidence: "shapesFor, zoomVisibility, compactLabel (autodraw-run.ts); overlay layer in use-auto-patterns.ts; marker minTextSpacing in engine.ts", note: "Unclassified XABCD structures are never drawn as harmonics. Candlestick, volume, OI and custom detections are markers only." },
  // C. XSignal Consensus
  { id: "C.01", title: "Condition builder over all data families, enabled only when data and engines exist", pkg: "S.04", status: "Implemented", evidence: "LIBRARY and leafAvailability (lib/xchart-pro/consensus/spec.ts); condition picker in components/chart/pro/xsignal-consensus-panel.tsx; conditions read the B.19 indicator resolver (TA engine, XChart studies, order-flow indicators), the S.01 signal evaluator and the S.03 Auto Patterns detections", note: "All 17 families are listed. Futures basis, gamma exposure, implied volatility and Greeks have no per-bar history on the chart, and order flow needs a licensed trade feed; they are shown as unavailable with the reason and cannot be added." },
  { id: "C.02", title: "Rule construction (AND/OR/NOT, nesting, mandatory, minimum count, weights, consecutive, MTF, sessions, cooldown)", pkg: "S.04", status: "Implemented", evidence: "ConsensusSpec and validateConsensus (strict keys at every depth, no code field); evaluateConsensus (lib/xchart-pro/consensus/evaluate.ts); tests/xchart-pro-consensus.test.ts", note: "Multi-timeframe conditions use complete groups of N chart bars, like the S.01 signal filter; pattern conditions use the Auto Patterns detection timeframe." },
  { id: "C.03", title: "Separate BUY/SELL, entries/exits, WAIT, NO TRADE, conflict and insufficient-data outcomes", pkg: "S.04", status: "Implemented", evidence: "OUTCOMES, OUTCOME_MEANING and bar states (spec.ts); conflict and NO TRADE handling in evaluateConsensus", note: "SELL and short entries are analytical readings, never authorisation to short; nothing places orders." },
  { id: "C.04", title: "Consensus information with correlated-indicator handling (no probability wording)", pkg: "S.04", status: "Implemented", evidence: "breakdown, agreementText and eventEvidence (evaluate.ts); EventInfo in xsignal-consensus-panel.tsx; families from the signal registry and the indicator family table", note: "Agreement is shown as conditions met and independent families, with correlated conditions named; never as a probability." },
  // D. Auto Draw
  { id: "D", title: "Auto Draw menu over existing automatic drawing engines", pkg: "S.05", status: "Pending", evidence: "AUTO_TOOLS (B.04–B.10), XSmart Zones, XFrame, XVolume, XInterest, XGamma engines exist" },
  // E. Integrations
  { id: "E", title: "Send signals, patterns and consensus rules to builder, backtest, optimiser, scan, replay, paper trading, alerts and archive", pkg: "S.06", status: "Pending", evidence: "Durable alert monitor and B.22 tester exist", note: "Backtests will use the signal's availability time. Live order execution stays disabled." },
  // F. Persistence and UX
  { id: "F", title: "Saved signal, pattern, consensus and Auto Draw settings; apply to other instruments and timeframes; defaults", pkg: "S.05", status: "In progress", evidence: "Layout.signals (S.02); Auto Patterns selection, favourites, templates and settings in txp.xpro.autopatterns.v1 (S.03); consensus rules with revisions, duplicate and restore defaults in txp.xpro.consensus.v1 (S.04); all sanitised and applied on every chart", note: "Signal, pattern and consensus settings are done; Auto Draw settings follow in S.05. Server-saved charts do not carry them yet." },
  // G. Documentation
  { id: "G", title: "Four documents: auto-pattern spec, signal inventory, consensus spec, signal validation report", pkg: "S.07", status: "In progress", evidence: "XCHART_INDICATOR_SIGNAL_INVENTORY.md and XCHART_SIGNAL_VALIDATION_REPORT.md (S.01), XCHART_AUTO_PATTERN_SPECIFICATION.md (S.03), XCHART_SIGNAL_CONSENSUS_SPECIFICATION.md (S.04); the validation report is completed in S.07" },
];
