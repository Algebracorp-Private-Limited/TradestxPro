/**
 * Milestone 9 acceptance matrix (B.70): the status of every advanced-study package B.51–B.70, with what works, what
 * is missing or blocked, and the code, tests and methodology documents that back it. The document
 * docs/project/XCHART_ADVANCED_INTELLIGENCE_ACCEPTANCE.md presents the same rows. Tests check that every cited file
 * exists and that the rows agree with the implementation register.
 *
 * Status definitions (as in B.50):
 * - Complete: implemented, tested and on screen for the data TradestXPro can lawfully obtain today.
 * - Partial: a named part is missing; `missing` says which, and whether it is blocked on data or authorisation.
 * - Blocked: the package needs data or authorisation that is not available; nothing is shown in its place.
 *
 * No study counts as validated: `validatedAdvancedStudies` stays 0 until a study passes an out-of-sample event
 * study on real market data. Synthetic tests prove the code is correct and causal, not that a study has an edge.
 */
export const ACCEPTANCE_STATUSES = ["Complete", "Partial", "Blocked"] as const;
export type AcceptanceStatus = (typeof ACCEPTANCE_STATUSES)[number];

export type AcceptanceRow = {
  id: string; name: string; status: AcceptanceStatus;
  /** What works today, for which data. */
  works: string;
  /** What is missing or blocked, and why ("—" when complete). */
  missing: string;
  code: string[]; tests: string[]; docs: string[];
};

const L = "lib/xchart-pro/", T = "tests/", D = "docs/project/";
const NOT_OOS = "Not validated out of sample on real data.";

