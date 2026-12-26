/**
 * XChart PRO workspace definition (Phase 4.1B.02): top menus, drawing toolbar groups, quick analytical
 * toolbar, right panel, bottom panel and layout presets, as data.
 *
 * Honesty rule: an entry is ACTIVE only when it has a working implementation — a handled `action`, a link
 * to an existing route, or (drawing tools / quick toolbar) a tool the drawing engine has registered. Every
 * other entry is PLANNED with the package that will deliver it and why it is not available, and the UI
 * renders it without an actionable control. Planned entries never show market data.
 */
import type { ModuleName } from "./tokens.ts";
import { STRATEGIES } from "./strategy/registry.ts";

/** Actions the /charts workspace handles itself (the terminal's handler map is typed against this list). */
export const WORKSPACE_ACTIONS = [
  "symbol-search", "instrument-info", "timeframe", "chart-type", "indicators", "layout-presets", "indicator-templates",
  "settings", "fullscreen", "screenshot", "export-drawings", "import-drawings", "xscript-lab", "analysis-engines", "drawing-alerts", "pattern-markers", "chart-pattern-markers", "strategy-run", "strategy-builder", "strategy-tester", "xvolume", "xinterest", "volume-oi", "compare", "xrisk", "replay", "strategy-compare", "optionvision", "tradevision", "consensus", "data-capability", "footprint", "tape", "dom", "heatmap", "orderbook", "stop-runs", "gex", "dex", "options-flow", "xreversal", "xradar", "xvtracker", "xflowmom", "xsmartzones", "xframe", "xeffort", "signals", "auto-patterns", "xsignal-consensus", "auto-draw", "send-to", "xtrade", "pattern-builder", "pattern-backtester", "xgamma-chain", "xgamma-prime", "xgamma-inst", "portfolio-risk", "trade-journal", "xfreeze", "workspace-templates", "mtf-preset",
] as const;
export type WorkspaceAction = (typeof WORKSPACE_ACTIONS)[number];

type Planned = { status: "planned"; package: string; reason: string };
type Active = { status: "active"; action?: WorkspaceAction; href?: string };
export type Availability = Active | Planned;

export type MenuItem = { id: string; label: string; description?: string } & Availability;
export type TopMenu = { id: string; label: string; module: ModuleName; items: MenuItem[] } & Availability;

const planned = (pkg: string, reason: string): Planned => ({ status: "planned", package: pkg, reason });
const act = (action: WorkspaceAction): Active => ({ status: "active", action });
const link = (href: string): Active => ({ status: "active", href });

const DATA_N = "Requires individual executed trades with aggressor side — not found in the Dhan public documentation (see XCHART_DATA_CAPABILITY_ASSESSMENT.md)";
const DATA_DEPTH = "Requires a market-depth feed integration (Dhan depth WebSocket, owner-tested) and recording";
const DATA_GEX = "Requires the XGamma exposure engine (modelled from option-chain OI and Greeks)";

