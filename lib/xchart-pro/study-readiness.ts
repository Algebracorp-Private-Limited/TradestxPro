/**
 * Proprietary-study competitive assessment, component by component (Phase 4.1B package B.51).
 *
 * B.01.4 fixed the component list of the seven original studies (B.52–B.58), and B.31 recorded the public evidence
 * for the competitor features they answer. Milestones 7 and 8 (B.33–B.50) have since added order-flow, liquidity and
 * gamma engines. This module records, for every component the specification lists, what exists now:
 *  - `engine`: whether a tested TradestXPro engine already computes it ("existing"), needs extending ("extend"), or
 *    has to be written in the study package ("new"); `engines` names the file and export so tests can check them;
 *  - `data`: whether the data it needs is live in the platform ("live"), only in a trade file or depth recording the
 *    user loads ("file"), only as a labelled approximation ("approximate"), or not available at all ("blocked");
 *    `fields` are data-capability ids (B.32), so the claim is checked against that register.
 *
 * Rules this data follows (tested in tests/xchart-pro-study-readiness.test.ts):
 * - Every study is an ORIGINAL TradestXPro methodology. Nothing here describes, or claims to reproduce, how the
 *   competitor computes its studies; that behaviour is not public and was not accessed.
 * - Competitor names appear only in STUDY_ASSESSMENT_EVIDENCE. Component text uses TradestXPro terms only.
 * - Scores are documented additive scores, never probabilities; outcome statistics are frequencies with sample sizes.
 * - Modelled gamma is computed from public OI under a stated sign convention: it is not dealer positioning, and neither
 *   sign is read as bullish or bearish on its own.
 * - Data that comes only from a user-loaded file is never described as a live feed.
 */
import { ADVANCED_STUDIES } from "./workspace.ts";

export type EngineState = "existing" | "extend" | "new";
export type DataState = "live" | "file" | "approximate" | "blocked";
export type EngineRef = { path: string; exports: string[] };

export type StudyComponent = {
  id: string;
  /** Component name as listed in the B.01.4 specification. */
  name: string;
  engine: EngineState;
  engines: EngineRef[];
  data: DataState;
  /** data-capability.ts DATA_FIELDS ids the component needs. */
  fields: string[];
  /** What the study package still has to build, in one sentence. */
  work: string;
  /** For "file", "approximate" and "blocked": what limits it and what would lift the limit. */
  limit?: string;
};

export type StudyAssessment = {
  /** workspace.ts ADVANCED_STUDIES id. */
  study: string;
  name: string;
  package: string;
  /** competitive-audit.ts entry numbers this study answers. */
  audit: number[];
  purpose: string;
  components: StudyComponent[];
  /** Requirements that apply to every output of the study (from B.01.4). */
  requirements: string[];
  /** Suggested build order, as component ids. */
  buildOrder: string[];
  validation: string[];
  risks: string[];
};

/** When this assessment was made and what public evidence it rests on. */
export const STUDY_ASSESSMENT_EVIDENCE = {
  date: "2026-12-12",
  method:
    "Web-search summaries of the competitor's public help-centre and offers pages, refreshed for B.51. Direct fetches of the competitor's site are refused by the build environment's network policy (host not allowed), as in B.01 and B.31. No account, trial, premium area, download or software was used, and no competitor text, code or graphics are reused.",
  refreshed: [
    "The public help-centre article for the volume-tracking study (deepcharts.com/helpcenter/article/deep-v-tracker) still describes it in general terms only: an order-flow study that flags volume imbalances and price patterns, with an absorption and pressure component, a patterns module and alerts listed in the study. It publishes no formula, threshold or data rule.",
    "Searches on 2026-12-12 found no public help-centre article for the framing, reversal, radar, flow-momentum, zone or effort studies beyond the offers-page listing already recorded in B.31.",
  ],
  conclusion:
    "No proprietary methodology is publicly available for any of the seven studies. Each is therefore designed independently below from public, textbook market-microstructure and statistics methods, and is identified as an original TradestXPro methodology.",
} as const;

const E = (path: string, ...exports: string[]): EngineRef => ({ path, exports });

