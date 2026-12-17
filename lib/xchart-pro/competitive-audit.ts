/**
 * Competitive feature audit (Phase 4.1B package B.31), as data.
 *
 * Each of the 30 publicly listed features of a competing order-flow platform is recorded with the B.01.3 fields:
 * public evidence, required market data, what TradestXPro already has (with the code that implements it), the
 * original methodology proposed instead, the package that will deliver it and its acceptance criteria.
 *
 * Rules this data follows (tested in tests/xchart-pro-competitive-audit.test.ts):
 * - Evidence is public only. No authenticated or premium feature was accessed, no proprietary algorithm is known,
 *   and no text, code or graphics are reused. Behaviour that is not publicly described is listed as unverified.
 * - Every proposal is an ORIGINAL TradestXPro methodology. Nothing here claims to reproduce the competitor.
 * - An "equivalent" or "partial" status must point at something a user can open today: an active workspace action
 *   or an existing route, implemented by a package that is TESTED in the implementation register.
 * - Competitor names stay in this audit and its document. The product UI uses only TradestXPro module names.
 */
import type { WorkspaceAction } from "./workspace.ts";

/** How far TradestXPro covers the publicly documented purpose of the feature today. */
export type AuditStatus =
  | "equivalent" // an original TradestXPro feature covers the documented purpose and is live
  | "partial" // some of the purpose is covered by live features; the rest is planned
  | "planned" // feasible with data we have, not built yet
  | "blocked-data" // needs market data that is not available or not verified in this system
  | "excluded" // not permitted under the current governance rules
  | "non-software"; // a commercial, educational or community service, not a product capability

/** Whether the market data the feature needs is available to TradestXPro (see XCHART_DHAN_FEASIBILITY_REPORT.md). */
export type DataAvailability = "available" | "partial" | "unverified" | "not-found" | "not-applicable";

export type Use = { label: string; action?: WorkspaceAction; href?: string };

export type AuditEntry = {
  n: number;
  name: string;
  category: "New Studies" | "Premium Features" | "General Features" | "Commercial and Educational Features";
  sources: string[];
  publicPurpose: string;
  verified: string[];
  unverified: string;
  requiredData: string[];
  data: DataAvailability;
  dataNote: string;
  publicMethodology: string;
  equivalent: { summary: string; uses: Use[]; paths: string[]; packages: string[] };
  proposal: string;
  dependencies: string[];
  feasibility: string;
  packages: string[];
  acceptance: string[];
  status: AuditStatus;
  /** Advanced-studies menu entry (workspace.ts ADVANCED_STUDIES id) that will host the original study, if any. */
  study?: string;
};

/** When the public evidence was last gathered, and how. */
export const AUDIT_EVIDENCE = {
  date: "2026-12-11",
  method:
    "Web-search summaries of the competitor's official public pages. Direct fetches of the official site fail from the build environment (DNS resolution blocked), as they did in B.01. No account, trial, premium area or software was used.",
  offersPage: "https://www.deepcharts.com/pro-offers",
  officialReferences: [
    "https://www.deepcharts.com/",
    "https://www.deepcharts.com/pro-offers",
    "https://www.deepcharts.com/features/deepgamma",
    "https://www.deepcharts.com/helpcenter",
    "https://www.deepcharts.com/helpcenter/deepgamma-web",
    "https://www.deepcharts.com/helpcenter/article/big-trades",
    "https://www.deepcharts.com/helpcenter/article/deep-trades-deepchart",
    "https://www.deepcharts.com/helpcenter/article/deep-v-tracker",
    "https://www.deepcharts.com/changelog",
    "https://www.deepcharts.com/changelog/v16",
  ],
} as const;

const OFFERS = AUDIT_EVIDENCE.offersPage;
const NAME_ONLY = "Feature name listed on the official offers page.";
const NO_METHOD = "None found in public sources.";
const TRADES_NOT_FOUND =
  "Individual executed trades with aggressor side are not found in the Dhan public documentation; differences between feed packets are not trades.";