/** The top-toolbar menus: the 22 of B.02.2 plus Signals (addendum S.02), in order. */
export const TOP_MENUS: TopMenu[] = [
  { id: "symbol", label: "Symbol", module: "XChart PRO", ...act("symbol-search"), items: [] },
  { id: "exchange", label: "Exchange", module: "XChart PRO", ...act("instrument-info"), items: [] },
  { id: "instrument", label: "Instrument", module: "XChart PRO", ...act("instrument-info"), items: [] },
  { id: "timeframe", label: "Timeframe", module: "XChart PRO", ...act("timeframe"), items: [] },
  { id: "chart-type", label: "Chart type", module: "XChart PRO", ...act("chart-type"), items: [] },
  { id: "compare", label: "Compare", module: "XChart PRO", ...act("compare"), items: [] },
  { id: "indicators", label: "Indicators", module: "XIndicators", ...act("indicators"), items: [] },
  // Addendum S.02: indicator signal rules (S.01 registry) as chart markers, with display modes, info and in-chart alerts.
  { id: "signals", label: "Signals", module: "XIndicators", ...act("signals"), items: [] },
  // Addendum S.04: XSignal Consensus, declarative rules combining conditions from several families (corrects B.21).
  { id: "xsignal-consensus", label: "Consensus", module: "XIndicators", ...act("xsignal-consensus"), items: [] },
  {
    id: "strategies", label: "Strategies", module: "XStrategy", status: "active",
    items: [
      { id: "algo-examples", label: "Algo strategy examples (EMA cross, RSI pullback, ORB, Supertrend)", ...link("/algo-trading") },
      { id: "options-strategies", label: "Options strategy builder (260 structures)", ...link("/ai-intelligence/strategy") },
      { id: "strategy-run", label: `Technical strategy library on the chart (${STRATEGIES.length} strategies)`, ...act("strategy-run") },
      { id: "strategy-builder", label: "No-code strategy builder (your own rules, no code)", ...act("strategy-builder") },
      { id: "strategy-tester", label: "Strategy tester and optimiser (walk-forward)", ...act("strategy-tester") },
      { id: "strategy-compare", label: "Compare strategies", ...act("strategy-compare") },
    ],
  },
  {
    id: "patterns", label: "Patterns", module: "XPattern", status: "active",
    items: [
      { id: "pattern-scan", label: "Candlestick (72) and chart (24 of 42) pattern scans (market scan)", ...link("/ai-intelligence/market-scan") },
      { id: "chart-markers", label: "Candlestick pattern markers on this chart", ...act("pattern-markers") },
      { id: "chart-pattern-markers", label: "Chart, harmonic and structure patterns on this chart", ...act("chart-pattern-markers") },
      { id: "builder", label: "XPattern Builder", description: "Build a bar pattern from rules and mark its matches on this chart", ...act("pattern-builder") },
    ],
  },
  // Addendum S.03: XPattern AutoDraw. Pick detectors from a categorised library; detected patterns are drawn automatically.
  { id: "auto-patterns", label: "Auto Patterns", module: "XPattern", ...act("auto-patterns"), items: [] },
  // Addendum S.05: Auto Draw. Automatic analytical drawings (trendlines, zones, channels, Fibonacci, levels) from the
  // existing B.04–B.07, B.23, B.41 engines and chart modules, each with an information view of data and methodology.
  { id: "auto-draw", label: "Auto Draw", module: "XDraw", ...act("auto-draw"), items: [] },
  // XA.05: the eleven XChart Suite engines on this chart (several at once), each with its own controls.
  { id: "analysis-engines", label: "Analysis Engines", module: "XChart PRO", ...act("analysis-engines"), items: [] },
  // Addendum S.06: send a signal, pattern or consensus rule to the builder, backtest, optimiser, scan, replay, paper
  // trading, durable alerts or the research archive (no live orders).
  { id: "send-to", label: "Send to", module: "XStrategy", ...act("send-to"), items: [] },

  // Active since B.70: every Advanced Studies entry runs on the chart (sub-items are ADVANCED_STUDIES, rendered by the menu).
  { id: "advanced-studies", label: "Advanced Studies", module: "XFrame", status: "active", items: [] },
  {
    id: "volume-oi", label: "Volume & OI", module: "XVolume", status: "active",
    items: [
      { id: "volume-indicators", label: "Volume indicators", ...act("indicators") },
      { id: "volume-profile", label: "Volume intelligence: session/week/month and composite profiles (with high- and low-volume nodes), naked POCs, relative volume, volume events", ...act("xvolume") },
      { id: "oi", label: "Open interest: futures OI, OI change, put-call OI ratio, strike OI profile (end of day)", ...act("xinterest") },
    ],
  },
  {
    id: "order-flow", label: "Order Flow", module: "XFlow", ...planned("B.50", DATA_N),
    items: [
      { id: "footprint", label: "Footprint (bid/ask, volume and delta) on live data", ...planned("B.50", `${DATA_N}. The Footprint button in the quick toolbar builds one from a file you load; for the owner, from the recorded Dhan feed updates (labelled broker feed, with the share of volume matched; see docs/operations/FEED_RECORDER.md)`) },
      { id: "delta-cvd", label: "Delta and cumulative volume delta on live data", ...planned("B.50", `${DATA_N}. The Delta and Cumulative Delta buttons in the quick toolbar build them from a file you load; for the owner, from the recorded Dhan feed updates (labelled broker feed, with the share of volume matched; see docs/operations/FEED_RECORDER.md)`) },
      { id: "absorption", label: "Absorption, exhaustion and imbalance on live data", ...planned("B.50", `${DATA_N}. The Absorption and Imbalance buttons in the quick toolbar build them from a file you load; for the owner, from the recorded Dhan feed updates (labelled broker feed, with the share of volume matched; see docs/operations/FEED_RECORDER.md)`) },
      { id: "time-sales", label: "Time and sales on live data", ...planned("B.50", `${DATA_N}. The Time and Sales tab in the bottom and right panels lists trades from a file you load`) },
      { id: "big-trades", label: "Big trades and aggregated transactions on live data", ...planned("B.50", `${DATA_N}. The Big Trades button in the quick toolbar finds them in a file you load`) },
    ],
  },
  {
    id: "liquidity", label: "Liquidity", module: "XLiquidity", ...planned("B.50", DATA_DEPTH),
    items: [
      { id: "dom", label: "Streaming depth of market (20 levels, read-only)", ...planned("B.50", `${DATA_DEPTH}. The DOM button in the quick toolbar shows five-level depth from your connected broker`) },
      { id: "heatmap", label: "Server-recorded liquidity history", ...planned("B.50", `${DATA_DEPTH}; storing depth on the server needs a database migration and authorisation. The Liquidity button in the quick toolbar draws a heatmap from depth you record in this browser or load from a file`) },
      { id: "iceberg", label: "Queue position and order-level iceberg detection", ...planned("B.50", `Needs market-by-order data (order ids and exchange priority), which no verified provider offers. The Analysis view of the DOM (DOM or Liquidity button in the quick toolbar) shows touch changes, withdrawn large levels and refill episodes from depth snapshots; stop-run sweeps are under Patterns → Liquidity Patterns`) },
    ],
  },
  {
    id: "gamma", label: "Gamma Exposure", module: "XGamma", status: "active",
    items: [
      { id: "optionvision", label: "OptionVision on the chart (expected move, max pain, largest OI strikes)", ...act("optionvision") },
      { id: "option-chain", label: "OptionVision option chain (observed OI, computed Greeks)", ...link("/ai-intelligence/option-chain") },
      { id: "gex", label: "Modelled gamma exposure on the chart (GEX by strike; profiles across spot, spot × IV and cumulative by strike)", ...act("gex") },
      { id: "dex", label: "Modelled delta, vanna, charm and vega exposure on the chart (DEX by strike; Greek selector)", ...act("dex") },
      { id: "options-flow", label: "Options flow and premium flow by strike (session volume and OI change; premium estimated from the chain)", ...act("options-flow") },
    ],
  },
  {
    id: "ai", label: "AI Analysis", module: "XChart AI", status: "active",
    items: [
      { id: "tradevision", label: "TradeVision on the chart (validated levels, zones and AI annotation)", ...act("tradevision") },
      { id: "tradevision-page", label: "TradeVision workspace (payoff and scenarios)", ...link("/ai-intelligence/tradevision") },
      { id: "consensus", label: "Multi-AI Consensus (independent readings of one snapshot)", ...act("consensus") },
    ],
  },
  {
    id: "alerts", label: "Alerts", module: "XChart PRO", status: "active",
    items: [
      { id: "monitor", label: "Trade monitoring alerts", ...link("/ai-intelligence/monitor") },
      { id: "drawing-alerts", label: "Drawing alerts (in this chart tab)", ...act("drawing-alerts") },
    ],
  },
  { id: "replay", label: "Replay", module: "XReplay", ...act("replay"), items: [] },
  { id: "layouts", label: "Layouts", module: "XTemplates", ...act("layout-presets"), items: [] },
  {
    id: "templates", label: "Templates", module: "XTemplates", status: "active",
    items: [
      { id: "workspace-templates", label: "Workspace templates (save, apply, import, export)", ...act("workspace-templates") },
      { id: "mtf-preset", label: "Linked multi-timeframe preset (1D, 1W, 1M)", ...act("mtf-preset") },
      { id: "indicator-templates", label: "Indicator templates", ...act("indicator-templates") },
    ],
  },
  { id: "settings", label: "Settings", module: "XChart PRO", ...act("settings"), items: [] },
  { id: "fullscreen", label: "Fullscreen", module: "XChart PRO", ...act("fullscreen"), items: [] },
  {
    id: "export", label: "Screenshot & export", module: "XChart PRO", status: "active",
    items: [
      { id: "png", label: "Save chart as PNG", ...act("screenshot") },
      { id: "drawings-json", label: "Export drawings (JSON)", ...act("export-drawings") },
      { id: "drawings-import", label: "Import drawings (validated JSON)", ...act("import-drawings") },
      { id: "xfreeze", label: "XFreeze snapshots (freeze, reopen, compare)", ...act("xfreeze") },
    ],
  },
];