// Engine files reused below.
const XV = "lib/xchart-pro/analytics/xvolume.ts";
const VP = "lib/xchart-pro/analytics/volume-profile.ts";
const CP = "lib/xchart-pro/analytics/composite-profile.ts";
const FC = "lib/xchart-pro/analytics/forecast.ts";
const XI = "lib/xchart-pro/analytics/xinterest.ts";
const TR = "lib/xchart-pro/analytics/trend.ts";
const FIB = "lib/xchart-pro/analytics/fib.ts";
const CORE = "lib/xchart-pro/analytics/core.ts";
const CH = "lib/xchart-pro/analytics/channel.ts";
const TA = "lib/ta/indicators.ts";
const FP = "lib/xchart-pro/flow/footprint.ts";
const DL = "lib/xchart-pro/flow/delta.ts";
const AB = "lib/xchart-pro/flow/absorption.ts";
const BT = "lib/xchart-pro/flow/big-trades.ts";
const TP = "lib/xchart-pro/flow/tape.ts";
const OB = "lib/xchart-pro/liquidity/orderbook.ts";
const HM = "lib/xchart-pro/liquidity/heatmap.ts";
const SW = "lib/xchart-pro/liquidity/sweeps.ts";
const BK = "lib/xchart-pro/microstructure/book.ts";
const GX = "lib/xchart-pro/gamma/exposure.ts";
const GL = "lib/xchart-pro/gamma/levels.ts";
const OF = "lib/xchart-pro/strategy/order-flow.ts";
const SI = "lib/xchart-pro/strategy/indicators.ts";
const SCAN = "lib/intelligence/market-scan/fo.ts";
const JOBS = "lib/intelligence/market-scan/jobs.ts";
const ALERTS = "lib/xchart-pro/alerts.ts";
const CANDLES = "services/quant-engine/app/patterns/candlestick.py";

const BARS = ["equity-ohlcv", "index-ohlcv", "futures-ohlcv"];
const OI = ["oi", "historical-oi"];
const CHAIN = ["option-chain", "oi", "iv"];
const TRADES = ["trade-events", "aggressor", "ltq", "ltt"];
const BOOK = ["book-snapshots", "depth-5", "live-feed"];

const PROFILE_LIMIT =
  "Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events).";
const TRADE_LIMIT =
  "Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected.";
const BOOK_LIMIT =
  "Runs only on a depth recording (B.33 recorder, B.39/B.41 engines). Continuous depth needs the live feed, which nothing in the app starts yet (data-capability: live-feed); REST depth is a point-in-time snapshot.";
const MODELLED =
  "Modelled from public OI under a stated sign convention (B.42), with the sign-scenario band; not dealer positioning, and neither sign is bullish or bearish on its own.";

const c = (
  id: string, name: string, engine: EngineState, engines: EngineRef[], data: DataState, fields: string[], work: string, limit?: string,
): StudyComponent => ({ id, name, engine, engines, data, fields, work, ...(limit ? { limit } : {}) });

const COMMON_REQUIREMENTS = [
  "Uses bars up to and including the evaluated bar only; historical statistics are walk-forward.",
  "Emits B.03 analytical overlays: module, calculation version, formation and confirmation times, evidence, data quality, methodology, invalidation, lifecycle and expiry.",
  "A strength score is a documented additive score, never a probability.",
  "Approximations carry their label; missing data returns an unavailable state, never a filled value.",
];

