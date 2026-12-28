/**
 * XChart Suite product registry (XA.02). The single source for the 11 analytical products: identity, colours,
 * surfaces, route, data needs, entitlement id, the existing engines each product is built on, and an honest
 * readiness. Pure data and functions: no Next.js, UI state, database, broker credentials or AI.
 *
 * Readiness mirrors docs/project/XA_IMPLEMENTATION_REGISTER.json (checked by tests/xa-products.test.ts) and
 * describes what exists today, not what the product will be. `delivered` records which XA packages have actually
 * shipped for the product; a flag may be set only when the matching route or module exists (also tested).
 */
import { SUITE_COLORS, mixHex, type SuiteProductName } from "../xchart-pro/tokens.ts";
import type { DataCapability } from "../xchart-pro/contracts/market-data.ts";

export const SUITE_VERSION = "xchart-suite-0.1";
export const SUITE_ROUTE = "/charts/suite";
export const PRO_ROUTE = "/charts";

/** The nine audit classes (XA.01), by code. */
export const READINESS_CLASSES = {
  S1: "Existing and verified operational",
  S2: "Existing and implemented but not runtime verified",
  S3: "Existing and partially functional",
  S4: "Existing but not visible in the interface",
  S5: "Existing but data dependent",
  S6: "Existing but deployment pending",
  S7: "Duplicate",
  S8: "Missing",
  S9: "Blocked",
} as const;
export type ReadinessCode = keyof typeof READINESS_CLASSES;

export type SuiteService = "quant-engine" | "feed-recorder" | "broker-session";

export type SuiteProduct = {
  id: string;
  name: SuiteProductName;
  /** One line for cards and the navigation. */
  tagline: string;
  /** What the product does, in plain words; no performance claims. */
  description: string;
  colour: string;
  /** Opaque tinted surfaces for cards and headers on the light and dark themes. */
  lightSurface: string;
  darkSurface: string;
  route: string;
  /** Data the product cannot run without, and data that unlocks more of it. */
  data: { required: readonly DataCapability[]; optional: readonly DataCapability[] };
  /** External services some features need (shown as limitations while unavailable). */
  services: readonly SuiteService[];
  /**
   * Entitlement id for the server-side check. `enforced: false` until the owner approves an entitlement matrix
   * (audit decision DEC-1): nothing a user can use today is newly blocked.
   */
  entitlement: { id: string; enforced: false };
  /** Existing engines (XA register ids) the product reuses; no second calculation engine. */
  engines: readonly string[];
  readiness: { code: ReadinessCode; summary: string; limitations: readonly string[] };
  /** What exists in the platform today and what is still missing (the XA register's `existing` and `gaps`). */
  today: readonly string[];
  missing: readonly string[];
  delivered: { landing: boolean; workspace: boolean; toolbar: boolean; module: boolean };
};

const surfaces = (c: string) => ({ lightSurface: mixHex(c, "#FFFFFF", 0.05), darkSurface: mixHex(c, "#0B0F17", 0.2) });
const DELIVERED = { landing: true, workspace: true, toolbar: true, module: false };
/** Products whose module engine (lib/xchart-suite/engines) has shipped; kept equal to MODULE_ENGINES by a test. */
export const MODULES_DELIVERED: readonly string[] = ["xpredictor", "xwave", "xtrend", "xforecast", "xscript", "xstrategy", "xquant", "xcycle", "xmatrix", "xrotation", "xflow"];

function product(p: Omit<SuiteProduct, "colour" | "lightSurface" | "darkSurface" | "route" | "entitlement" | "delivered">): SuiteProduct {
  const colour = SUITE_COLORS[p.name];
  return { ...p, colour, ...surfaces(colour), route: `/charts/${p.id}`, entitlement: { id: `xchart.suite.${p.id}`, enforced: false }, delivered: { ...DELIVERED, module: MODULES_DELIVERED.includes(p.id) } };
}