/** Indicator taxonomy (B.02.3). Membership is computed from the catalogue; empty categories stay visible as planned. */
export const INDICATOR_CATEGORIES = [
  "Trend", "Moving averages", "Momentum", "Oscillators", "Volatility", "Volume", "Market breadth", "Statistical", "Cycles",
  "Open Interest", "Futures", "Options and Greeks", "Order flow", "Custom indicators",
] as const;
export type IndicatorCategory = (typeof INDICATOR_CATEGORIES)[number];
export const INDICATOR_CATEGORY_PLANNED: Partial<Record<IndicatorCategory, Planned>> = {
  "Market breadth": planned("B.54", "Breadth needs constituent-level series (advances/declines, share above a moving average); not available from a single chart series"),
  "Open Interest": planned("B.33", "OI-based indicator formulas need per-contract OI history; daily per-underlying OI panes are in XInterest (B.24)"),
  Futures: planned("B.33", "Basis and rollover series need per-contract futures history (only the latest session is stored)"),
  "Options and Greeks": planned("B.42–B.44", "Options indicators (IV rank, Greek exposures) need per-strike IV and Greek history; only the current chain is available, shown by OptionVision on the chart (B.28)"),
  "Order flow": planned("B.50", DATA_N),
};

const MA = /(^|[^a-z])(sma|ema|wma|dema|tema|hma|vwma|kama|alma|t3|trima|zlema|smma|rma|lsma|mcginley|frama|vidya|jma|ma)([^a-z]|$)|moving average/i;
const OSC = /oscillator|stoch|williams|cci|%r|ultimate|awesome|detrend|dpo|trix|fisher|rvi|smi|kst|coppock|ppo|apo|cmo/i;
const CYCLE = /cycle|hilbert|sine|hurst|schaff|fourier|wave|dpo/i;

/** Categories an indicator belongs to (at least one). `custom` marks XScript user scripts. */
export function indicatorCategories(d: { id: string; name: string; category: string }, custom = false): IndicatorCategory[] {
  if (custom) return ["Custom indicators"];
  const out = new Set<IndicatorCategory>();
  const text = `${d.id} ${d.name}`;
  if (d.category === "Trend" || d.category === "Structure") out.add("Trend");
  if (d.category === "Momentum") out.add("Momentum");
  if (d.category === "Volatility") out.add("Volatility");
  if (d.category === "Volume") out.add("Volume");
  if (d.category === "Statistics") out.add("Statistical");
  if (MA.test(text)) out.add("Moving averages");
  if (OSC.test(text)) out.add("Oscillators");
  if (CYCLE.test(text)) out.add("Cycles");
  if (!out.size) out.add("Trend");
  return [...out];
}

/** Strategy categories (B.02.4); the registry and library are in lib/xchart-pro/strategy (B.19–B.20). */
export const STRATEGY_CATEGORIES = [
  "Moving Average", "Trend Following", "Bollinger Bands", "MACD", "RSI and Momentum", "Supertrend", "Channels", "Keltner Channels",
  "Donchian Channels", "Breakout", "Mean Reversion", "Volatility", "Volume", "Open Interest", "Candlestick", "Chart Pattern", "Intraday",
  "Multi-timeframe", "Statistical", "Futures and Basis", "Options Technical", "Order Flow", "Liquidity", "Gamma Exposure", "Advanced Studies",
  "User-defined strategies",
] as const;

/** Pattern categories (B.02.5). */
export const PATTERN_CATEGORIES: MenuItem[] = [
  { id: "candle-all", label: "All Candlestick Patterns", ...act("pattern-markers") },
  { id: "candle-bull", label: "Bullish Candlestick Patterns", ...act("pattern-markers") },
  { id: "candle-bear", label: "Bearish Candlestick Patterns", ...act("pattern-markers") },
  { id: "continuation", label: "Continuation Patterns", ...act("pattern-markers") },
  { id: "indecision", label: "Indecision Patterns", ...act("pattern-markers") },
  { id: "chart", label: "Chart Patterns", ...act("chart-pattern-markers") },
  { id: "harmonic", label: "Harmonic Patterns", ...act("chart-pattern-markers") },
  { id: "elliott", label: "Elliott Wave Patterns (impulse candidates)", description: "Five-wave sequences that satisfy the three hard impulse rules; candidates, not a unique count", ...act("chart-pattern-markers") },
  { id: "structure", label: "Market Structure Patterns", ...act("chart-pattern-markers") },
  { id: "volume", label: "Volume Patterns", description: "Statistical bar-volume events: spikes, high-volume range extremes (climax) and dry-ups", ...act("xvolume") },
  { id: "oi", label: "OI Patterns", description: "Price/OI combinations and unusual OI changes (end of day)", ...act("xinterest") },
  { id: "order-flow", label: "Order Flow Patterns", ...planned("B.50", DATA_N) },
  { id: "liquidity", label: "Liquidity Patterns (stop-run sweeps)", description: "Price traded beyond a prior extreme and closed back inside; stops may rest there but bars do not show them", ...act("stop-runs") },
  { id: "custom", label: "Custom Patterns", description: "Your saved XPattern Builder patterns", ...act("pattern-builder") },
  { id: "builder", label: "XPattern Builder", description: "Declarative rules: bar relations, direction, volume, trend, swings and OI", ...act("pattern-builder") },
];