/** The seven original studies of B.01.4, assessed component by component. */
export const STUDY_READINESS: StudyAssessment[] = [
  {
    study: "xframe", name: "XFrame Intelligence", package: "B.52", audit: [1],
    purpose: "Frames the current session against the previous session's value and states what happened historically under the same conditions.",
    components: [
      c("session-profile", "Session volume-profile distribution", "existing", [E(XV, "periodProfiles"), E(VP, "volumeProfile")], "approximate", BARS, "Expose the session profile as an XFrame overlay with its basis label.", PROFILE_LIMIT),
      c("poc", "Point of control", "existing", [E(VP, "volumeProfile")], "approximate", BARS, "Carry the POC per session into the frame record.", PROFILE_LIMIT),
      c("value-area", "VAH and VAL", "existing", [E(VP, "volumeProfile")], "approximate", BARS, "Carry VAH and VAL per session, with the value-area share used.", PROFILE_LIMIT),
      c("opening-location", "Opening location", "new", [E(XV, "periodProfiles")], "approximate", BARS, "Classify the open as above, in or below the previous session's value area, or beyond its range.", PROFILE_LIMIT),
      c("value-migration", "Value-area migration", "existing", [E(XV, "valueMigration")], "approximate", BARS, "Add the migration of each session against the previous one to the frame record.", PROFILE_LIMIT),
      c("acceptance-rejection", "Acceptance and rejection", "new", [E(VP, "volumeProfile")], "approximate", BARS, "Rule out acceptance as N closes or a time share beyond a level, and rejection as a probe that closes back inside.", PROFILE_LIMIT),
      c("directional-bias", "Statistical directional bias", "new", [E(FC, "wilson")], "approximate", BARS, "Tabulate next-session outcomes by opening location and migration, with sample size and Wilson interval.", PROFILE_LIMIT),
      c("bias-persistence", "Historical bias persistence", "new", [E(FC, "wilson")], "approximate", BARS, "Measure how often the bias sign repeats across sessions (lag-1 agreement with its interval).", PROFILE_LIMIT),
      c("conditional-ranges", "Conditional price ranges", "extend", [E(FC, "empiricalCone", "quantileSorted")], "live", BARS, "Condition the empirical cone on the frame state instead of on all sessions."),
      c("outcome-distributions", "Historical outcome distributions", "extend", [E(FC, "empiricalCone", "coneCoverage")], "live", BARS, "Report the outcome distribution per frame state with its out-of-sample coverage."),
      c("multi-session", "Multi-session framing", "existing", [E(CP, "compositeProfile")], "approximate", BARS, "Frame the session against composite (multi-session) value as well as the previous session.", PROFILE_LIMIT),
      c("multi-timeframe", "Multi-timeframe framing", "extend", [E(XV, "periodProfiles")], "approximate", BARS, "Combine session, week and month frames into one record and flag disagreements.", PROFILE_LIMIT),
      c("volatility-levels", "Volatility-adjusted levels", "extend", [E(TA, "atr"), E(CH, "windowAtr")], "live", BARS, "Offset frame levels by k·ATR known at the open."),
      c("scenario-projections", "Conditional scenario projections", "new", [E(FC, "empiricalCone")], "live", BARS, "Present each scenario as a conditional historical distribution with its sample size, never as a forecast."),
    ],
    requirements: COMMON_REQUIREMENTS,
    buildOrder: ["session-profile", "poc", "value-area", "opening-location", "value-migration", "acceptance-rejection", "directional-bias", "bias-persistence", "conditional-ranges", "outcome-distributions", "volatility-levels", "multi-session", "multi-timeframe", "scenario-projections"],
    validation: [
      "Synthetic sessions with a known profile give the expected POC, VAH and VAL.",
      "Prefix runs: the frame of session t is identical whether or not later sessions exist.",
      "Outcome tables are walk-forward; the minimum sample size is enforced and shown.",
    ],
    risks: ["The OHLCV profile is an approximation; on daily bars it is coarse, so intraday bars are the default where available.", "Small samples per frame state: tables hide cells below the minimum."],
  },
  {
    study: "xreversal", name: "XReversal Intelligence", package: "B.53", audit: [2],
    purpose: "Flags a potential reversal when independent evidence agrees, confirms or invalidates it later, and reports what happened after similar formations.",
    components: [
      c("large-trades", "Large trade events", "existing", [E(BT, "bigTrades", "aggregateTrades")], "file", TRADES, "Use big-trade events as one reversal component when a trades file is loaded.", TRADE_LIMIT),
      c("absorption", "Absorption", "existing", [E(AB, "flowEvents")], "file", TRADES, "Use footprint absorption events as one component.", TRADE_LIMIT),
      c("delta-divergence", "Delta divergence", "existing", [E(DL, "deltaSeries")], "file", TRADES, "Use bar and CVD divergences as one component.", TRADE_LIMIT),
      c("volume-exhaustion", "Volume exhaustion", "existing", [E(XV, "volumeEvents"), E(TR, "trendExhaustion")], "live", BARS, "Combine climactic volume with range contraction into one exhaustion component."),
      c("failed-breakout", "Failed breakout", "existing", [E(SW, "stopRunSweeps")], "live", BARS, "Use confirmed sweeps (trade beyond an extreme, close back inside) as the failed-breakout component."),
      c("oi-reversal", "OI reversal", "existing", [E(XI, "oiEvents", "priceOiDays")], "live", OI, "Use price-OI quadrant changes on F&O instruments as one component (daily)."),
      c("liquidity-withdrawal", "Liquidity withdrawal", "existing", [E(OB, "analyzeOrderBook")], "file", BOOK, "Use withdrawal events near the extreme as one component when a depth recording is loaded.", BOOK_LIMIT),
      c("candlestick-confirmation", "Candlestick confirmation", "existing", [E(CANDLES, "detect")], "live", BARS, "Accept a reversal candlestick on or after the formation bar as the confirmation component."),
      c("gamma-concentration", "Gamma concentration", "existing", [E(GX, "gammaExposure"), E(GL, "gammaLevels")], "live", CHAIN, "Mark when the formation sits at a modelled gamma wall.", MODELLED),
      c("formation", "Reversal formation", "new", [], "live", BARS, "FORMING when at least two de-duplicated independent components agree on the same bar window."),
      c("confirmation", "Reversal confirmation", "new", [], "live", BARS, "CONFIRMED on a later bar that closes beyond the formation's trigger level."),
      c("invalidation", "Invalidation", "new", [], "live", BARS, "INVALIDATED beyond the formation extreme; EXPIRED after the time limit."),
      c("targets", "Conditional targets", "extend", [E(XV, "periodProfiles"), E(TR, "srZones")], "live", BARS, "Use the prior swing and value-area edges as targets, with historical hit frequencies."),
    ],
    requirements: [...COMMON_REQUIREMENTS, "Each component carries its own availability flag; unavailable components are listed, not counted."],
    buildOrder: ["volume-exhaustion", "failed-breakout", "candlestick-confirmation", "oi-reversal", "formation", "confirmation", "invalidation", "targets", "gamma-concentration", "absorption", "delta-divergence", "large-trades", "liquidity-withdrawal"],
    validation: [
      "Correlated components (e.g. exhaustion and absorption on the same bar) are de-duplicated before counting.",
      "Event study of formations with walk-forward splits; outcomes are frequencies with sample sizes.",
      "Prefix causality: a formation is never added to or removed from the past when later bars arrive.",
    ],
    risks: ["Without a trade feed three components run only on loaded files.", "Many components on the same bar overstate agreement if de-duplication is wrong."],
  },
  {
    study: "xradar", name: "XMarket Radar", package: "B.54", audit: [3],
    purpose: "Scores many instruments on the same features, ranks them against each other and their own history, and lists where the features disagree.",
    components: [
      c("buying-pressure", "Buying pressure", "new", [], "live", BARS, "Close-location value × volume, summed over the window."),
      c("selling-pressure", "Selling pressure", "new", [], "live", BARS, "The mirror of buying pressure, reported separately rather than netted."),
      c("relative-volume", "Relative volume", "existing", [E(XV, "relativeVolume")], "live", BARS, "Add relative volume to the radar feature vector."),
      c("oi-expansion", "OI expansion", "existing", [E(XI, "priceOiDays")], "live", OI, "Flag OI rising with its price-direction quadrant."),
      c("oi-contraction", "OI contraction", "existing", [E(XI, "priceOiDays")], "live", OI, "Flag OI falling with its price-direction quadrant."),
      c("liquidity-strength", "Liquidity strength", "extend", [E(BK, "bookMetrics")], "live", ["depth-5", "bid-ask"], "Spread and top-of-book depth from the REST depth snapshot taken during the scan.", "A point-in-time REST snapshot, not continuous depth."),
      c("trend-strength", "Trend strength", "existing", [E(TR, "trendStrength")], "live", BARS, "Add the regression-based trend strength to the feature vector."),
      c("volatility-regime", "Volatility regime", "extend", [E(TA, "stdev"), E(XI, "percentileRank")], "live", BARS, "Rank EWMA volatility against the instrument's own past."),
      c("gamma-concentration", "Gamma concentration", "existing", [E(GX, "gammaExposure")], "live", CHAIN, "Share of modelled gamma in the largest strikes, for instruments with an option chain.", MODELLED),
      c("abnormal-activity", "Abnormal activity", "existing", [E(XV, "volumeEvents"), E(XI, "oiEvents")], "live", [...BARS, ...OI], "Robust z-scores of volume and OI as the abnormal-activity feature."),
      c("cross-ranking", "Cross-instrument ranking", "extend", [E(SCAN, "evaluateFoSymbol"), E(JOBS, "createScan")], "live", BARS, "Rank instruments per feature inside the existing batched market-scan jobs."),
      c("percentile-ranking", "Historical percentile ranking", "existing", [E(XI, "percentileRank")], "live", BARS, "Rank each feature against the instrument's own history (past only)."),
      c("conflict-detection", "Signal conflict detection", "new", [], "live", BARS, "List the features that disagree in direction for each instrument."),
      c("market-alerts", "Market-wide alerts", "extend", [E(ALERTS, "evaluateAlert")], "live", BARS, "Raise an alert when an instrument crosses a feature percentile, through the existing alert path."),
    ],
    requirements: [...COMMON_REQUIREMENTS, "Ranks are relative to the scanned universe and the instrument's own past; they are not forecasts."],
    buildOrder: ["relative-volume", "trend-strength", "buying-pressure", "selling-pressure", "oi-expansion", "oi-contraction", "abnormal-activity", "volatility-regime", "percentile-ranking", "cross-ranking", "conflict-detection", "gamma-concentration", "liquidity-strength", "market-alerts"],
    validation: [
      "Feature values for one instrument are the same inside and outside the radar.",
      "Ranks use the same bar time for every instrument; stale instruments are excluded and listed.",
      "Scan budget and rate limits of the existing market-scan jobs are respected.",
    ],
    risks: ["Broker rate limits bound how many instruments a scan can refresh.", "Gamma and OI features exist only for F&O instruments."],
  },
  {
    study: "xvtracker", name: "XVolume Tracker", package: "B.55", audit: [4, 12],
    purpose: "Tracks significant volume zones through their life: where they form, whether they persist, move, get tested and stop holding.",
    components: [
      c("clusters", "Significant volume clusters", "existing", [E(CP, "volumeNodes")], "approximate", BARS, "Keep high-volume nodes above the session's 90th percentile as clusters.", PROFILE_LIMIT),
      c("persistent-zones", "Persistent zones", "new", [E(CP, "volumeNodes")], "approximate", BARS, "Merge clusters that overlap across N sessions into one zone.", PROFILE_LIMIT),
      c("migration", "Migration", "existing", [E(XV, "valueMigration")], "approximate", BARS, "Track cluster-centre drift across sessions.", PROFILE_LIMIT),
      c("imbalance", "Imbalance", "existing", [E(FP, "footprintFromTrades")], "file", TRADES, "Attach footprint diagonal imbalances inside a zone when a trades file is loaded.", TRADE_LIMIT),
      c("accumulation", "Accumulation", "new", [E(CP, "volumeNodes")], "approximate", BARS, "Rising zone volume while the price range contracts.", PROFILE_LIMIT),
      c("exhaustion", "Exhaustion", "extend", [E(XV, "volumeEvents")], "approximate", BARS, "A climactic zone session followed by fading volume.", PROFILE_LIMIT),
      c("untested-poc", "Untested POC", "existing", [E(XV, "pocTests")], "approximate", BARS, "Show prior POCs not traded since, with their age.", PROFILE_LIMIT),
      c("lifecycle", "Zone lifecycle", "new", [], "approximate", BARS, "FORMING → CONFIRMED → TESTED → WEAKENED → INVALIDATED, each with its time.", PROFILE_LIMIT),
      c("mtf-clusters", "Multi-timeframe clusters", "extend", [E(CP, "compositeProfile")], "approximate", BARS, "Find clusters on composite profiles and mark zones present on several.", PROFILE_LIMIT),
      c("oi-confirmed", "OI-confirmed zones", "extend", [E(XI, "alignOi")], "approximate", [...BARS, ...OI], "Mark zones where OI rose while price traded in them (daily, F&O).", PROFILE_LIMIT),
    ],
    requirements: COMMON_REQUIREMENTS,
    buildOrder: ["clusters", "untested-poc", "migration", "persistent-zones", "lifecycle", "accumulation", "exhaustion", "mtf-clusters", "oi-confirmed", "imbalance"],
    validation: [
      "Synthetic sessions with planted clusters are found at the planted prices.",
      "Lifecycle transitions are monotone in time and never rewritten by later bars.",
      "Zone test outcomes are walk-forward frequencies with sample sizes.",
    ],
    risks: ["Zones from the approximate profile are wider than true volume-at-price; the label stays on every zone."],
  },
  {
    study: "xflowmom", name: "XFlow Momentum", package: "B.56", audit: [5],
    purpose: "Measures how fast and how persistently aggressive flow arrives, what it moves, and when that momentum fades.",
    components: [
      c("arrival-rate", "Trade arrival rate", "extend", [E(TP, "tapeFromTrades")], "file", TRADES, "Prints per second over a rolling window.", TRADE_LIMIT),
      c("aggressive-buy", "Aggressive buy volume", "existing", [E(FP, "footprintFromTrades")], "file", TRADES, "Expose buy-aggressor volume per window.", TRADE_LIMIT),
      c("aggressive-sell", "Aggressive sell volume", "existing", [E(FP, "footprintFromTrades")], "file", TRADES, "Expose sell-aggressor volume per window.", TRADE_LIMIT),
      c("delta-velocity", "Delta velocity", "extend", [E(DL, "deltaSeries")], "file", TRADES, "First difference of CVD per unit time.", TRADE_LIMIT),
      c("delta-acceleration", "Delta acceleration", "extend", [E(DL, "deltaSeries")], "file", TRADES, "Second difference of CVD per unit time.", TRADE_LIMIT),
      c("price-impact", "Price impact", "new", [], "file", TRADES, "Price change per unit of signed volume over the window.", TRADE_LIMIT),
      c("persistence", "Flow persistence", "new", [], "file", TRADES, "Share of consecutive windows with the same delta sign.", TRADE_LIMIT),
      c("reversal", "Flow reversal", "extend", [E(DL, "deltaSeries")], "file", TRADES, "A sign change of delta velocity after a persistent run.", TRADE_LIMIT),
      c("spread-expansion", "Spread expansion", "extend", [E(BK, "bookMetrics")], "file", BOOK, "Spread against its rolling median in the depth recording.", BOOK_LIMIT),
      c("liquidity-withdrawal", "Liquidity withdrawal", "existing", [E(OB, "analyzeOrderBook")], "file", BOOK, "Use withdrawal events as a momentum context flag.", BOOK_LIMIT),
      c("short-volatility", "Short-term volatility", "new", [], "file", TRADES, "Realised volatility of trade prices over seconds-scale windows.", TRADE_LIMIT),
      c("entry-exit", "Conditional entry and exit", "extend", [E(OF, "runFlowStrategy")], "file", TRADES, "Express entries and exits as order-flow strategy rules, backtested with B.48 costs.", TRADE_LIMIT),
      c("time-invalidation", "Time-based invalidation", "new", [], "file", TRADES, "A momentum state expires after a set time without follow-through.", TRADE_LIMIT),
    ],
    requirements: [...COMMON_REQUIREMENTS, "Cumulative-volume changes are never used as a substitute for identified trades."],
    buildOrder: ["aggressive-buy", "aggressive-sell", "arrival-rate", "delta-velocity", "delta-acceleration", "persistence", "reversal", "price-impact", "short-volatility", "time-invalidation", "entry-exit", "spread-expansion", "liquidity-withdrawal"],
    validation: [
      "Synthetic trade files with a planted burst give the expected rate, velocity and impact.",
      "Results on an approximate footprint keep the snapshot-approximation label.",
      "Prefix causality on trade files, as in the B.50 acceptance suite.",
    ],
    risks: ["Every component needs trade-level data; until a feed is connected the study runs on loaded files only."],
  },
  {
    study: "xsmartzones", name: "XSmart Zones", package: "B.57", audit: [6],
    purpose: "Merges price zones from independent sources into one set, each zone stating where it came from, how strong it is and what ends it.",
    components: [
      c("market-structure", "Market structure", "existing", [E(CORE, "pivots"), E(FIB, "zigzag")], "live", BARS, "Swing pivots as structure zones."),
      c("supply-demand", "Supply and demand", "existing", [E(TR, "supplyDemandZones")], "live", BARS, "Base-and-departure zones as a factor."),
      c("volume-profile", "Volume profile", "existing", [E(VP, "volumeProfile")], "approximate", BARS, "Value-area edges and POC as a factor.", PROFILE_LIMIT),
      c("order-flow-imbalance", "Order-flow imbalance", "existing", [E(FP, "footprintFromTrades")], "file", TRADES, "Stacked imbalances as a factor when a trades file is loaded.", TRADE_LIMIT),
      c("liquidity-concentration", "Liquidity concentration", "existing", [E(HM, "liquidityHeatmap")], "file", BOOK, "Persistent resting-liquidity bands from a depth recording as a factor.", BOOK_LIMIT),
      c("open-interest", "Open interest", "existing", [E(XI, "strikeProfile")], "live", CHAIN, "Largest-OI strikes as a factor."),
      c("modelled-gex", "Modelled GEX", "existing", [E(GL, "gammaLevels")], "live", CHAIN, "Modelled walls and flip as a factor.", MODELLED),
      c("anchored-vwap", "Anchored VWAP", "existing", [E(TA, "vwapBands")], "live", BARS, "Anchored VWAP and bands as a factor."),
      c("fib-confluence", "Fibonacci confluence", "existing", [E(FIB, "fibClusterZones")], "live", BARS, "Fibonacci cluster zones as a factor."),
      c("previous-session", "Previous-session levels", "existing", [E(SI, "prevDay")], "live", BARS, "Previous high, low and close as a factor."),
      c("mtf-confirmation", "Multi-timeframe confirmation", "existing", [E(TR, "resample"), E(FIB, "mtfFibConfluence")], "live", BARS, "Count a factor once more when it holds on a higher timeframe."),
    ],
    requirements: [
      ...COMMON_REQUIREMENTS,
      "Every zone records its source factors, formation time, methodology version, strength score, lifecycle and invalidation condition (close beyond the zone by k·ATR).",
      "Correlated factors (e.g. VWAP and value area on the same price) are de-duplicated before scoring.",
    ],
    buildOrder: ["market-structure", "supply-demand", "previous-session", "anchored-vwap", "fib-confluence", "volume-profile", "mtf-confirmation", "open-interest", "modelled-gex", "order-flow-imbalance", "liquidity-concentration"],
    validation: [
      "Merging is order-independent: the same factors give the same zones in any order.",
      "Zone strength never uses a factor formed after the evaluated bar.",
      "Zone interaction outcomes are walk-forward frequencies against random-level controls.",
    ],
    risks: ["Many factors can make every price look like a zone: the tolerance and minimum factor count are fixed before testing."],
  },
  {
    study: "xeffort", name: "XEffort Intelligence", package: "B.58", audit: [10],
    purpose: "Compares the effort spent (volume, delta, OI change) with the result obtained (price movement), against the instrument's own history.",
    components: [
      c("efficiency", "Volume-adjusted price efficiency", "existing", [E(XV, "priceEfficiency")], "live", BARS, "Scale |Δclose| per volume by the instrument's median."),
      c("movement-per-volume", "Price movement per unit volume", "extend", [E(XV, "priceEfficiency")], "live", BARS, "Report the raw ratio alongside the scaled one."),
      c("delta-efficiency", "Delta efficiency", "new", [E(DL, "deltaSeries")], "file", TRADES, "Price change per unit of delta.", TRADE_LIMIT),
      c("oi-movement", "OI-adjusted movement", "extend", [E(XI, "alignOi")], "live", [...BARS, ...OI], "|Δclose| per |ΔOI| on F&O instruments (daily)."),
      c("liquidity-resistance", "Liquidity resistance", "extend", [E(BK, "bookMetrics")], "file", BOOK, "Price movement per unit of displayed depth consumed.", BOOK_LIMIT),
      c("aggression-vs-movement", "Aggression vs movement", "extend", [E(AB, "flowEvents")], "file", TRADES, "Use the footprint effort rule (large delta, small body) as the aggression-versus-movement measure.", TRADE_LIMIT),
      c("absorption-proxies", "Absorption proxies", "new", [], "approximate", BARS, "High volume with a small range on OHLCV, labelled as a proxy, not as observed absorption.", "An OHLCV proxy: absorption itself needs trade-level data (data-capability: trade-events)."),
      c("efficiency-percentiles", "Historical efficiency percentiles", "existing", [E(XI, "percentileRank")], "live", BARS, "Rank efficiency against the instrument's own past (past only)."),
    ],
    requirements: COMMON_REQUIREMENTS,
    buildOrder: ["efficiency", "movement-per-volume", "efficiency-percentiles", "absorption-proxies", "oi-movement", "delta-efficiency", "aggression-vs-movement", "liquidity-resistance"],
    validation: [
      "Synthetic bars with known volume and movement give the expected ratios.",
      "Percentiles use only past bars; zero-volume bars return unavailable.",
      "Proxy events carry the proxy label in every output.",
    ],
    risks: ["Efficiency on illiquid instruments is noisy; a minimum volume is enforced."],
  },
];