export const COMPETITIVE_AUDIT: AuditEntry[] = [
  {
    n: 1, name: "Deep Frame Engine", category: "New Studies", sources: [OFFERS],
    publicPurpose: "Listed as a new study; its name suggests statistical framing of a trading session.",
    verified: [NAME_ONLY], unverified: "All behaviour, inputs and calculations.",
    requiredData: ["Volume at price per session", "Session calendar"], data: "partial",
    dataNote: "OHLCV bars give an approximate profile (labelled as such); a true profile needs trade-level data.",
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "B.52 XFrame Intelligence (Advanced Studies or the quick toolbar, original): each IST session (intraday) or week (daily) framed against the previous one's POC, VAH and VAL; opening location, acceptance or rejection at each value edge, value migration, composite and higher-timeframe framing, ATR-offset levels; walk-forward outcome tables by opening location with sample sizes and Wilson intervals (cells below the minimum hidden), bias hit rate against the base rate, interval coverage against its nominal level and direction persistence; the developing period's conditional outcome distribution from its open, never a forecast. Profiles are the OHLCV approximation. Plus session, weekly and monthly volume profiles with naked POCs (B.23).",
      uses: [{ label: "XFrame Intelligence", action: "xframe" }, { label: "Volume intelligence (session, week and month profiles)", action: "xvolume" }],
      paths: ["lib/xchart-pro/studies/xframe.ts", "components/chart/pro/use-chart-xframe.tsx", "lib/xchart-pro/analytics/xvolume.ts", "lib/xchart-pro/analytics/volume-profile.ts"], packages: ["B.23", "B.52"],
    },
    proposal: "XFrame Intelligence (original TradestXPro methodology): opening location relative to the prior value area, value migration, and historical conditional outcome distributions per framing state, evaluated out of sample.",
    dependencies: ["B.23", "B.32", "B.33"], feasibility: "Feasible now on OHLCV (approximate profile); exact profile needs trade data.",
    packages: ["B.52"],
    acceptance: ["Every framed level carries source, method and data quality", "Conditional outcome statistics measured out of sample", "No claim of reproducing the competitor's study"],
    status: "partial", study: "xframe",
  },
  {
    n: 2, name: "Deep Trades Reversal", category: "New Studies", sources: [OFFERS],
    publicPurpose: "Listed as a new study; its name suggests reversals identified from trade activity.",
    verified: [NAME_ONLY], unverified: "Signal definition, thresholds and inputs.",
    requiredData: ["Individual trades with aggressor side", "OHLCV", "Open interest"], data: "partial",
    dataNote: `OHLCV and end-of-day OI are available. ${TRADES_NOT_FOUND}`,
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "B.53 XReversal Intelligence on the chart (Advanced Studies): failed breakouts, volume exhaustion, candlestick detections, OI reversal (daily, with XInterest) and modelled gamma walls (snapshot, with Gamma Exposure) grouped and de-duplicated; forming, confirmed, invalidated and expired states; prior-swing targets with outcome frequencies against a new-extreme baseline. Absorption, delta divergence, large trades and liquidity withdrawal are accepted from a loaded trades file or depth recording only. Plus 72 candlestick and 42 chart, harmonic and structure detectors (B.17, B.18).",
      uses: [{ label: "XReversal Intelligence", action: "xreversal" }, { label: "Candlestick pattern markers", action: "pattern-markers" }, { label: "Chart, harmonic and structure patterns", action: "chart-pattern-markers" }],
      paths: ["lib/xchart-pro/studies/xreversal.ts", "lib/xchart-pro/pattern-markers.ts", "services/quant-engine/app/patterns/chart.py"], packages: ["B.17", "B.18", "B.30", "B.53"],
    },
    proposal: "XReversal Intelligence (original): combines failed breakouts, exhaustion, OI reversal and candle confirmation now; absorption and delta divergence once trade data exists.",
    dependencies: ["B.17", "B.18", "B.24", "B.35", "B.36", "B.38"], feasibility: "Partially feasible: price, volume and OI components now; trade components blocked.",
    packages: ["B.53"],
    acceptance: ["Formation, confirmation and invalidation timestamps", "No future-bar leakage (prefix test)", "Walk-forward event study against a random-entry baseline"],
    status: "partial", study: "xreversal",
  },
  {
    n: 3, name: "Deep Radar", category: "New Studies", sources: [OFFERS],
    publicPurpose: "Listed as a new study; its name suggests scanning many instruments at once.",
    verified: [NAME_ONLY], unverified: "Ranking criteria and universe.",
    requiredData: ["Quotes, volume and OI across the universe"], data: "available",
    dataNote: "End-of-day F&O activity and daily bars are stored for the NSE universe.",
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "B.54 XMarket Radar (Advanced Studies): for up to 25 instruments, buying and selling pressure, relative volume, end-of-day OI change and its z-score, trend strength, EWMA volatility, abnormal volume and 20-bar return at the last completed bar, each ranked across the list and against the instrument's own past (no blended score), with conflicts, threshold alerts and stale instruments listed. Liquidity strength and gamma concentration are not fetched per instrument (rate limits). Plus the market scan over the F&O universe with pattern scans (B.17, B.18).",
      uses: [{ label: "XMarket Radar", action: "xradar" }, { label: "Market scan", href: "/ai-intelligence/market-scan" }],
      paths: ["lib/xchart-pro/studies/xradar.ts", "lib/xchart-pro/studies/xradar-run.ts", "app/api/intelligence/radar/route.ts", "lib/intelligence/market-scan/fo.ts", "lib/intelligence/market-scan/patterns.ts"], packages: ["B.17", "B.18", "B.54"],
    },
    proposal: "XMarket Radar (original): per-instrument pressure, relative volume, OI expansion or contraction, trend and volatility regime as percentiles, with conflicts shown rather than averaged away.",
    dependencies: ["B.23", "B.24"], feasibility: "Feasible on end-of-day data now; intraday needs a live feed.",
    packages: ["B.54"],
    acceptance: ["Every rank shows its components and data timestamp", "Percentiles computed on history only", "Stale instruments flagged, not ranked"],
    status: "partial", study: "xradar",
  },
  {
    n: 4, name: "Deep V Tracker 2.0", category: "New Studies", sources: [OFFERS, "https://www.deepcharts.com/helpcenter/article/deep-v-tracker"],
    publicPurpose: "A volume-tracking study; a help-centre article exists for the earlier version.",
    verified: [NAME_ONLY, "Help-centre article for Deep V-Tracker exists."], unverified: "Thresholds, aggregation and the changes in version 2.0.",
    requiredData: ["Volume per bar", "Trades with aggressor side for buy/sell split"], data: "partial",
    dataNote: `Bar volume is available. ${TRADES_NOT_FOUND}`,
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "B.55 XVolume Tracker (Advanced Studies, original): significant volume clusters of each completed session (intraday) or month (daily) joined into persistent zones, followed bar by bar through forming, confirmed, tested, weakened and invalidated, with test outcomes against a baseline, migration, accumulation pattern, exhaustion, untested POCs, multi-timeframe composites and end-of-day OI; zones come from the approximate profile. Plus relative volume and statistical bar-volume events (B.23).",
      uses: [{ label: "XVolume Tracker", action: "xvtracker" }, { label: "Volume intelligence (relative volume and volume events)", action: "xvolume" }],
      paths: ["lib/xchart-pro/studies/xvtracker.ts", "lib/xchart-pro/analytics/xvolume.ts"], packages: ["B.23", "B.55"],
    },
    proposal: "XVolume Tracker (original): tracks high-volume zones over time and whether price accepts or rejects them; aggressor split added only when trade data exists.",
    dependencies: ["B.23", "B.38"], feasibility: "Feasible on bar volume now (labelled approximation).",
    packages: ["B.55"],
    acceptance: ["Zones carry formation bar and volume percentile", "Acceptance/rejection decided only with bars after formation", "No buy/sell split shown without trade data"],
    status: "partial", study: "xvtracker",
  },
  {
    n: 5, name: "Deep Flow", category: "New Studies", sources: [OFFERS],
    publicPurpose: "Listed as a new study; its name suggests order-flow momentum.",
    verified: [NAME_ONLY], unverified: "All behaviour.",
    requiredData: ["Individual trades with aggressor side"], data: "not-found", dataNote: TRADES_NOT_FOUND,
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "B.56 XFlow Momentum (Footprint panel, Momentum view, original): per time window the event rate, aggressive buy and sell volume, delta and session CVD, delta velocity and acceleration, run persistence, price impact per unit of delta, a causal z-score of delta against the previous windows, and, with a depth recording, spread expansion and quote withdrawals; momentum episodes start when the z-score crosses a threshold with price following and end on reversal, fading or expiry, with outcomes against a baseline and a rules backtest through the existing flow backtester. Computed only from a loaded trades file (classified) or a quote recording (labelled as a snapshot approximation); there is no live trade feed, so it is unavailable without one of them and never estimated from bars.",
      uses: [{ label: "XFlow Momentum", action: "xflowmom" }],
      paths: ["lib/xchart-pro/studies/xflowmom.ts", "components/chart/pro/flow-momentum-view.tsx"],
      packages: ["B.56"],
    },
    proposal: "XFlow Momentum (original): rate of change of cumulative delta normalised by volume, once delta can be computed from real trades.",
    dependencies: ["B.33", "B.35"], feasibility: "Feasible from a user-loaded trades file or a quote recording; a live trade feed (broker or vendor line) is needed before it can run continuously.",
    packages: ["B.56"],
    acceptance: ["Computed only from recorded trades", "Unavailable state shown, never estimated from bars"],
    status: "partial", study: "xflowmom",
  },
  {
    n: 6, name: "Deep Zones", category: "New Studies", sources: [OFFERS],
    publicPurpose: "Listed as a new study; its name suggests automatically drawn price zones.",
    verified: [NAME_ONLY], unverified: "Zone construction, scoring and lifecycle.",
    requiredData: ["OHLCV", "Volume profile", "OI"], data: "available", dataNote: "Price, volume and end-of-day OI are available.",
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "B.57 XSmart Zones (Advanced Studies or the quick toolbar, original): swing structure, supply/demand bases, previous-period high/low/close, period-anchored VWAP, profile POC and value-area edges, Fibonacci clusters and higher-timeframe pivots merged into zones in a fixed order; correlated factors count once; each zone lists its factors, formation and activation bars, a documented 0–100 strength rank (not a probability), its lifecycle and its invalidation condition, with test outcomes against random-level controls. Largest-OI strikes (XInterest, end of day) and modelled gamma levels (Gamma Exposure) join as current snapshots; footprint imbalances and resting liquidity need a loaded file. Plus validated levels and zones from TradeVision and the automatic S/R and supply/demand drawing tools (B.04, B.28).",
      uses: [{ label: "XSmart Zones", action: "xsmartzones" }, { label: "TradeVision on the chart (validated levels and zones)", action: "tradevision" }],
      paths: ["lib/xchart-pro/studies/xsmartzones.ts", "components/chart/pro/use-chart-xsmartzones.tsx", "lib/xchart-pro/vision.ts", "lib/xchart-pro/auto-tools.ts"], packages: ["B.04", "B.28", "B.57"],
    },
    proposal: "XSmart Zones (original): confluence of supply/demand, volume profile, OI, anchored VWAP, Fibonacci and prior-session levels, each zone with source, formation time, strength, lifecycle and invalidation.",
    dependencies: ["B.23", "B.24", "B.28"], feasibility: "Feasible now for price, volume and OI factors.",
    packages: ["B.57"],
    acceptance: ["Every zone has source, formation time, method, strength score, lifecycle and invalidation", "Strength is a documented score, not a probability"],
    status: "partial", study: "xsmartzones",
  },
  {
    n: 7, name: "DeepGamma Institutional", category: "Premium Features", sources: [OFFERS, "https://www.deepcharts.com/features/deepgamma", "https://www.deepcharts.com/helpcenter/deepgamma-web"],
    publicPurpose: "Part of the DeepGamma suite of options-gamma analytics; a web help centre exists for it.",
    verified: [NAME_ONLY, "DeepGamma web help centre exists.", "Release notes for v16 mention a DeepGamma suite."], unverified: "Data sources, positioning assumptions and calculations.",
    requiredData: ["Option chain with OI per strike", "Implied volatility", "Underlying price"], data: "partial",
    dataNote: "End-of-day option OI is stored; an intraday option-chain client is not yet integrated (B.32).",
    publicMethodology: "Gamma exposure in general is publicly described as OI × gamma × contract size × spot² summed over strikes, under an assumed dealer sign; the competitor's version is not public.",
    equivalent: {
      summary: "Modelled exposure from observed OI and computed Greeks: gamma (B.42) and delta, vanna, charm and vega (B.43) by strike, unsigned by default with labelled sign scenarios; profiles of the model total across spot, on a spot × IV grid with its zero crossings, and cumulative by strike (B.46). Greeks validated against the quant engine (B.43). B.64 XGamma Institutional (original): the five exposures across up to six expiries as unsigned call and put parts, every sign scenario side by side with a flag where the sign of the total depends on the assumption, roll-off by expiry, strike totals across expiries, and the user's own entered positions (known sign) with their share of observed OI and a spot profile beside the modelled market; validated against an independent QuantLib calculation. Never dealer positioning.",
      uses: [{ label: "Gamma exposure and its profiles on the chart", action: "gex" }, { label: "Delta, vanna, charm and vega exposure", action: "dex" }, { label: "XGamma Institutional", action: "xgamma-inst" }],
      paths: ["lib/xchart-pro/gamma/exposure.ts", "lib/xchart-pro/gamma/profiles.ts", "lib/options/bs.ts", "lib/xchart-pro/gamma/institutional.ts"], packages: ["B.42", "B.43", "B.46", "B.64"],
    },
    proposal: "XGamma Institutional (original): modelled exposure from observed OI and computed Greeks, with the sign assumption stated and sensitivity to it shown. Never presented as actual dealer positioning.",
    dependencies: ["B.42", "B.43", "B.44"], feasibility: "Feasible as a modelled, OI-based estimate.",
    packages: ["B.64"],
    acceptance: ["Labelled as modelled from OI, not dealer positioning", "Sign assumption shown with its sensitivity", "Validated against an independent calculation"],
    status: "equivalent", study: "xgamma-inst",
  },
  {
    n: 8, name: "DeepGamma Prime", category: "Premium Features", sources: [OFFERS, "https://www.deepcharts.com/features/deepgamma"],
    publicPurpose: "Part of the DeepGamma suite; offer pages mention gamma, GEX levels and option-flow data.",
    verified: [NAME_ONLY, "Offer pages mention GEX levels and option flow."], unverified: "Level definitions and data sources.",
    requiredData: ["Option chain with OI per strike", "Implied volatility"], data: "partial",
    dataNote: "End-of-day option OI is stored; intraday chain not yet integrated.",
    publicMethodology: "Gamma flip and call/put walls are publicly described concepts; the competitor's definitions are not public.",
    equivalent: {
      summary: "OptionVision overlay (expected move, max pain, largest-OI strikes), the B.42 modelled gamma exposure by strike, and B.44 modelled call and put walls, gamma flip (re-priced, with an IV and sign-scenario uncertainty band) and regime label on the chart, pinnable as drawings. B.45 adds options flow from the same chain: session volume, OI change and estimated premium (volume × close or mid) by strike and side, with moneyness splits and a volume-relative-to-OI screen; no trade-level option flow (no prints or aggressor side). B.63 XGamma Prime (original): the levels with an uncertainty grid (flip under every sign scenario × IV 0.85/1/1.15, walls under the same IV scales), daily level snapshots (record, import, export), and a causal out-of-sample study of touches and holds at recorded levels against matched control levels with Wilson intervals; it makes no claim until the out-of-sample sample is large enough. No stored chain history exists yet, so the study runs on snapshots recorded from now on.",
      uses: [{ label: "OptionVision on the chart", action: "optionvision" }, { label: "Gamma exposure, walls and flip on the chart", action: "gex" }, { label: "Options and premium flow by strike", action: "options-flow" }, { label: "XGamma Prime", action: "xgamma-prime" }],
      paths: ["lib/xchart-pro/vision.ts", "lib/intelligence/options/chain-analytics.ts", "lib/xchart-pro/gamma/exposure.ts", "lib/xchart-pro/gamma/levels.ts", "lib/xchart-pro/gamma/flow.ts", "lib/xchart-pro/gamma/prime.ts"], packages: ["B.28", "B.42", "B.44", "B.45", "B.63"],
    },
    proposal: "XGamma Prime (original): modelled gamma flip, walls and regime from OI and computed Greeks, with uncertainty bands.",
    dependencies: ["B.42", "B.44"], feasibility: "Feasible as a modelled estimate.",
    packages: ["B.63"],
    acceptance: ["Levels labelled modelled", "Uncertainty from IV and sign assumptions shown", "Out-of-sample study of level interaction before any claim"],
    status: "partial", study: "xgamma-prime",
  },
  {
    n: 9, name: "DeepGamma Chain", category: "Premium Features", sources: [OFFERS, "https://www.deepcharts.com/features/deepgamma"],
    publicPurpose: "Part of the DeepGamma suite; its name suggests an options-chain view with gamma data.",
    verified: [NAME_ONLY], unverified: "Columns and calculations.",
    requiredData: ["Option chain"], data: "partial", dataNote: "End-of-day chain OI stored; intraday chain not yet integrated.",
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "B.62 XGamma Chain (original): the chain for one expiry with observed columns (OI, OI change, volume, price) visually separated from derived IV and modelled per-contract Greeks (delta, gamma, vega, vanna, charm; broker Greeks marked where supplied; checked against QuantLib on a 78-contract fixture) and per-strike modelled exposure from the B.42/B.43 engine under stated sign scenarios; descriptive OI totals (put-call ratios, max pain). Also the OptionVision option chain and the exposure overlays on the chart.",
      uses: [{ label: "XGamma Chain", action: "xgamma-chain" }, { label: "OptionVision option chain", href: "/ai-intelligence/option-chain" }, { label: "Gamma exposure on the chart", action: "gex" }, { label: "Delta, vanna, charm and vega exposure on the chart", action: "dex" }],
      paths: ["lib/xchart-pro/gamma/chain.ts", "lib/intelligence/options/chain-analytics.ts", "lib/intelligence/options/pricing.ts", "lib/options/bs.ts", "lib/xchart-pro/gamma/exposure.ts", "tests/fixtures/xgamma-chain-quantlib.json"], packages: ["B.28", "B.42", "B.43", "B.62"],
    },
    proposal: "XGamma Chain (original): per-strike modelled gamma, vanna and charm exposure columns beside observed OI.",
    dependencies: ["B.42", "B.43"], feasibility: "Feasible as modelled columns.",
    packages: ["B.62"],
    acceptance: ["Observed and modelled columns visually separated", "Greeks validated against QuantLib"],
    status: "equivalent", study: "xgamma-chain",
  },
  {
    n: 10, name: "Deep NQ Effort by Fabervaale", category: "Premium Features", sources: [OFFERS],
    publicPurpose: "A premium study attributed to a named trader; its name suggests effort-versus-result analysis on Nasdaq futures.",
    verified: [NAME_ONLY], unverified: "All behaviour.",
    requiredData: ["Volume", "Price range", "Trades with aggressor side"], data: "partial",
    dataNote: `Bar volume and range are available. ${TRADES_NOT_FOUND} Nasdaq futures are outside TradestXPro's NSE scope.`,
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "XEffort Intelligence (original): close-to-close movement per unit of volume and of OI change, scaled by the instrument's median and ranked against its own past, with labelled OHLCV absorption proxies; delta efficiency and liquidity resistance accept trade-level and depth files. Price efficiency also appears in volume intelligence.",
      uses: [{ label: "XEffort Intelligence", action: "xeffort" }, { label: "Volume intelligence (price efficiency)", action: "xvolume" }],
      paths: ["lib/xchart-pro/studies/xeffort.ts", "lib/xchart-pro/analytics/xvolume.ts"], packages: ["B.23", "B.58"],
    },
    proposal: "XEffort Intelligence (original): volume-adjusted price efficiency, OI-adjusted movement and historical efficiency percentiles for NSE instruments.",
    dependencies: ["B.23", "B.24", "B.35"], feasibility: "Feasible on bars now; delta efficiency needs trade data.",
    packages: ["B.58"],
    acceptance: ["Percentiles from history only", "No claim of reproducing the competitor's or the named trader's method"],
    status: "partial", study: "xeffort",
  },
  {
    n: 11, name: "Deep Trades", category: "Premium Features", sources: [OFFERS, "https://www.deepcharts.com/helpcenter/article/deep-trades-deepchart", "https://www.deepcharts.com/changelog"],
    publicPurpose: "Shows large aggressive market orders in real time.",
    verified: ["Help centre: classifies large trades from market-by-order (MBO) data.", "Help centre: MBO history is not downloadable, so the platform records it locally while running.", "Changelog notes accompany the indicator."],
    unverified: "Classification thresholds and aggregation rules.",
    requiredData: ["Market-by-order feed", "Individual trades with aggressor side"], data: "not-found",
    dataNote: `No market-by-order feed is found in the Dhan public documentation. ${TRADES_NOT_FOUND}`,
    publicMethodology: "Only the data source (MBO) is public; the classification is not.",
    equivalent: { summary: "No live equivalent: there is no market-by-order or trade feed. B.59 XTrade classification (original) works only on a trades file the user loads (Time and Sales → Classify): size tiers from the previous 500 prints' percentiles, aggressor side, tick, bursts of large prints, multi-price aggregated prints and the post-trade move after a chosen horizon (pending until that time is in the file), by tier and side against an all-print baseline, with recording gaps listed. Snapshot intervals are refused. Size does not identify who traded.", uses: [], paths: ["lib/xchart-pro/flow/xtrade.ts", "lib/xchart-pro/flow/big-trades.ts"], packages: ["B.38", "B.59"] },
    proposal: "XTrade Intelligence (original): large-trade classification from recorded trades, with thresholds as volume percentiles per instrument.",
    dependencies: ["B.33", "B.37", "B.38"], feasibility: "Not feasible until an order-level or trade-level feed is licensed and recorded.",
    packages: ["B.38", "B.59"],
    acceptance: ["Built only from recorded trades", "Recording gaps shown", "Unavailable state shown, never estimated from bars"],
    status: "blocked-data", study: "xtrade",
  },
  {
    n: 12, name: "Deep V-Tracker", category: "Premium Features", sources: [OFFERS, "https://www.deepcharts.com/helpcenter/article/deep-v-tracker"],
    publicPurpose: "A volume-tracking study with its own help-centre article.",
    verified: ["Help-centre article exists."], unverified: "Thresholds and aggregation.",
    requiredData: ["Volume per bar", "Trades with aggressor side"], data: "partial", dataNote: `Bar volume is available. ${TRADES_NOT_FOUND}`,
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "XVolume Tracker and volume intelligence, as feature 4 (one study, not counted twice).",
      uses: [{ label: "XVolume Tracker", action: "xvtracker" }, { label: "Volume intelligence", action: "xvolume" }],
      paths: ["lib/xchart-pro/studies/xvtracker.ts", "lib/xchart-pro/analytics/xvolume.ts"], packages: ["B.23", "B.55"],
    },
    proposal: "Covered by XVolume Tracker (original, feature 4); not counted twice.",
    dependencies: ["B.23"], feasibility: "As feature 4.",
    packages: ["B.55"],
    acceptance: ["As feature 4"],
    status: "partial",
  },
  {
    n: 13, name: "Pattern Builder & Auto-Backtester", category: "Premium Features", sources: [OFFERS],
    publicPurpose: "Build custom patterns and backtest them automatically.",
    verified: [NAME_ONLY], unverified: "Rule language, test statistics and cost model.",
    requiredData: ["OHLCV history"], data: "available", dataNote: "Daily and intraday bars available (see feature 15 for depth of history).",
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "B.60 XPattern Builder (original): bar patterns as declarative, strictly validated data (bar relations with factors and ATR offsets, direction, volume against its average, trend, swings, OI change), matched causally on the chart's completed bars and saved or exported as JSON; never executed code. B.61 Pattern Backtester (original): an automatic event study of the current pattern from the next bar's open, de-clustered, net of round-trip cost, with forward returns against an all-bars baseline, ATR target/stop/time exits (stop first on ambiguous bars, gaps fill at the open), excursions, in-sample/out-of-sample and walk-forward folds, and past-only regime slices, labelled as a historical simulation. The no-code strategy builder and the strategy tester cover full rule-based strategies.",
      uses: [{ label: "XPattern Builder", action: "pattern-builder" }, { label: "Pattern Backtester", action: "pattern-backtester" }, { label: "No-code strategy builder", action: "strategy-builder" }, { label: "Strategy tester and optimiser", action: "strategy-tester" }],
      paths: ["lib/xchart-pro/patterns/xpattern.ts", "lib/xchart-pro/patterns/pattern-backtest.ts", "lib/xchart-pro/strategy/builder.ts", "lib/xchart-pro/strategy/tester.ts"], packages: ["B.21", "B.22", "B.60", "B.61"],
    },
    proposal: "XPattern Builder (original): declarative pattern rules (bar relations, swings, volume, OI) feeding the existing tester; automatic event studies per pattern.",
    dependencies: ["B.19", "B.21", "B.22"], feasibility: "Feasible now.",
    packages: ["B.60", "B.61"],
    acceptance: ["Patterns are declarative data, never executed code", "Event studies use walk-forward splits and costs", "Results labelled as historical simulations"],
    status: "equivalent",
  },
  {
    n: 14, name: "Big Trades", category: "General Features", sources: [OFFERS, "https://www.deepcharts.com/helpcenter/article/big-trades"],
    publicPurpose: "Shows large trades on the chart.",
    verified: ["Help centre: trades can be filtered by manual minimum and maximum size, or by an automatic size analysis run periodically."],
    unverified: "The automatic analysis algorithm.",
    requiredData: ["Individual trades"], data: "not-found", dataNote: TRADES_NOT_FOUND,
    publicMethodology: "Only the manual min/max filter is described; the automatic analysis is not.",
    equivalent: { summary: "No live equivalent: there is no trade feed. The B.38 engine finds big trades only in a trades file the user loads (aggregation of same-moment fills; fixed size range or a percentile of earlier prints) and refuses snapshot intervals.", uses: [], paths: ["lib/xchart-pro/flow/big-trades.ts"], packages: [] },
    proposal: "Big Trades and aggregated transactions (original): size thresholds from per-instrument trade-size percentiles, aggregation of same-price same-second prints.",
    dependencies: ["B.33", "B.37"], feasibility: "Not feasible until trade-level data is available.",
    packages: ["B.38"],
    acceptance: ["Built only from recorded trades", "Threshold method shown", "Unavailable state when no trade data"],
    status: "blocked-data",
  },
  {
    n: 15, name: "Multi-year historical data", category: "General Features", sources: [OFFERS],
    publicPurpose: "Several years of historical data included.",
    verified: [NAME_ONLY], unverified: "Granularity and instruments covered.",
    requiredData: ["Daily and intraday history"], data: "partial",
    dataNote: "Daily NSE history is stored; Dhan documents daily history since listing and a limited intraday window (unverified until B.32 probes).",
    publicMethodology: "Not applicable.",
    equivalent: {
      summary: "Daily history for NSE instruments on the chart; the chart engine handles 100,000-bar series (synthetic benchmark).",
      uses: [{ label: "Timeframe", action: "timeframe" }],
      paths: ["lib/intelligence/market-data"], packages: ["B.02"],
    },
    proposal: "Verify Dhan intraday depth of history and backfill it with provenance per bar.",
    dependencies: ["B.32"], feasibility: "Feasible within the owner's existing Dhan Data API subscription; no new purchase.",
    packages: ["B.32"],
    acceptance: ["History depth measured, not assumed", "Provenance per series", "No redistribution beyond licence terms"],
    status: "partial",
  },
  {
    n: 16, name: "All Orderflow Indicators", category: "General Features", sources: [OFFERS],
    publicPurpose: "The full set of order-flow indicators (footprint, delta and similar).",
    verified: [NAME_ONLY], unverified: "The exact indicator list.",
    requiredData: ["Individual trades with aggressor side"], data: "not-found", dataNote: TRADES_NOT_FOUND,
    publicMethodology: "Footprint, delta and CVD are standard public concepts; implementations differ.",
    equivalent: { summary: "None on live data (the Order Flow menu is planned). B.34 adds a footprint for trade files the user loads and an approximate one from B.33 recordings; neither is a live order-flow feed. B.47 runs six order-flow strategies on that footprint (Footprint → Strategies) and B.48 backtests them by session, cost and walk-forward. B.49 lets each configured AI provider read the same server-recomputed order-flow summary (Footprint → Multi-AI); readings are compared, not merged.", uses: [], paths: ["lib/xchart-pro/flow/footprint.ts", "lib/xchart-pro/strategy/order-flow.ts", "lib/xchart-pro/strategy/flow-backtest.ts", "lib/intelligence/microstructure/consensus.ts"], packages: ["B.34", "B.47", "B.48", "B.49"] },
    proposal: "XFlow footprint, delta/CVD, absorption, exhaustion and imbalance (original implementations of public concepts).",
    dependencies: ["B.33"], feasibility: "Not feasible until trade-level data is available.",
    packages: ["B.34", "B.35", "B.36"],
    acceptance: ["Computed from recorded trades only", "Never derived from bar volume and presented as order flow"],
    status: "blocked-data",
  },
  {
    n: 17, name: "Deep Replay", category: "General Features", sources: [OFFERS],
    publicPurpose: "Replay historical market data.",
    verified: [NAME_ONLY], unverified: "Granularity (a third-party broker page describes it as tick-for-tick; not an official statement).",
    requiredData: ["Historical bars", "Historical ticks for tick replay"], data: "partial",
    dataNote: "Bars are available; historical ticks are not.",
    publicMethodology: "Not applicable.",
    equivalent: {
      summary: "XReplay: bar-by-bar replay that hides future bars, with strategy comparison; XReplay PRO (B.68) adds simulated market, limit, stop and bracket orders placed during replay, filled on later bars only by the paper engine's documented rules with slippage and NSE charges, and a blotter with fills, round trips and statistics. Tick replay is not available.",
      uses: [{ label: "Replay", action: "replay" }],
      paths: ["lib/xchart-pro/replay.ts", "lib/xchart-pro/replay/xreplay-pro.ts", "components/chart/pro/xreplay-trade.tsx"], packages: ["B.27", "B.68"],
    },
    proposal: "XReplay PRO (original): simulated orders during replay; tick replay only for sessions we have recorded.",
    dependencies: ["B.27", "B.33"], feasibility: "Bar replay and simulated orders live (B.68); tick replay needs recorded ticks, which this deployment does not have.",
    packages: ["B.27", "B.68"],
    acceptance: ["No future bar visible during replay", "Simulated fills use the documented fill model"],
    status: "partial",
  },
  {
    n: 18, name: "Advanced DOM", category: "General Features", sources: [OFFERS],
    publicPurpose: "An advanced depth-of-market ladder.",
    verified: [NAME_ONLY], unverified: "Ladder features.",
    requiredData: ["Market depth snapshots", "Trades at each price"], data: "partial",
    dataNote: "Five-level depth comes from the user's own connected Dhan or Angel One session, asked for every few seconds while the ladder is open. Streaming 20-level depth is documented but not integrated, and no trade prints exist for traded-at-price columns.",
    publicMethodology: "Not applicable.",
    equivalent: {
      summary: "XLiquidity DOM (B.39): read-only five-level ladder with spread, microprice, imbalance and derived size changes, from the user's broker or a recording file. No order entry.",
      uses: [{ label: "DOM", action: "dom" }],
      paths: ["lib/xchart-pro/liquidity/dom.ts", "components/chart/pro/dom-panel.tsx", "app/api/charts/depth/route.ts"], packages: ["B.39"],
    },
    proposal: "XLiquidity DOM (original): depth ladder from the documented Dhan depth feed, read-only, no order entry.",
    dependencies: ["B.32", "B.33"], feasibility: "Feasible once the depth feed is integrated and owner-tested; 200-level depth may need a separate paid tier (not purchased).",
    packages: ["B.39"],
    acceptance: ["Depth shown as resting liquidity, never executed volume", "Read-only; no live trading", "Feed gaps and staleness shown"],
    status: "partial",
  },
  {
    n: 19, name: "Demo Trading", category: "General Features", sources: [OFFERS],
    publicPurpose: "Trade with simulated money.",
    verified: [NAME_ONLY], unverified: "Fill model.",
    requiredData: ["Live or delayed quotes"], data: "available", dataNote: "Quotes are available through the existing broker quote integration.",
    publicMethodology: "Not applicable.",
    equivalent: {
      summary: "Paper trading engine and page (simulated positions on current quotes, no broker orders), and XReplay PRO (B.68): simulated trading from the chart during replay, sharing the paper engine's fill rules (extended with stop orders) and accounting, labelled simulated on every screen.",
      uses: [{ label: "Paper trading", href: "/ai-intelligence/paper" }, { label: "Replay, then Trade (simulated)", action: "replay" }],
      paths: ["lib/intelligence/paper/engine.ts", "lib/intelligence/paper/store.ts", "lib/xchart-pro/replay/xreplay-pro.ts", "components/chart/pro/xreplay-trade.tsx"], packages: ["B.68"],
    },
    proposal: "XReplay PRO simulated trading from the chart (original), sharing the paper engine.",
    dependencies: ["B.27"], feasibility: "Live: paper trading page and XReplay PRO (B.68). Neither has any path to a broker.",
    packages: ["B.68"],
    acceptance: ["Clearly labelled simulated", "Never routes to a broker"],
    status: "equivalent",
  },
  {
    n: 20, name: "Portfolio Risk Manager", category: "General Features", sources: [OFFERS],
    publicPurpose: "Account-level risk limits and monitoring.",
    verified: [NAME_ONLY], unverified: "Whether it enforces limits on live orders.",
    requiredData: ["Positions", "Prices", "Volatility"], data: "available", dataNote: "Prices and computed volatility are available; positions come from paper trading or a connected broker.",
    publicMethodology: "Not applicable.",
    equivalent: {
      summary: "XRisk planner on the chart (entry, stop, size and costs per trade) and the 4.1A portfolio optimisation foundation. B.65 XPortfolio Risk Manager (original): paper-account and manually entered positions with gross, net and concentration, historical-simulation and parametric one-day VaR and ES at 95% and 99% (the quant engine's definitions, cross-checked against it), sample-covariance correlations and Euler risk contributions, diversification reference cases, linear and replayed stress tests, and user-set limits shown as breaches; plus a descriptive journal of paper fills. Monitoring only: it never places, changes or blocks orders. Options are listed but left out of the return-based figures.",
      uses: [{ label: "XRisk planner", action: "xrisk" }, { label: "XPortfolio Risk Manager", action: "portfolio-risk" }, { label: "Trade journal", action: "trade-journal" }],
      paths: ["lib/xchart-pro/risk/xrisk.ts", "lib/intelligence/risk/sizing.ts", "lib/xchart-pro/risk/portfolio.ts"], packages: ["B.25", "B.65"],
    },
    proposal: "XPortfolio Risk Manager (original): portfolio exposure, correlation-aware risk and limit breaches as alerts. Monitoring only; it never places or blocks orders.",
    dependencies: ["B.25"], feasibility: "Feasible as research and alerts.",
    packages: ["B.65"],
    acceptance: ["Research and alerts only, no order control", "Risk figures reproducible from inputs"],
    status: "equivalent",
  },
  {
    n: 21, name: "Trade Copier — Beta", category: "General Features", sources: [OFFERS],
    publicPurpose: "Copy trades between accounts.",
    verified: [NAME_ONLY], unverified: "All behaviour.",
    requiredData: ["Broker order APIs"], data: "not-applicable", dataNote: "Not a data question: it places live orders.",
    publicMethodology: "Not applicable.",
    equivalent: { summary: "None, by design.", uses: [], paths: [], packages: [] },
    proposal: "Not implemented. Live trading and Trade Copier stay disabled under the governance rules; any future work needs explicit authorisation (Section 10).",
    dependencies: [], feasibility: "Excluded by governance.",
    packages: [],
    acceptance: ["Stays disabled; no code path places copied orders"],
    status: "excluded",
  },
  {
    n: 22, name: "Deep Templates", category: "General Features", sources: [OFFERS],
    publicPurpose: "Saved chart templates.",
    verified: [NAME_ONLY], unverified: "Template contents and sharing.",
    requiredData: [], data: "not-applicable", dataNote: "No market data needed.",
    publicMethodology: "Not applicable.",
    equivalent: {
      summary: "Named saved charts (up to 4 charts side by side, stacked or in grids, saved to the account and reopened from the Charts dropdown), layout presets, indicator templates and drawing style templates; XTemplates (B.67) saves the whole workspace (chart type, indicators with styles, multi-chart layout, symbol and crosshair linking, quick toolbar, drawing styles) as a versioned template that is validated on load, previewed before it is applied and moved between browsers as JSON, plus a built-in linked multi-timeframe preset.",
      uses: [{ label: "Workspace templates", action: "workspace-templates" }, { label: "Linked multi-timeframe preset", action: "mtf-preset" }, { label: "Layouts", action: "layout-presets" }, { label: "Indicator templates", action: "indicator-templates" }],
      paths: ["lib/xchart-pro/templates/xtemplates.ts", "lib/xchart-pro/chart-grid.ts", "lib/xchart-pro/chart-store.ts", "lib/xchart-pro/style-templates.ts", "lib/xchart-pro/management.ts"], packages: ["B.02", "B.15", "B.16", "B.31", "B.67"],
    },
    proposal: "XTemplates (original) adds whole-workspace templates and import/export.",
    dependencies: ["B.16"], feasibility: "Live (B.67). Templates are kept in the browser and exported as files; account sync would need a new table and is not built.",
    packages: ["B.67"],
    acceptance: ["Templates validated on load", "Versioned for compatibility"],
    status: "equivalent",
  },
  {
    n: 23, name: "24/7 Support", category: "General Features", sources: [OFFERS],
    publicPurpose: "Round-the-clock customer support.",
    verified: [NAME_ONLY], unverified: "Channels and response times.",
    requiredData: [], data: "not-applicable", dataNote: "A service, not data.",
    publicMethodology: "Not applicable.",
    equivalent: { summary: "None (a business service).", uses: [], paths: [], packages: [] },
    proposal: "Business decision outside this programme (Section 10).",
    dependencies: [], feasibility: "Not a software capability.", packages: [],
    acceptance: ["Not applicable"],
    status: "non-software",
  },
  {
    n: 24, name: "Freeze Feature", category: "General Features", sources: [OFFERS],
    publicPurpose: "Listed as a general feature; behaviour not publicly described.",
    verified: [NAME_ONLY], unverified: "All behaviour.",
    requiredData: [], data: "not-applicable", dataNote: "Works on data already loaded.",
    publicMethodology: NO_METHOD,
    equivalent: {
      summary: "XFreeze: freezes the chart's bars, chart type, timeframe, indicators and drawings into a SHA-256-hashed, deeply immutable snapshot; reopening verifies the hash and bar checksum and recomputes every indicator output from the stored bars; comparison with the live chart reports revised bars, bars since the freeze and changed state. Other modules are recorded by name only.",
      uses: [{ label: "XFreeze snapshots", action: "xfreeze" }],
      paths: ["lib/xchart-pro/freeze/xfreeze.ts", "lib/xchart-pro/contracts/snapshot.ts", "components/chart/pro/xfreeze-panel.tsx"], packages: ["B.03", "B.66"],
    },
    proposal: "XFreeze (original): an immutable analytical snapshot of the chart (data, studies, drawings, provenance) that can be reopened and compared later.",
    dependencies: ["B.16"], feasibility: "Feasible now.",
    packages: ["B.66"],
    acceptance: ["Snapshot is immutable and hashed", "Reopened snapshot reproduces the same values"],
    status: "equivalent",
  },
  {
    n: 25, name: "AI Assistant and monthly token allocation", category: "Commercial and Educational Features", sources: [OFFERS],
    publicPurpose: "An AI assistant with a monthly token allowance.",
    verified: [NAME_ONLY], unverified: "Model, inputs and grounding.",
    requiredData: ["Validated chart snapshot"], data: "available", dataNote: "Deterministic engines provide the snapshot.",
    publicMethodology: "Not applicable.",
    equivalent: {
      summary: "TradeVision AI annotation and Multi-AI Consensus: grounded readings of a validated snapshot; the token allowance is a commercial term, not replicated.",
      uses: [{ label: "TradeVision on the chart", action: "tradevision" }, { label: "Multi-AI Consensus", action: "consensus" }],
      paths: ["lib/intelligence/tradevision/consensus.ts", "lib/intelligence/ai-providers/consensus.ts"], packages: ["B.28", "B.29"],
    },
    proposal: "Original TradestXPro research history and reports built on the existing consensus engine (4.1G-O).",
    dependencies: ["B.29"], feasibility: "Live; no paid provider activated without authorisation.",
    packages: ["B.29"],
    acceptance: ["AI interprets deterministic values and never invents them", "No confidence presented as probability"],
    status: "equivalent",
  },
  {
    n: 26, name: "Deeptrader Cup", category: "Commercial and Educational Features", sources: [OFFERS],
    publicPurpose: "A trading competition.", verified: [NAME_ONLY], unverified: "Rules.",
    requiredData: [], data: "not-applicable", dataNote: "A service, not data.", publicMethodology: "Not applicable.",
    equivalent: { summary: "None (a commercial event).", uses: [], paths: [], packages: [] },
    proposal: "Business decision outside this programme (Section 10).",
    dependencies: [], feasibility: "Not a software capability.", packages: [], acceptance: ["Not applicable"],
    status: "non-software",
  },
  {
    n: 27, name: "Orderflow Mastery Course", category: "Commercial and Educational Features", sources: [OFFERS],
    publicPurpose: "An educational course.", verified: [NAME_ONLY], unverified: "Content.",
    requiredData: [], data: "not-applicable", dataNote: "A service, not data.", publicMethodology: "Not applicable.",
    equivalent: { summary: "None (education). Methodology documents explain TradestXPro's own studies.", uses: [], paths: [], packages: [] },
    proposal: "Business decision outside this programme (Section 10).",
    dependencies: [], feasibility: "Not a software capability.", packages: [], acceptance: ["Not applicable"],
    status: "non-software",
  },
  {
    n: 28, name: "Discord community", category: "Commercial and Educational Features", sources: [OFFERS],
    publicPurpose: "A user community.", verified: [NAME_ONLY], unverified: "Not applicable.",
    requiredData: [], data: "not-applicable", dataNote: "A service, not data.", publicMethodology: "Not applicable.",
    equivalent: { summary: "None (a community service).", uses: [], paths: [], packages: [] },
    proposal: "Business decision outside this programme (Section 10).",
    dependencies: [], feasibility: "Not a software capability.", packages: [], acceptance: ["Not applicable"],
    status: "non-software",
  },
  {
    n: 29, name: "Profile Framing Sessions", category: "Commercial and Educational Features", sources: [OFFERS],
    publicPurpose: "Live sessions on reading volume profiles.", verified: [NAME_ONLY], unverified: "Content.",
    requiredData: [], data: "not-applicable", dataNote: "A service, not data.", publicMethodology: "Not applicable.",
    equivalent: { summary: "None (a human-led session).", uses: [], paths: [], packages: [] },
    proposal: "Business decision outside this programme (Section 10).",
    dependencies: [], feasibility: "Not a software capability.", packages: [], acceptance: ["Not applicable"],
    status: "non-software",
  },
  {
    n: 30, name: "Weekly market levels", category: "Commercial and Educational Features", sources: [OFFERS],
    publicPurpose: "Levels published weekly for subscribers.", verified: [NAME_ONLY], unverified: "How the levels are chosen.",
    requiredData: [], data: "not-applicable", dataNote: "Analyst content, not data.", publicMethodology: NO_METHOD,
    equivalent: {
      summary: "No analyst content. Computed weekly levels exist (weekly volume profile, previous week high/low), which are calculations, not a substitute for curated levels.",
      uses: [{ label: "Volume intelligence (weekly profile)", action: "xvolume" }],
      paths: ["lib/xchart-pro/analytics/xvolume.ts"], packages: ["B.23"],
    },
    proposal: "Business decision outside this programme (Section 10). TradestXPro does not publish curated levels.",
    dependencies: [], feasibility: "Not a software capability.", packages: [], acceptance: ["Computed levels never presented as curated advice"],
    status: "non-software",
  },
];