/** Advanced Studies navigation (B.02.6; studies delivered in B.52–B.64): each entry opens its study on the chart. */
export const ADVANCED_STUDIES: (MenuItem & { module: ModuleName })[] = [
  { id: "xframe", label: "XFrame Intelligence", module: "XFrame", description: "Frames each session (or week) against the previous one's value: opening location, acceptance and rejection, migration, and what happened historically after the same open", ...act("xframe") },
  { id: "xreversal", label: "XReversal Intelligence", module: "XReversal", description: "Potential reversals where independent evidence agrees, tracked from forming to confirmed, invalidated or expired", ...act("xreversal") },
  { id: "xradar", label: "XMarket Radar", module: "XMarket Radar", description: "The same features for a list of instruments, ranked across them and against each one's own past", ...act("xradar") },
  { id: "xvtracker", label: "XVolume Tracker", module: "XVolume Tracker", description: "Significant volume zones followed from forming to confirmed, tested, weakened or invalidated", ...act("xvtracker") },
  { id: "xflowmom", label: "XFlow Momentum", module: "XFlow Momentum", description: "How fast and how persistently aggressive flow arrives, what it moves and when it fades (needs a trades file or recording)", ...act("xflowmom") },
  { id: "xsmartzones", label: "XSmart Zones", module: "XSmart Zones", description: "Zones where independent factors agree (structure, supply/demand, period levels, VWAP, profile, Fibonacci, OI, modelled gamma), each with its sources, strength, lifecycle and invalidation", ...act("xsmartzones") },
  { id: "xeffort", label: "XEffort Intelligence", module: "XEffort", description: "Effort versus result: price movement per unit of volume (and OI change), ranked against the instrument's own past, with OHLCV absorption proxies", ...act("xeffort") },
  { id: "xtrade", label: "XTrade Intelligence", module: "XTrade Intelligence", description: "Classifies identified trades by size tier, side, tick, clustering and what price did next, against a baseline (needs a trades file; no live trade feed)", ...act("xtrade") },
  { id: "xgamma-chain", label: "XGamma Chain", module: "XGamma", description: "The option chain with observed OI, volume and prices beside modelled Greeks (checked against QuantLib) and per-strike exposure, visually separated", ...act("xgamma-chain") },
  { id: "xgamma-prime", label: "XGamma Prime", module: "XGamma", description: "Modelled walls, flip and regime with their IV and sign uncertainty, daily level snapshots and an out-of-sample study of how price met them against controls", ...act("xgamma-prime") },
  { id: "xgamma-inst", label: "XGamma Institutional", module: "XGamma", description: "Modelled exposure across expiries with every sign scenario side by side, roll-off by expiry, strike totals across expiries, and your own positions' Greeks (known sign) beside the modelled market (checked against QuantLib)", ...act("xgamma-inst") },
];

/** A drawing tool slot: active when the drawing engine has registered `tool`. */
export type ToolSlot = { tool: string; label: string; package: string };
export type DrawingGroup = { id: string; label: string; module: ModuleName; tools: ToolSlot[]; reason?: string };

const t = (tool: string, label: string, pkg: string): ToolSlot => ({ tool, label, package: pkg });