export type ReadinessSummary = { components: number; engine: Record<EngineState, number>; data: Record<DataState, number> };

export function readinessSummary(components: readonly StudyComponent[]): ReadinessSummary {
  const engine: Record<EngineState, number> = { existing: 0, extend: 0, new: 0 };
  const data: Record<DataState, number> = { live: 0, file: 0, approximate: 0, blocked: 0 };
  for (const x of components) { engine[x.engine]++; data[x.data]++; }
  return { components: components.length, engine, data };
}

export function studyReadiness(study: string): StudyAssessment | undefined {
  return STUDY_READINESS.find((s) => s.study === study);
}

/** One line for the Advanced Studies menu: how much of the study has an engine, and what limits its data. */
export function readinessLine(study: string): string | null {
  const s = studyReadiness(study);
  if (!s) return null;
  const r = readinessSummary(s.components);
  const parts = [`${r.engine.existing + r.engine.extend} of ${r.components} components have an engine`];
  if (r.data.file) parts.push(`${r.data.file} need a loaded trades or depth file`);
  if (r.data.approximate) parts.push(`${r.data.approximate} approximate`);
  if (r.data.blocked) parts.push(`${r.data.blocked} blocked`);
  return parts.join(" · ");
}

const ENGINE_LABEL: Record<EngineState, string> = { existing: "Existing engine", extend: "Extend engine", new: "New in package" };
const DATA_LABEL: Record<DataState, string> = { live: "Live", file: "Loaded file only", approximate: "Approximation", blocked: "Blocked" };
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function renderReadinessMarkdown(): string {
  const L: string[] = [];
  L.push("# XChart PRO — Proprietary Study Competitive Assessment (B.51)", "");
  L.push("> Generated from `lib/xchart-pro/study-readiness.ts` by `scripts/study-readiness-md.ts`. Do not edit by hand.", "");
  L.push("This assessment takes each of the seven original studies specified in B.01.4 component by component and records what TradestXPro already computes for it after Milestones 7 and 8, what data it needs, and what the study package must still build. The feature-level public evidence is in `XCHART_DEEPCHARTS_AUDIT.md` (B.31); data availability is in `XCHART_DATA_CAPABILITY.md` (B.32).", "");
  L.push("## Evidence and method", "");
  L.push(`* Date: ${STUDY_ASSESSMENT_EVIDENCE.date}.`, `* Method: ${STUDY_ASSESSMENT_EVIDENCE.method}`);
  for (const r of STUDY_ASSESSMENT_EVIDENCE.refreshed) L.push(`* ${r}`);
  L.push(`* Conclusion: ${STUDY_ASSESSMENT_EVIDENCE.conclusion}`, "");
  L.push("Every study below is an **original TradestXPro methodology**. None reproduces, or is claimed to reproduce, a competitor's proprietary study. Scores are documented additive scores, never probabilities. Modelled gamma is not dealer positioning.", "");
  L.push("## Summary", "");
  L.push("| Study | Package | Components | Existing | Extend | New | Live | Loaded file only | Approximation | Blocked |", "|---|---|---|---|---|---|---|---|---|---|");
  const all: StudyComponent[] = [];
  for (const s of STUDY_READINESS) {
    const r = readinessSummary(s.components);
    all.push(...s.components);
    L.push(`| ${s.name} | ${s.package} | ${r.components} | ${r.engine.existing} | ${r.engine.extend} | ${r.engine.new} | ${r.data.live} | ${r.data.file} | ${r.data.approximate} | ${r.data.blocked} |`);
  }
  const t = readinessSummary(all);
  L.push(`| **Total** | | ${t.components} | ${t.engine.existing} | ${t.engine.extend} | ${t.engine.new} | ${t.data.live} | ${t.data.file} | ${t.data.approximate} | ${t.data.blocked} |`, "");
  L.push("Column meanings: *Existing* — a tested engine computes it today; *Extend* — an engine exists and needs a documented extension; *New* — written in the study package. *Live* — data the platform already has; *Loaded file only* — needs a trades file or depth recording the user loads, until a broker or vendor feed is connected; *Approximation* — only a labelled approximation is possible; *Blocked* — no data path exists.", "");
  for (const s of STUDY_READINESS) {
    L.push(`## ${s.name} (${s.package})`, "", s.purpose, "", `Answers audit entr${s.audit.length > 1 ? "ies" : "y"} ${s.audit.join(", ")} of B.31.`, "");
    L.push("| Component | Engine | Code | Data | Data fields | Work in package | Limit |", "|---|---|---|---|---|---|---|");
    for (const x of s.components) {
      const code = x.engines.length ? x.engines.map((e) => `\`${e.path}\` (${e.exports.join(", ")})`).join("; ") : "—";
      L.push(`| ${cell(x.name)} | ${ENGINE_LABEL[x.engine]} | ${cell(code)} | ${DATA_LABEL[x.data]} | ${x.fields.join(", ")} | ${cell(x.work)} | ${cell(x.limit ?? "—")} |`);
    }
    L.push("", "**Requirements:**", "");
    for (const r of s.requirements) L.push(`* ${r}`);
    const name = new Map(s.components.map((x) => [x.id, x.name]));
    L.push("", `**Build order:** ${s.buildOrder.map((id) => name.get(id)).join(" → ")}.`, "", "**Validation:**", "");
    for (const v of s.validation) L.push(`* ${v}`);
    L.push("", "**Risks:**", "");
    for (const r of s.risks) L.push(`* ${r}`);
    L.push("");
  }
  L.push("## Not covered here", "");
  L.push("* XTrade classification (B.59, `XCHART_XTRADE_METHODOLOGY.md`) XGamma Chain (B.62, `XCHART_XGAMMA_CHAIN_METHODOLOGY.md`), XGamma Prime (B.63, `XCHART_XGAMMA_PRIME_METHODOLOGY.md`) and XGamma Institutional (B.64, `XCHART_XGAMMA_INSTITUTIONAL_METHODOLOGY.md`) have no B.01.4 component list; their public evidence, data blockers and proposals are in the B.31 audit entries 7–9 and 11, and they are assessed in their own packages.");
  L.push("* This assessment builds no study; packages B.52–B.58 do. A built study becomes an active Advanced Studies menu action, and the menu shows the readiness line only for studies still planned.");
  L.push("* No counts change: an assessment adds no indicator, strategy, detector or drawing tool.", "");
  return L.join("\n");
}

/** Ids of ADVANCED_STUDIES this assessment covers (checked against the menu in tests). */
export const ASSESSED_STUDIES = STUDY_READINESS.map((s) => s.study);
export const MENU_STUDIES = ADVANCED_STUDIES.map((s) => s.id);