/** Expands "B.34–B.36" style ranges; single ids pass through. */
export function expandPackages(ids: string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const m = /^B\.(\d\d)[–-]B?\.?(\d\d)$/.exec(id);
    if (m) for (let i = Number(m[1]); i <= Number(m[2]); i++) out.push(`B.${String(i).padStart(2, "0")}`);
    else out.push(id);
  }
  return out;
}

export function auditSummary(entries: AuditEntry[] = COMPETITIVE_AUDIT): Record<AuditStatus, number> {
  const s: Record<AuditStatus, number> = { equivalent: 0, partial: 0, planned: 0, "blocked-data": 0, excluded: 0, "non-software": 0 };
  for (const e of entries) s[e.status]++;
  return s;
}

/** What a user can open today for an advanced-studies entry (used by the Advanced Studies menu). */
export function usesForStudy(studyId: string): Use[] {
  const seen = new Set<string>();
  const out: Use[] = [];
  for (const e of COMPETITIVE_AUDIT) {
    if (e.study !== studyId || (e.status !== "partial" && e.status !== "equivalent")) continue;
    for (const u of e.equivalent.uses) {
      const k = u.action ?? u.href ?? u.label;
      if (!seen.has(k)) { seen.add(k); out.push(u); }
    }
  }
  return out;
}