/** The 24 drawing toolbar groups (B.02.7). Tools not yet registered render as planned. */
export const DRAWING_GROUPS: DrawingGroup[] = [
  { id: "cursor", label: "Cursor tools", module: "XDraw", tools: [t("cursor", "Cursor (select and move)", "existing")] },
  {
    id: "trendlines", label: "Trendlines", module: "XDraw",
    tools: [
      t("trendline", "Trend line", "existing"), t("ray", "Ray", "existing"), t("info-line", "Information line", "B.04"), t("extended-line", "Extended line", "B.04"),
      t("trend-angle", "Trend angle", "B.04"), t("horizontal-line", "Horizontal line", "existing"), t("horizontal-ray", "Horizontal ray", "B.04"),
      t("vertical-line", "Vertical line", "B.04"), t("cross-line", "Cross line", "B.04"), t("arrow", "Directional arrow line", "B.04"),
      t("price-zone", "Support / resistance / supply / demand zone", "B.04"),
      // Automatic and intelligent trend tools (B.04 #11–30): run at the last completed bar, never on future bars.
      t("auto-swing-trendline", "Auto: swing trendline", "B.04"), t("auto-support-zone", "Auto: support zones", "B.04"), t("auto-resistance-zone", "Auto: resistance zones", "B.04"),
      t("auto-supply-zone", "Auto: supply zones", "B.04"), t("auto-demand-zone", "Auto: demand zones", "B.04"), t("auto-multi-touch", "Auto: multi-touch trendline", "B.04"),
      t("auto-breakout", "Auto: breakout trendline", "B.04"), t("auto-atr-trendline", "Auto: ATR-adjusted trendline", "B.04"), t("auto-mtf-trendline", "Auto: multi-timeframe trendline", "B.04"),
      t("auto-volume-trendline", "Auto: volume-weighted trendline", "B.04"), t("auto-oi-trendline", "Auto: OI-confirmed trendline", "B.04"), t("auto-vwap-trendline", "Auto: VWAP-aligned trendline", "B.04"),
      t("auto-regression-trendline", "Auto: regression trendline", "B.04"), t("auto-quantile-trendline", "Auto: quantile trendline", "B.04"), t("auto-adaptive-trendline", "Auto: adaptive trendline", "B.04"),
      t("auto-trend-strength", "Auto: trend strength overlay", "B.04"), t("auto-trend-exhaustion", "Auto: trend exhaustion overlay", "B.04"),
      t("auto-liquidity-trendline", "Auto: liquidity-confirmed trendline", "B.40"), t("auto-orderflow-trendline", "Auto: order-flow-confirmed trendline", "B.50"), t("auto-gamma-trendline", "Auto: gamma-confluence trendline", "B.42"),
    ],
  },
  {
    id: "channels", label: "Channels", module: "XDraw",
    tools: [
      t("parallel-channel", "Parallel channel", "existing"), t("regression-channel", "Regression trend channel", "existing"), t("flat-channel", "Flat top/bottom channel", "B.05"), t("disjoint-channel", "Disjoint channel", "B.05"),
      // Anchored analytical channels: the band is computed from the bars between the two anchors only.
      t("atr-channel", "ATR channel", "B.05"), t("stdev-channel", "Standard deviation channel", "B.05"), t("quantile-channel", "Quantile regression channel", "B.05"),
      t("adaptive-channel", "Adaptive trend channel", "B.05"), t("volume-channel", "Volume-weighted channel", "B.05"), t("vwap-channel", "VWAP deviation channel", "B.05"),
      t("keltner-channel", "Keltner channel drawing", "B.05"), t("donchian-channel", "Donchian range drawing", "B.05"), t("volatility-channel", "Volatility-adjusted channel", "B.05"),
      // Automatic channels (B.05 #10, #15–18).
      t("auto-oi-channel", "Auto: OI-confirmed channel", "B.05"), t("auto-mtf-channel", "Auto: multi-timeframe channel", "B.05"),
      t("auto-liquidity-channel", "Auto: liquidity channel", "B.40"), t("auto-orderflow-channel", "Auto: order-flow-confirmed channel", "B.50"), t("auto-gamma-channel", "Auto: gamma-confluence channel", "B.42"),
    ],
  },
  {
    id: "fibonacci", label: "Fibonacci", module: "XDraw",
    tools: [
      t("fib-retracement", "Fibonacci retracement", "existing"), t("fib-extension", "Trend-based Fibonacci extension", "existing"), t("fib-channel", "Fibonacci channel", "existing"),
      t("fib-timezones", "Fibonacci time zone", "existing"), t("fib-fan", "Fibonacci speed resistance fan", "existing"), t("fib-trend-time", "Trend-based Fibonacci time", "B.06"),
      t("fib-circles", "Fibonacci circles", "B.06"), t("fib-spiral", "Fibonacci spiral", "B.06"), t("fib-arcs", "Fibonacci speed resistance arcs", "B.06"), t("fib-wedge", "Fibonacci wedge", "B.06"),
      t("fib-pitchfan", "Pitchfan", "B.06"),
      // Automatic Fibonacci and confluence tools (B.06 #12–22).
      t("auto-fib-retracement", "Auto: Fibonacci retracement", "B.06"), t("auto-fib-extension", "Auto: Fibonacci extension", "B.06"), t("auto-fib-mtf", "Auto: multi-timeframe Fibonacci confluence", "B.06"),
      t("auto-fib-cluster", "Auto: Fibonacci cluster zones", "B.06"), t("auto-fib-volume", "Auto: volume-confirmed Fibonacci zones", "B.06"), t("auto-fib-oi", "Auto: OI-confirmed Fibonacci zones", "B.06"),
      t("auto-fib-vwap", "Auto: VWAP–Fibonacci confluence", "B.06"), t("auto-fib-liquidity", "Auto: liquidity–Fibonacci confluence", "B.40"), t("auto-fib-gamma", "Auto: gamma–Fibonacci confluence", "B.42"),
      t("auto-fib-stats", "Auto: Fibonacci outcome statistics", "B.06"), t("auto-fib-lifecycle", "Auto: Fibonacci zone lifecycle", "B.06"),
    ],
  },
  {
    id: "pitchfork", label: "Pitchfork", module: "XDraw",
    tools: [
      t("pitchfork", "Andrews pitchfork", "existing"), t("schiff-pitchfork", "Schiff pitchfork", "B.07"), t("modified-schiff-pitchfork", "Modified Schiff pitchfork", "B.07"), t("inside-pitchfork", "Inside pitchfork", "B.07"),
      // Automatic pitchfork tools (B.07 #5–12).
      t("auto-pitchfork", "Auto: pitchfork", "B.07"), t("auto-pitchfork-multi", "Auto: multi-level pitchfork", "B.07"), t("auto-pitchfork-volume", "Auto: volume-confirmed pitchfork", "B.07"),
      t("auto-pitchfork-oi", "Auto: OI-confirmed pitchfork", "B.07"), t("auto-pitchfork-mtf", "Auto: multi-timeframe pitchfork", "B.07"), t("auto-pitchfork-volatility", "Auto: volatility-adjusted pitchfork", "B.07"),
      t("auto-pitchfork-liquidity", "Auto: liquidity-confirmed pitchfork", "B.40"), t("auto-pitchfork-stats", "Auto: median-line statistics", "B.07"),
    ],
  },
  {
    id: "gann", label: "Gann", module: "XDraw",
    tools: [
      t("gann-box", "Gann box", "B.07"), t("gann-square-fixed", "Gann square fixed", "B.07"), t("gann-square", "Gann square", "B.07"), t("gann-fan", "Gann fan", "B.07"), t("gann-grid", "Gann grid", "B.07"),
      t("gann-time-projection", "Gann time projection", "B.07"), t("gann-price-projection", "Gann price projection", "B.07"), t("gann-square-of-nine", "Gann Square of Nine", "B.07"),
      // Automatic Gann tools (B.07 #8, 9, 11, 12).
      t("auto-gann-confluence", "Auto: Gann angle confluence", "B.07"), t("auto-gann-matrix", "Auto: Gann time–price matrix", "B.07"), t("auto-gann-mtf", "Auto: multi-timeframe Gann", "B.07"), t("auto-gann-fib", "Auto: Gann–Fibonacci confluence", "B.07"),
    ],
  },
  {
    id: "patterns", label: "Patterns", module: "XPattern",
    tools: [
      t("xabcd", "XABCD pattern", "B.08"), t("cypher", "Cypher pattern", "B.08"), t("abcd", "ABCD pattern", "B.08"), t("three-drives", "Three drives pattern", "B.08"),
      t("head-shoulders", "Head and shoulders", "B.08"), t("triangle-pattern", "Triangle pattern", "B.08"),
    ],
  },
  {
    id: "elliott", label: "Elliott Waves", module: "XDraw",
    tools: [
      t("elliott-impulse", "Elliott impulse wave", "B.09"), t("elliott-correction", "Elliott correction wave (ABC)", "B.09"), t("elliott-triangle", "Elliott triangle wave (ABCDE)", "B.09"),
      t("elliott-double-combo", "Elliott double combination (WXY)", "B.09"), t("elliott-triple-combo", "Elliott triple combination (WXYXZ)", "B.09"),
    ],
  },
  {
    id: "cycles", label: "Cycles", module: "XDraw",
    tools: [t("cyclic-lines", "Cyclic lines", "B.09"), t("time-cycles", "Time cycles", "B.09"), t("sine-line", "Sine line", "B.09"), t("auto-dominant-cycle", "Auto: dominant cycle (significance-tested)", "B.09")],
  },
  {
    id: "forecasting", label: "Forecasting", module: "XForecast",
    tools: [t("forecast", "Forecast", "B.10"), t("volatility-cone", "Volatility cone", "B.10"), t("auto-volatility-cone", "Auto: XForecast volatility cone (coverage-tested)", "B.10")],
  },
  {
    id: "projections", label: "Projections", module: "XForecast",
    tools: [t("projection", "Projection", "B.10"), t("bar-pattern", "Bar pattern (hypothetical copy)", "B.10"), t("scenario-path", "Scenario path (hypothetical)", "B.10")],
  },
  {
    id: "volume-tools", label: "Volume-based tools", module: "XVolume",
    tools: [t("anchored-vwap", "Anchored VWAP", "B.11"), t("fixed-range-profile", "Fixed range volume profile", "B.11"), t("anchored-profile", "Anchored volume profile", "B.11")],
  },
  { id: "oi-tools", label: "Open Interest tools", module: "XInterest", tools: [t("oi-profile", "Anchored OI profile", "B.46")], reason: "A drawable OI profile needs per-contract OI history, and only the latest session of each contract is stored (checked again in B.46); the latest-session strike OI profile is an XInterest overlay (B.24)" },
  { id: "order-flow-tools", label: "Order Flow tools", module: "XFlow", tools: [t("footprint-range", "Footprint range", "B.50")], reason: DATA_N },
  { id: "liquidity-tools", label: "Liquidity tools", module: "XLiquidity", tools: [t("liquidity-zone", "Liquidity zone", "B.40")], reason: DATA_DEPTH },
  { id: "gamma-tools", label: "Gamma Exposure tools", module: "XGamma", tools: [t("gamma-level", "Gamma exposure level (pins the modelled walls and flip)", "B.44")], reason: DATA_GEX },
  { id: "position", label: "Position and risk tools", module: "XRisk", tools: [t("long-position", "Long position", "B.03"), t("short-position", "Short position", "B.03")] },
  { id: "measurement", label: "Measurement tools", module: "XDraw", tools: [t("price-range", "Price range", "B.03"), t("date-range", "Date range", "B.03"), t("date-price-range", "Date and price range", "B.03")] },
  { id: "shapes", label: "Geometric shapes", module: "XDraw", tools: [t("rectangle", "Rectangle", "existing"), t("ellipse", "Ellipse", "B.03"), t("triangle", "Triangle", "B.03"), t("polygon", "Polygon", "B.03"),
    t("rotated-rectangle", "Rotated rectangle", "B.13"), t("circle", "Circle", "B.13"), t("polyline", "Polyline", "B.13"), t("path", "Path", "B.13"), t("arc", "Arc", "B.13"), t("curve", "Curve", "B.13"), t("double-curve", "Double curve", "B.13")] },
  { id: "brushes", label: "Brushes", module: "XDraw", tools: [t("brush", "Brush", "B.13"), t("highlighter", "Highlighter", "B.13")] },
  { id: "arrows", label: "Arrows", module: "XDraw", tools: [t("arrow-marker", "Arrow marker", "B.13"), t("arrow-up", "Arrow mark up", "B.13"), t("arrow-down", "Arrow mark down", "B.13")] },
  { id: "annotations", label: "Annotations", module: "XDraw", tools: [t("text", "Text", "B.03"), t("price-label", "Price label", "B.03"), t("callout", "Callout", "B.03"), t("note", "Note", "B.14"), t("price-note", "Price note", "B.14"), t("comment", "Comment", "B.14"), t("signpost", "Signpost", "B.14"), t("flag", "Flag mark", "B.14")] },
  { id: "icons", label: "Icons and emojis", module: "XDraw", tools: [t("icon", "Icon", "B.14"), t("emoji", "Emoji", "B.14")] },
  { id: "ai", label: "AI Smart Drawings", module: "XChart AI", tools: [t("ai-drawing", "AI smart drawing tool (point-and-ask)", "4.1G-O")], reason: "AI drawings are generated, not drawn by hand: AI Analysis → Multi-AI Consensus adds each provider's grounded declarative drawings as ordinary editable drawings (B.29)" },
];