export const SUITE_PRODUCTS: readonly SuiteProduct[] = [
  product({ id: "xpredictor", name: "XPredictor", tagline: "Reversal zones, targets and stops from price and time projections",
    description: "Combines Fibonacci, Gann and pitchfork projections with reversal and smart-zone studies into candidate reversal zones, then states the target, stop and position size, with how often similar targets were reached in the past.",
    data: { required: ["ohlcv"], optional: ["volume"] }, services: [],
    engines: ["ENG-AUTO", "ENG-STUDIES", "ENG-RISK", "ENG-STRAT-TEST", "ENG-VP", "ENG-PAT-PY"],
    today: ["Fibonacci, Gann and pitchfork projection drawings in XChart PRO", "XReversal and XSmart Zones studies in XChart PRO", "Position sizing and trading costs in the strategy tester", "Target-hit and stop-hit rates with confidence intervals in the strategy tester"],
    missing: ["Volume, open-interest and order-flow evidence inside the zones (price only today)", "Production verification of the module"],
    readiness: { code: "S2", summary: "Reversal zones from three independent price methods and a time window, with each method's past hit share on the instrument compared with chance.", limitations: ["Historical hit rates are frequencies with intervals, not probabilities.", "On many instruments the zones are not distinguishable from chance; the workspace says so."] } }),
  product({ id: "xwave", name: "XWave", tagline: "Wave counts, market structure and harmonic patterns",
    description: "Candidate wave counts with alternatives, break of structure and change of character, and harmonic patterns, each marked forming, confirmed or invalidated on completed bars only.",
    data: { required: ["ohlcv"], optional: [] }, services: ["quant-engine"],
    engines: ["ENG-PAT-PY", "ENG-MTF", "ENG-DRAW", "ENG-AUTO"],
    today: ["Five manual Elliott wave drawing tools in XChart PRO", "Break-of-structure and change-of-character marks from swing pivots", "Impulse-wave and harmonic-pattern detectors written for the quant service (not hosted yet)"],
    missing: ["Break-of-structure and change-of-character marks in this workspace", "Harmonic detectors (need the quant service, not hosted yet)", "Diagonals, triangles and complex corrections", "Production verification of the module"],
    readiness: { code: "S2", summary: "Rule-based impulse and A-B-C counts on confirmed swings, ranked by guidelines, each forming, confirmed or invalidated on completed bars; invalidated counts stay in the history.", limitations: ["Wave counts are interpretive; other valid counts exist.", "The ranking counts guidelines met; it is not a probability."] } }),
  product({ id: "xtrend", name: "XTrend", tagline: "Multi-timeframe trend from independent evidence",
    description: "Reads trend on several timeframes from completed bars, groups the evidence (trend, momentum, structure, volume) so one family cannot outvote the rest, and allows a neutral result.",
    data: { required: ["ohlcv"], optional: ["volume"] }, services: [],
    engines: ["ENG-MTF", "ENG-SIG", "ENG-CONS", "ENG-IND"],
    today: ["Multi-timeframe evidence groups that can end neutral (shown on a private page today)", "The indicator signal registry and consensus count in XChart PRO"],
    missing: ["Derivatives, breadth and pattern groups in this workspace", "Production verification of the module"],
    readiness: { code: "S2", summary: "Independent evidence groups on the chart's timeframe and its higher frames, built from completed periods only; a neutral outcome is reported when they do not agree.", limitations: ["A count of agreeing groups, not a probability or a forecast."] } }),
  product({ id: "xforecast", name: "XForecast", tagline: "Forecast ranges with measured out-of-sample error",
    description: "Empirical volatility cones, regression and ATR ranges and Monte Carlo paths, each with its out-of-sample coverage, so the width of a range is checked against what actually happened.",
    data: { required: ["ohlcv"], optional: [] }, services: ["quant-engine"],
    engines: ["ENG-FCAST", "ENG-QUANT", "ENG-SEASON"],
    today: ["Automatic empirical forecast cone in XChart PRO, with its out-of-sample coverage", "The regression channel drawing tool in XChart PRO", "Monte Carlo, ARIMA, ETS and GARCH models written for the quant service (not hosted yet)"],
    missing: ["ARIMA, ETS and GARCH forecasts in this workspace (they run in the quant service from XChart PRO)"],
    readiness: { code: "S2", summary: "An empirical range for the next bars with its out-of-sample coverage at past origins, the midpoint error against no-change, and the past misses of the 80% band.", limitations: ["A range is an empirical interval, not a guarantee or a direction.", "ARIMA and GARCH run in the quant service, not in this workspace's engine."] } }),
  product({ id: "xscript", name: "XScript", tagline: "A safe scripting workspace for indicators and signals",
    description: "Write indicators, signals and scans in XScript, a sandboxed language with no access to the system, files or network, and send the result to the chart or the strategy tester.",
    data: { required: ["ohlcv"], optional: [] }, services: [],
    engines: ["ENG-XSCRIPT", "ENG-IND"],
    today: ["XScript Lab in XChart PRO: a sandboxed script language with 51 functions"],
    missing: ["Version history for saved scripts", "Sending script signals to the strategy tester"],
    readiness: { code: "S2", summary: "XScript Lab in the workspace, and the built-in example scripts run as a module on this chart or across an index, listing each script's signals and plot values.", limitations: ["XScript is its own language; it is not compatible with other charting languages.", "Your own scripts run in XScript Lab; the index run uses the built-in examples."] } }),
  product({ id: "xstrategy", name: "XStrategy", tagline: "Build, backtest and compare technical strategies",
    description: "The strategy library, no-code builder, tester and optimiser in one workspace, on the platform's single causal backtesting engine with costs and slippage.",
    data: { required: ["ohlcv"], optional: ["volume"] }, services: [],
    engines: ["ENG-STRAT", "ENG-STRAT-BUILD", "ENG-STRAT-TEST", "ENG-STRAT-FLOW", "ENG-XPAT"],
    today: ["72 strategies with a no-code builder, tester, optimiser and comparison in XChart PRO"],
    missing: ["The no-code builder and the optimiser in this workspace (both are in XChart PRO)"],
    readiness: { code: "S2", summary: "Six library strategies backtested on the platform strategy engine, on this chart or across an index: trades, win share with its interval, net return against buy-and-hold, drawdown and the current position.", limitations: ["Separate from Strategy AI; backtests are historical simulations, not forecasts.", "Default parameters; optimisation is in XChart PRO."] } }),
  product({ id: "xquant", name: "XQuant", tagline: "Statistics, volatility models and portfolio analytics",
    description: "Stationarity, cointegration, regression, volatility models, regimes, Monte Carlo and portfolio risk, with any simulated result labelled as such.",
    data: { required: ["ohlcv"], optional: ["option-chain", "greeks"] }, services: ["quant-engine"],
    engines: ["ENG-QUANT", "ENG-RISK", "ENG-IND", "ENG-OPT"],
    today: ["Statistics indicators and portfolio risk in XChart PRO", "41 statistical models in the quant service, now hosted and running in shadow mode while its results are compared with the platform's own"],
    missing: ["The quant service's models in this workspace (it is in shadow validation; its results are not shown to users until that passes)"],
    readiness: { code: "S2", summary: "Return statistics on this chart or across an index: annualised volatility, tails (Jarque–Bera), serial dependence (autocorrelation, Ljung–Box), the variance ratio, the z-score and drawdown.", limitations: ["Descriptive tests on past returns, not forecasts.", "ARIMA, GARCH, stationarity and regime models run in the quant service, which is in shadow validation."] } }),
  product({ id: "xmatrix", name: "XMatrix", tagline: "Correlation and relationship matrices on aligned data",
    description: "Correlation, beta and covariance across a set of instruments, computed only on matching dates and flagged when any series is stale or too short.",
    data: { required: ["ohlcv"], optional: [] }, services: [],
    engines: ["ENG-IND", "ENG-QUANT"],
    today: ["Correlation, covariance and beta calculations in the indicator library (not on the chart yet: it has no second, benchmark series)"],
    missing: ["Rolling-correlation history charts (the matrix shows the full and recent windows)"],
    readiness: { code: "S2", summary: "A correlation matrix of up to four instruments on aligned, fresh daily returns, with 95% intervals, the recent-window value beside each pair and each instrument's beta; nothing is computed on unmatched or stale data.", limitations: ["Correlation describes the past sample and changes over time; it is not causation."] } }),
  product({ id: "xcycle", name: "XCycle", tagline: "Cycles, seasonality and expiry studies",
    description: "Dominant cycles from a periodogram with a significance test, seasonal and expiry-week behaviour, and turning windows evaluated against history.",
    data: { required: ["ohlcv"], optional: ["session-calendar"] }, services: ["quant-engine"],
    engines: ["ENG-CYCLE", "ENG-SEASON", "ENG-AUTO", "ENG-DRAW"],
    today: ["Automatic dominant-cycle drawing in XChart PRO, shown only when the cycle is statistically significant", "Cycle drawing tools in XChart PRO"],
    missing: ["Expiry-cycle studies", "A history of how past turning windows worked out"],
    readiness: { code: "S2", summary: "The dominant cycle tested against red noise, the next turning window when a cycle is significant, and a calendar-month table on daily bars, on this chart or across an index.", limitations: ["A turning window is a time range to watch, not a prediction."] } }),
  product({ id: "xflow", name: "XFlow", tagline: "Volume, open interest, order flow and liquidity",
    description: "XVolume, XInterest, XLiquidity, XTape, XFrame, XVolume Tracker, XFlow Momentum, XEffort, XGamma, footprint, DOM and heatmaps in one place, each stating the data it was computed from.",
    data: { required: ["ohlcv", "volume"], optional: ["oi", "depth", "trades", "classified-trades", "option-chain", "greeks"] }, services: ["feed-recorder", "broker-session"],
    engines: ["ENG-XVOL", "ENG-XOI", "ENG-STUDIES", "ENG-FLOW", "ENG-REC", "ENG-LIQ", "ENG-GAMMA", "ENG-MICRO"],
    today: ["XVolume, XInterest, XVolume Tracker, XFlow Momentum, XEffort and XFrame studies built from bars, in XChart PRO", "Footprint, delta and CVD on imported or recorded trades", "Market depth views when a connected broker provides depth", "XGamma on verified option chains"],
    missing: ["Recorded trade data for most instruments (the owner's feed recorder covers only what it subscribes to)", "Tape and depth views in this workspace (in XChart PRO)"],
    readiness: { code: "S2", summary: "The XFlow module shows delta, cumulative delta, coverage and price/delta divergences from the owner's recorded broker feed; without recorded data it says so and lists only bar-volume facts.", limitations: ["Data dependent: order flow appears only where real recorded feed data exists; nothing is simulated or inferred from candles."] } }),
  product({ id: "xrotation", name: "XRotation", tagline: "Relative strength and momentum rotation",
    description: "Relative strength against a benchmark and its momentum, plotted as rotation through four quadrants with recent trails, using documented formulas of this platform.",
    data: { required: ["ohlcv"], optional: [] }, services: [],
    engines: ["ENG-ROT", "ENG-IND"],
    today: ["A relative-strength calculation in the indicator library (not on the chart yet: it needs a benchmark series)", "Sector rotation quadrant tables (shown on a private page today)"],
    missing: ["More than three compared instruments at once"],
    readiness: { code: "S2", summary: "Strength and momentum of up to three instruments against the main one, on aligned fresh daily bars, with trails and dated state changes; one shared rotation calculation (lib/ta/rotation.ts) now serves the market brief and cross-asset pages too.", limitations: ["Original formulas (excess return and its change of pace); a reading of the past, not a forecast."] } }),
];

export const SUITE_PRODUCT_BY_ID: Readonly<Record<string, SuiteProduct>> = Object.fromEntries(SUITE_PRODUCTS.map((p) => [p.id, p]));

export function productById(id: string): SuiteProduct | null {
  return SUITE_PRODUCT_BY_ID[id] ?? null;
}

/** Plain-language readiness label for a card: never "available" unless the product's module has shipped. */
export function readinessLabel(p: SuiteProduct): string {
  if (p.delivered.module) return p.readiness.code === "S1" ? "Operational" : "Available";
  switch (p.readiness.code) {
    case "S5": return "Needs data";
    case "S6": return "Awaiting deployment";
    case "S8": return "Planned";
    default: return "In development";
  }
}