const STATUS_LABEL: Record<AuditStatus, string> = {
  equivalent: "Equivalent live", partial: "Partial", planned: "Planned (feasible)", "blocked-data": "Blocked by data",
  excluded: "Excluded (governance)", "non-software": "Not a software capability",
};

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const useText = (u: Use) => (u.href ? `${u.label} (\`${u.href}\`)` : `${u.label} (action \`${u.action}\`)`);

/** The audit document (docs/project/XCHART_DEEPCHARTS_AUDIT.md), generated so that code and document cannot drift. */
export function renderAuditMarkdown(): string {
  const sum = auditSummary();
  const L: string[] = [];
  L.push("# XChart PRO — DeepCharts competitive feature audit (B.31)", "");
  L.push("<!-- Generated by scripts/competitive-audit-md.ts from lib/xchart-pro/competitive-audit.ts. Do not edit by hand. -->", "");
  L.push("Phase 4.1B package B.31 completes the assessment brought forward into B.01 (`XCHART_DEEPCHARTS_COMPARISON.md`). It re-checks the public evidence, maps every feature to what TradestXPro can do **today** (with the code and the menu entry that implement it), and states what is planned, what is blocked by data, and what is excluded.", "");
  L.push("## Evidence method and limits", "");
  L.push(`* Gathered ${AUDIT_EVIDENCE.date}. ${AUDIT_EVIDENCE.method}`);
  L.push("* No proprietary algorithm is known to us. Behaviour not publicly described is listed as unverified. Every proposal is an **original TradestXPro methodology** and is never claimed to reproduce the competitor.");
  L.push("* No competitor text, code or graphics are reused. Competitor names appear only in this audit; the product UI uses TradestXPro module names.");
  L.push("* Official references: " + AUDIT_EVIDENCE.officialReferences.map((u) => `<${u}>`).join(" · "), "");
  L.push("## Summary", "");
  L.push("| Status | Features | Meaning |", "|---|---|---|");
  const meaning: Record<AuditStatus, string> = {
    equivalent: "An original TradestXPro feature covers the documented purpose and is live",
    partial: "Part of the purpose is covered by live features; the rest is planned",
    planned: "Feasible with data we have; not built yet",
    "blocked-data": "Needs market data that is not available or not verified here",
    excluded: "Not permitted under the current governance rules",
    "non-software": "A commercial, educational or community service",
  };
  for (const k of Object.keys(sum) as AuditStatus[]) L.push(`| ${STATUS_LABEL[k]} | ${sum[k]} | ${meaning[k]} |`);
  L.push("");
  L.push("| # | Feature | Status | Data | Available in TradestXPro today | Package |", "|---|---|---|---|---|---|");
  for (const e of COMPETITIVE_AUDIT) {
    const today = e.equivalent.uses.length ? e.equivalent.uses.map(useText).join("; ") : "—";
    L.push(`| ${e.n} | ${cell(e.name)} | ${STATUS_LABEL[e.status]} | ${e.data} | ${cell(today)} | ${e.packages.join(", ") || "—"} |`);
  }
  L.push("");
  let cat = "";
  for (const e of COMPETITIVE_AUDIT) {
    if (e.category !== cat) { cat = e.category; L.push(`## ${cat}`, ""); }
    L.push(`### ${e.n}. ${e.name}`, "", "| Field | Assessment |", "|---|---|");
    const rows: [string, string][] = [
      ["Official feature name", e.name],
      ["Official source", e.sources.join(" · ")],
      ["Publicly documented purpose", e.publicPurpose],
      ["Verified capabilities", e.verified.join(" ")],
      ["Unverified proprietary behaviour", e.unverified],
      ["Required market data", e.requiredData.join("; ") || "None"],
      ["Data availability", `${e.data}: ${e.dataNote}`],
      ["Mathematical methodology available publicly", e.publicMethodology],
      ["Existing TradestXPro equivalent", e.equivalent.summary + (e.equivalent.paths.length ? ` Code: ${e.equivalent.paths.map((p) => `\`${p}\``).join(", ")}.` : "") + (e.equivalent.packages.length ? ` Delivered in ${e.equivalent.packages.join(", ")}.` : "")],
      ["Proposed original implementation", e.proposal],
      ["Dependencies", e.dependencies.join(", ") || "None"],
      ["Feasibility", e.feasibility],
      ["Implementation package", e.packages.join(", ") || "None"],
      ["Acceptance criteria", e.acceptance.join("; ")],
      ["Status", STATUS_LABEL[e.status]],
    ];
    for (const [k, v] of rows) L.push(`| ${k} | ${cell(v)} |`);
    L.push("");
  }
  L.push("## What B.31 does not do", "");
  L.push("* It does not implement order-flow, liquidity or gamma studies; those are B.33–B.64 and are listed above with their blockers.");
  L.push("* It does not mark B.32 (Dhan data assessment) complete; that is `XCHART_DATA_CAPABILITY.md`. The component-level study assessment (B.51) is `XCHART_STUDY_READINESS.md`.");
  L.push("* No counts change: an audit adds no indicator, strategy, detector or drawing tool.", "");
  return L.join("\n");
}