/** Controls below the drawing groups (B.02.7). */
export const DRAWING_CONTROLS = [
  { id: "magnet", label: "Magnet mode", shortcut: "M" },
  { id: "stay", label: "Stay in drawing mode", shortcut: "S" },
  { id: "zoom-in", label: "Zoom in", shortcut: "+" },
  { id: "zoom-out", label: "Zoom out", shortcut: "-" },
  { id: "box-zoom", label: "Box zoom (drag a rectangle; Esc cancels)", shortcut: "" },
  { id: "reset-zoom", label: "Reset zoom", shortcut: "R" },
  { id: "lock-all", label: "Lock all drawings", shortcut: "" },
  { id: "hide-all", label: "Hide all drawings", shortcut: "" },
  { id: "undo", label: "Undo", shortcut: "Ctrl+Z" },
  { id: "redo", label: "Redo", shortcut: "Ctrl+Y" },
  { id: "delete", label: "Delete selected drawing", shortcut: "Del" },
  { id: "delete-all", label: "Delete all drawings", shortcut: "" },
  { id: "object-tree", label: "Object tree", shortcut: "" },
] as const;

/** Keyboard shortcuts for frequently used tools (Alt+key avoids clashing with typing and browser shortcuts). */
export const TOOL_SHORTCUTS: Record<string, string> = {
  cursor: "Escape", trendline: "Alt+T", "horizontal-line": "Alt+H", "vertical-line": "Alt+V", ray: "Alt+R", "fib-retracement": "Alt+F",
  rectangle: "Alt+B", "parallel-channel": "Alt+C", pitchfork: "Alt+P", text: "Alt+X", "price-range": "Alt+M", "cross-line": "Alt+L",
};