export const ADVANCED_ACCEPTANCE: AcceptanceRow[] = [
  {
    id: "B.51", name: "Proprietary study competitive assessment", status: "Complete",
    works: "Component-level assessment of the seven planned studies (83 components): engine and data state of each, checked against the code and the B.32 data-capability register.",
    missing: "—",
    code: [`${L}study-readiness.ts`], tests: [`${T}xchart-pro-study-readiness.test.ts`], docs: [`${D}XCHART_STUDY_READINESS.md`],
  },
  {
    id: "B.52", name: "XFrame Intelligence", status: "Partial",
    works: "Sessions (intraday) or weeks (daily) framed against the previous value area: opening location, acceptance and rejection, migration, composite and higher-timeframe framing, walk-forward outcome tables with sample sizes.",
    missing: `Value areas use the labelled OHLCV approximation; a true profile needs trade data (Blocked: no trade feed). ${NOT_OOS}`,
    code: [`${L}studies/xframe.ts`], tests: [`${T}xchart-pro-xframe.test.ts`], docs: [`${D}XCHART_XFRAME_METHODOLOGY.md`],
  },
  {
    id: "B.53", name: "XReversal Intelligence", status: "Partial",
    works: "Reversals where independent evidence groups agree (failed breakouts, volume exhaustion, candlesticks, OI at daily extremes, modelled gamma walls), tracked from forming to confirmed, invalidated or expired, with outcome frequencies against a baseline.",
    missing: `Absorption, delta divergence, large trades and liquidity withdrawal come only from a loaded trades file or depth recording (Blocked live: no trade feed). ${NOT_OOS}`,
    code: [`${L}studies/xreversal.ts`], tests: [`${T}xchart-pro-xreversal.test.ts`], docs: [`${D}XCHART_XREVERSAL_METHODOLOGY.md`],
  },
  {
    id: "B.54", name: "XMarket Radar", status: "Partial",
    works: "Up to 25 instruments: pressure, relative volume, OI change, trend strength, EWMA volatility, abnormal volume and returns, each ranked across the list and against the instrument's own past (no blended score), with conflicts, alerts and stale instruments listed.",
    missing: "Liquidity strength and gamma concentration are not fetched per instrument (provider rate limits); listed as unavailable.",
    code: [`${L}studies/xradar.ts`, `${L}studies/xradar-run.ts`], tests: [`${T}xchart-pro-xradar.test.ts`], docs: [`${D}XCHART_XRADAR_METHODOLOGY.md`],
  },
  {
    id: "B.55", name: "XVolume Tracker", status: "Partial",
    works: "Volume clusters of each completed session or month joined into persistent zones, followed through forming, confirmed, tested, weakened and invalidated, with test outcomes against baseline bands, migration and multi-timeframe composites.",
    missing: `Zones use the labelled OHLCV profile approximation (true profile Blocked: no trade feed). ${NOT_OOS}`,
    code: [`${L}studies/xvtracker.ts`], tests: [`${T}xchart-pro-xvtracker.test.ts`], docs: [`${D}XCHART_XVTRACKER_METHODOLOGY.md`],
  },
  {
    id: "B.56", name: "XFlow Momentum", status: "Partial",
    works: "Flow velocity, persistence, impact and a causal z-score with momentum episodes and outcomes, on a loaded trades file (classified) or a quote recording (labelled approximate), with a rules backtest.",
    missing: `Live momentum Blocked: no live trade feed. ${NOT_OOS}`,
    code: [`${L}studies/xflowmom.ts`], tests: [`${T}xchart-pro-xflowmom.test.ts`], docs: [`${D}XCHART_XFLOWMOM_METHODOLOGY.md`],
  },
  {
    id: "B.57", name: "XSmart Zones", status: "Partial",
    works: "Zones where independent factors agree (structure, supply/demand, period levels, VWAP, profile, Fibonacci, higher timeframe), de-duplicated by factor group, with a documented 0–100 strength rank, lifecycle, invalidation and random-level controls.",
    missing: `OI and modelled gamma enter as current snapshots only (no history); flow and liquidity factors only from loaded files. ${NOT_OOS}`,
    code: [`${L}studies/xsmartzones.ts`], tests: [`${T}xchart-pro-xsmartzones.test.ts`], docs: [`${D}XCHART_XSMARTZONES_METHODOLOGY.md`],
  },
  {
    id: "B.58", name: "XEffort Intelligence", status: "Partial",
    works: "Movement per unit of volume and of OI change, scaled by the instrument's median and ranked against its own past, with labelled OHLCV absorption proxies.",
    missing: `Delta efficiency and liquidity resistance need a loaded trades or depth file (Blocked live: no trade or depth stream). ${NOT_OOS}`,
    code: [`${L}studies/xeffort.ts`], tests: [`${T}xchart-pro-xeffort.test.ts`], docs: [`${D}XCHART_XEFFORT_METHODOLOGY.md`],
  },
  {
    id: "B.59", name: "Advanced XTrade classification", status: "Partial",
    works: "Identified trades from a loaded file classified by past-only size tier, side, tick, bursts and multi-price prints, with horizon-gated post-trade outcomes against an all-print baseline.",
    missing: "Live classification Blocked: no trade or market-by-order feed. Size never identifies participants.",
    code: [`${L}flow/xtrade.ts`], tests: [`${T}xchart-pro-xtrade.test.ts`], docs: [`${D}XCHART_XTRADE_METHODOLOGY.md`],
  },
  {
    id: "B.60", name: "XPattern Builder", status: "Partial",
    works: "Bar patterns as declarative, strictly validated data run by a fixed causal evaluator (never executed code), with plain-language descriptions, chart matches and JSON import and export.",
    missing: "User patterns are kept in the browser; account sync needs a database migration (Blocked: migration authorisation).",
    code: [`${L}patterns/xpattern.ts`], tests: [`${T}xchart-pro-xpattern.test.ts`], docs: [`${D}XCHART_XPATTERN_BUILDER_METHODOLOGY.md`],
  },
  {
    id: "B.61", name: "Automatic pattern backtesting", status: "Complete",
    works: "Event study of a pattern from the next bar's open, de-clustered and net of cost, against an all-bars baseline, with ATR exits, excursions, in- and out-of-sample split, walk-forward folds and past-only regimes; labelled historical simulation.",
    missing: "—",
    code: [`${L}patterns/pattern-backtest.ts`], tests: [`${T}xchart-pro-pattern-backtest.test.ts`], docs: [`${D}XCHART_PATTERN_BACKTEST_METHODOLOGY.md`],
  },
  {
    id: "B.62", name: "XGamma Chain", status: "Complete",
    works: "One expiry's chain with observed OI, OI change, volume and prices visually separated from derived IV, modelled Greeks (checked against QuantLib) and per-strike modelled exposure under stated sign scenarios.",
    missing: "—",
    code: [`${L}gamma/chain.ts`], tests: [`${T}xchart-pro-xgamma-chain.test.ts`], docs: [`${D}XCHART_XGAMMA_CHAIN_METHODOLOGY.md`],
  },
  {
    id: "B.63", name: "XGamma Prime", status: "Partial",
    works: "Modelled walls and flip with an IV × sign uncertainty grid, user-recorded daily level snapshots, and a causal out-of-sample touch and hold study against matched control levels.",
    missing: "No stored option-chain history: the level study starts from the snapshots the user records, and gives no verdict below 15 out-of-sample touches.",
    code: [`${L}gamma/prime.ts`], tests: [`${T}xchart-pro-xgamma-prime.test.ts`], docs: [`${D}XCHART_XGAMMA_PRIME_METHODOLOGY.md`],
  },
  {
    id: "B.64", name: "XGamma Institutional research", status: "Complete",
    works: "Modelled exposure across up to six expiries with every sign scenario side by side and a sign-dependence flag, roll-off, strike totals across expiries, and the user's own positions with known sign.",
    missing: "—",
    code: [`${L}gamma/institutional.ts`], tests: [`${T}xchart-pro-xgamma-institutional.test.ts`], docs: [`${D}XCHART_XGAMMA_INSTITUTIONAL_METHODOLOGY.md`],
  },
  {
    id: "B.65", name: "XPortfolio Risk Manager", status: "Complete",
    works: "Paper and manual positions: exposure and concentration, historical and parametric one-day VaR and ES (the quant engine's definitions), correlations, Euler risk contributions, stress tests and limits reported as breaches. Monitoring only.",
    missing: "—",
    code: [`${L}risk/portfolio.ts`], tests: [`${T}xchart-pro-xportfolio-risk.test.ts`], docs: [`${D}XCHART_XPORTFOLIO_RISK_METHODOLOGY.md`],
  },
  {
    id: "B.66", name: "XFreeze and analytical snapshots", status: "Partial",
    works: "Hashed, immutable chart snapshots (bars, chart type, indicators, drawings); reopening verifies the hash and bar checksum and recomputes every indicator output; comparison with the live chart reports revisions.",
    missing: "Module outputs other than indicators are recorded by name only, not recomputed.",
    code: [`${L}freeze/xfreeze.ts`], tests: [`${T}xchart-pro-xfreeze.test.ts`], docs: [`${D}XCHART_XFREEZE_METHODOLOGY.md`],
  },
  {
    id: "B.67", name: "XTemplates and workspace management", status: "Partial",
    works: "Versioned workspace templates validated on load and previewed before they apply, JSON import and export, chart linking by symbol and crosshair.",
    missing: "Templates are kept in the browser; account sync needs a database migration (Blocked: migration authorisation).",
    code: [`${L}templates/xtemplates.ts`], tests: [`${T}xchart-pro-xtemplates.test.ts`], docs: [`${D}XCHART_XTEMPLATES_METHODOLOGY.md`],
  },
  {
    id: "B.68", name: "XReplay PRO and simulated trading", status: "Partial",
    works: "Simulated market, limit, stop and bracket orders during bar replay, filled on later bars only by the paper engine's rules, with slippage, NSE charges, rewind, blotter and statistics. Browser only; never routed to a broker.",
    missing: "Tick replay Blocked: no tick history.",
    code: [`${L}replay/xreplay-pro.ts`], tests: [`${T}xchart-pro-xreplay-pro.test.ts`], docs: [`${D}XCHART_XREPLAY_PRO_METHODOLOGY.md`],
  },
  {
    id: "B.69", name: "Advanced study strategy integration", status: "Partial",
    works: "Six rule operands over XFrame, XReversal, XMarket Radar, XEffort, XSmart Zones and XVolume Tracker (prefix-tested) and six strategies in the main registry: chart signals, tester, optimiser, compare and builder.",
    missing: "XFlow Momentum operands Blocked (no trade feed on chart bars); XGamma operands Blocked (no option-chain history).",
    code: [`${L}strategy/study-indicators.ts`, `${L}strategy/study-strategies.ts`], tests: [`${T}xchart-pro-study-strategies.test.ts`], docs: [`${D}XCHART_STUDY_STRATEGIES_METHODOLOGY.md`],
  },
  {
    id: "B.70", name: "Final advanced intelligence acceptance", status: "Complete",
    works: "This matrix; end-to-end acceptance tests across the milestone; synthetic benchmarks; register reconciliation of B.01–B.69 against the merged pull requests and production deployments.",
    missing: "—",
    code: [`${L}advanced-acceptance.ts`, "scripts/advanced-bench.ts"], tests: [`${T}xchart-pro-advanced-acceptance.test.ts`], docs: [`${D}XCHART_ADVANCED_INTELLIGENCE_ACCEPTANCE.md`],
  },
];