/** Quick analytical toolbar (B.02.8): an entry is active only when its backing tool/overlay is registered. */
export type QuickItem = { id: string; label: string; module: ModuleName; backing: string; package: string; reason: string };
const q = (id: string, label: string, module: ModuleName, backing: string, pkg: string, reason: string): QuickItem => ({ id, label, module, backing, package: pkg, reason });
export const QUICK_TOOLBAR: QuickItem[] = [
  q("footprint", "Footprint", "XFlow", "overlay:footprint", "B.34", DATA_N),
  q("bid-ask", "Bid/Ask", "XFlow", "overlay:bid-ask", "B.34", DATA_N),
  q("delta", "Delta", "XFlow", "overlay:delta", "B.35", DATA_N),
  q("cvd", "Cumulative Delta", "XFlow", "overlay:cvd", "B.35", DATA_N),
  q("vp-daily", "Daily Volume Profile", "XVolume", "overlay:vp-daily", "B.23", "Volume-at-price overlay engine"),
  q("vp-weekly", "Weekly Volume Profile", "XVolume", "overlay:vp-weekly", "B.23", "Volume-at-price overlay engine"),
  q("vp-monthly", "Monthly Volume Profile", "XVolume", "overlay:vp-monthly", "B.23", "Volume-at-price overlay engine"),
  q("vp-session", "Session Profile", "XVolume", "overlay:vp-session", "B.23", "Needs intraday NSE bars"),
  q("vp-composite", "Composite Profile", "XVolume", "overlay:vp-composite", "B.46", "Volume-at-price overlay engine"),
  q("avwap", "Anchored VWAP", "XVolume", "tool:anchored-vwap", "B.11", "Anchored VWAP drawing tool"),
  q("oi", "OI", "XInterest", "overlay:oi", "B.24", "Daily futures OI pane"),
  q("oi-change", "OI Change", "XInterest", "overlay:oi-change", "B.24", "Daily futures OI change pane"),
  q("gex", "GEX", "XGamma", "overlay:gex", "B.42", DATA_GEX),
  q("dex", "DEX", "XGamma", "overlay:dex", "B.43", DATA_GEX),
  q("big-trades", "Big Trades", "XTrade Intelligence", "overlay:big-trades", "B.38", DATA_N),
  q("absorption", "Absorption", "XFlow", "overlay:absorption", "B.36", DATA_N),
  q("imbalance", "Imbalance", "XFlow", "overlay:imbalance", "B.36", DATA_N),
  q("liquidity", "Liquidity", "XLiquidity", "overlay:liquidity", "B.40", DATA_DEPTH),
  q("dom", "DOM", "XLiquidity", "overlay:dom", "B.39", DATA_DEPTH),
  q("xframe", "XFrame", "XFrame", "overlay:xframe", "B.52", "XFrame engine"),
  q("xsmartzones", "XSmart Zones", "XSmart Zones", "overlay:xsmartzones", "B.57", "XSmart Zones engine"),
  q("xfreeze", "XFreeze", "XFreeze", "overlay:xfreeze", "B.66", "XFreeze snapshot engine"),
];

/** Right-side panel sections (B.02.9). */
export const RIGHT_PANEL: MenuItem[] = [
  { id: "watchlist", label: "Watchlist", ...link("/watchlists") },
  { id: "instrument", label: "Instrument details", ...act("instrument-info") },
  { id: "technical-summary", label: "Technical summary", ...planned("B.22", "Signal summary across the library (Strategy Tester)") },
  { id: "strategy-signals", label: "Strategy signals", ...act("strategy-run") },
  { id: "pattern-detection", label: "Pattern detection", ...act("chart-pattern-markers") },
  { id: "advanced-studies", label: "Advanced Studies", ...planned("B.52–B.58", "Study engines") },
  { id: "radar", label: "XMarket Radar", ...planned("B.54", "Radar engine") },
  { id: "volume", label: "Volume Intelligence", ...act("xvolume") },
  { id: "oi", label: "Open Interest Intelligence", ...act("xinterest") },
  { id: "order-flow", label: "Order Flow Intelligence", ...planned("B.50", DATA_N) },
  { id: "dom", label: "Depth of Market", ...act("dom") },
  { id: "tape", label: "Time and Sales", ...act("tape") },
  { id: "liquidity", label: "Liquidity Intelligence", ...act("heatmap") },
  { id: "gamma", label: "Gamma Exposure", ...act("gex") },
  { id: "futures", label: "Futures confirmation", ...link("/derivatives") },
  { id: "optionvision", label: "OptionVision AI", ...act("optionvision") },
  { id: "consensus", label: "Multi-AI Consensus", ...act("consensus") },
  { id: "alerts", label: "Alerts", ...link("/ai-intelligence/monitor") },
  { id: "object-tree", label: "Object tree", status: "active" },
  { id: "properties", label: "Drawing properties", status: "active" },
  { id: "data-window", label: "Data window", status: "active" },
  { id: "research-history", label: "Research history", ...planned("4.1G-O", "Saved AI research context (readings are already recorded in the analysis audit log)") },
];

/** Bottom workspace tabs (B.02.10). Existing features link to their routes (no duplicate routes). */
export const BOTTOM_PANEL: MenuItem[] = [
  { id: "tester", label: "Strategy Tester", ...act("strategy-tester") },
  { id: "builder", label: "Strategy Builder", ...act("strategy-builder") },
  { id: "pattern-builder", label: "Pattern Builder", ...act("pattern-builder") },
  { id: "pattern-backtester", label: "Pattern Backtester", ...act("pattern-backtester") },
  { id: "optimizer", label: "Strategy Optimizer", ...act("strategy-tester") },
  { id: "journal", label: "Trade Journal", ...act("trade-journal") },
  { id: "paper", label: "Paper Trading", ...link("/ai-intelligence/paper") },
  { id: "portfolio-risk", label: "Portfolio Risk", ...act("portfolio-risk") },
  { id: "volume-oi", label: "Volume and OI Analytics", ...act("volume-oi") },
  { id: "order-flow", label: "Order Flow Analytics", ...planned("B.50", DATA_N) },
  { id: "tape", label: "Time and Sales", ...act("tape") },
  { id: "risk-sim", label: "Risk Simulator", ...act("xrisk") },
  { id: "replay", label: "Bar Replay", ...act("replay") },
  { id: "ai", label: "AI Analysis", ...act("tradevision") },
  { id: "reports", label: "Research Reports", ...planned("4.1G-O", "AI research reports") },
];

/** Layout presets (B.02.11): operational presets carry a configuration; the rest are planned. */
export type PresetConfig = { indicators: { id: string; params: Record<string, number> }[]; style: "candles" | "heikin" | "bars" | "line" | "area" };
export type LayoutPreset = { id: string; label: string; config?: PresetConfig } & Availability;
export const LAYOUT_PRESETS: LayoutPreset[] = [
  { id: "standard", label: "Standard Technical Analysis", status: "active", config: { style: "candles", indicators: [{ id: "ema", params: { length: 20 } }, { id: "ema", params: { length: 50 } }, { id: "volume", params: { length: 20 } }, { id: "rsi", params: { length: 14 } }] } },
  { id: "intraday", label: "Intraday Trading", ...planned("B.32", "NSE intraday bars are not stored (Dhan intraday integration pending)") },
  { id: "swing", label: "Swing Trading", status: "active", config: { style: "candles", indicators: [{ id: "ema", params: { length: 20 } }, { id: "ema", params: { length: 50 } }, { id: "macd", params: { fast: 12, slow: 26, signal: 9 } }, { id: "rsi", params: { length: 14 } }] } },
  { id: "positional", label: "Positional Research", status: "active", config: { style: "candles", indicators: [{ id: "sma", params: { length: 50 } }, { id: "sma", params: { length: 200 } }, { id: "volume", params: { length: 20 } }] } },
  { id: "options", label: "Options Research", ...act("optionvision") },
  { id: "futures", label: "Futures Research", ...planned("B.33", "Basis and rollover need per-contract futures history; daily futures OI is in XInterest") },
  { id: "volume-profile", label: "Volume Profile", ...act("xvolume") },
  { id: "order-flow", label: "Order Flow", ...planned("B.50", DATA_N) },
  { id: "footprint", label: "Footprint", ...act("footprint") },
  { id: "liquidity", label: "Liquidity and DOM", ...act("dom") },
  { id: "gamma", label: "Gamma Exposure", ...act("gex") },
  { id: "mtf", label: "Multi-timeframe", ...act("mtf-preset") },
  { id: "strategy-dev", label: "Strategy Development", ...act("strategy-tester") },
  { id: "portfolio-risk", label: "Portfolio Risk", ...act("portfolio-risk") },
  { id: "custom", label: "Custom Workspace", ...act("workspace-templates") },
];

/** Status of a drawing slot given the tools the engine has registered. */
export function slotStatus(slot: ToolSlot, registered: ReadonlySet<string>): Availability {
  if (slot.tool === "cursor" || registered.has(slot.tool)) return { status: "active" };
  return planned(slot.package, "Not implemented yet");
}

/** Status of a quick-toolbar item given registered tools and operational overlays. */
export function quickStatus(item: QuickItem, registered: ReadonlySet<string>, overlays: ReadonlySet<string> = new Set()): Availability {
  const [kind, id] = item.backing.split(":");
  if ((kind === "tool" && registered.has(id)) || (kind === "overlay" && overlays.has(id))) return { status: "active" };
  return planned(item.package, item.reason);
}

/** Persisted quick-toolbar customisation: order and hidden ids, sanitised against the known items. */
export function sanitizeQuickPrefs(raw: unknown): { order: string[]; hidden: string[] } {
  const ids = QUICK_TOOLBAR.map((i) => i.id);
  const o = raw && typeof raw === "object" ? (raw as { order?: unknown; hidden?: unknown }) : {};
  const order = Array.isArray(o.order) ? o.order.filter((x): x is string => typeof x === "string" && ids.includes(x)) : [];
  for (const id of ids) if (!order.includes(id)) order.push(id);
  const hidden = Array.isArray(o.hidden) ? o.hidden.filter((x): x is string => typeof x === "string" && ids.includes(x)) : [];
  return { order: [...new Set(order)], hidden: [...new Set(hidden)] };
}
