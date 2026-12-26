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
  delivered: { landing: boolean; workspace: boolean; toolbar: boolean; module: boolean };
};

const surfaces = (c: string) => ({ lightSurface: mixHex(c, "#FFFFFF", 0.05), darkSurface: mixHex(c, "#0B0F17", 0.2) });
const notDelivered = { landing: false, workspace: false, toolbar: false, module: false };

function product(p: Omit<SuiteProduct, "colour" | "lightSurface" | "darkSurface" | "route" | "entitlement" | "delivered">): SuiteProduct {
  const colour = SUITE_COLORS[p.name];
  return { ...p, colour, ...surfaces(colour), route: `/charts/${p.id}`, entitlement: { id: `xchart.suite.${p.id}`, enforced: false }, delivered: { ...notDelivered } };
}

export const SUITE_PRODUCTS: readonly SuiteProduct[] = [
  product({ id: "xpredictor", name: "XPredictor", tagline: "Reversal zones, targets and stops from price and time projections",
    description: "Combines Fibonacci, Gann and pitchfork projections with reversal and smart-zone studies into candidate reversal zones, then states the target, stop and position size, with how often similar targets were reached in the past.",
    data: { required: ["ohlcv"], optional: ["volume"] }, services: [],
    engines: ["ENG-AUTO", "ENG-STUDIES", "ENG-RISK", "ENG-STRAT-TEST", "ENG-VP", "ENG-PAT-PY"],
    readiness: { code: "S3", summary: "The projection, zone, sizing and target-frequency engines exist; their combination into reversal zones is not built yet.", limitations: ["Historical hit rates are frequencies with intervals, not probabilities."] } }),
  product({ id: "xwave", name: "XWave", tagline: "Wave counts, market structure and harmonic patterns",
    description: "Candidate wave counts with alternatives, break of structure and change of character, and harmonic patterns, each marked forming, confirmed or invalidated on completed bars only.",
    data: { required: ["ohlcv"], optional: [] }, services: ["quant-engine"],
    engines: ["ENG-PAT-PY", "ENG-MTF", "ENG-DRAW", "ENG-AUTO"],
    readiness: { code: "S6", summary: "Manual wave tools work; the automatic wave, structure and harmonic detectors run in the quant engine, which is not hosted.", limitations: ["Automatic detectors unavailable until the quant engine is hosted.", "No alternative-count ranking yet."] } }),
  product({ id: "xtrend", name: "XTrend", tagline: "Multi-timeframe trend from independent evidence",
    description: "Reads trend on several timeframes from completed bars, groups the evidence (trend, momentum, structure, volume) so one family cannot outvote the rest, and allows a neutral result.",
    data: { required: ["ohlcv"], optional: ["volume"] }, services: [],
    engines: ["ENG-MTF", "ENG-SIG", "ENG-CONS", "ENG-IND"],
    readiness: { code: "S4", summary: "The multi-timeframe evidence engine exists but is shown only on an owner-only research page.", limitations: [] } }),
  product({ id: "xforecast", name: "XForecast", tagline: "Forecast ranges with measured out-of-sample error",
    description: "Empirical volatility cones, regression and ATR ranges and Monte Carlo paths, each with its out-of-sample coverage, so the width of a range is checked against what actually happened.",
    data: { required: ["ohlcv"], optional: [] }, services: ["quant-engine"],
    engines: ["ENG-FCAST", "ENG-QUANT", "ENG-SEASON"],
    readiness: { code: "S3", summary: "The empirical cone with coverage exists; regression/ATR panels are not built and ARIMA/GARCH need the quant engine.", limitations: ["A range is an empirical interval, not a guarantee."] } }),
  product({ id: "xscript", name: "XScript", tagline: "A safe scripting workspace for indicators and signals",
    description: "Write indicators, signals and scans in XScript, a sandboxed language with no access to the system, files or network, and send the result to the chart or the strategy tester.",
    data: { required: ["ohlcv"], optional: [] }, services: [],
    engines: ["ENG-XSCRIPT", "ENG-IND"],
    readiness: { code: "S3", summary: "The sandboxed interpreter and lab exist; the IDE, saved scripts and strategy output are not built.", limitations: ["XScript is its own language; it is not compatible with other charting languages."] } }),
  product({ id: "xstrategy", name: "XStrategy", tagline: "Build, backtest and compare technical strategies",
    description: "The strategy library, no-code builder, tester and optimiser in one workspace, on the platform's single causal backtesting engine with costs and slippage.",
    data: { required: ["ohlcv"], optional: ["volume"] }, services: [],
    engines: ["ENG-STRAT", "ENG-STRAT-BUILD", "ENG-STRAT-TEST", "ENG-STRAT-FLOW", "ENG-XPAT"],
    readiness: { code: "S2", summary: "Library, builder, tester and optimiser exist inside XChart PRO; no dedicated workspace yet.", limitations: ["Separate from Strategy AI; backtests are historical simulations, not forecasts."] } }),
  product({ id: "xquant", name: "XQuant", tagline: "Statistics, volatility models and portfolio analytics",
    description: "Stationarity, cointegration, regression, volatility models, regimes, Monte Carlo and portfolio risk, with any simulated result labelled as such.",
    data: { required: ["ohlcv"], optional: ["option-chain", "greeks"] }, services: ["quant-engine"],
    engines: ["ENG-QUANT", "ENG-RISK", "ENG-IND", "ENG-OPT"],
    readiness: { code: "S6", summary: "The quant engine is written and tested but not hosted; TypeScript statistics and portfolio risk work.", limitations: ["Most models need the quant engine, which needs owner approval to host."] } }),
  product({ id: "xmatrix", name: "XMatrix", tagline: "Correlation and relationship matrices on aligned data",
    description: "Correlation, beta and covariance across a set of instruments, computed only on matching dates and flagged when any series is stale or too short.",
    data: { required: ["ohlcv"], optional: [] }, services: [],
    engines: ["ENG-IND", "ENG-QUANT"],
    readiness: { code: "S8", summary: "Only pairwise statistics exist; the matrix engine and view are not built.", limitations: ["Correlation describes the past sample and changes over time."] } }),
  product({ id: "xcycle", name: "XCycle", tagline: "Cycles, seasonality and expiry studies",
    description: "Dominant cycles from a periodogram with a significance test, seasonal and expiry-week behaviour, and turning windows evaluated against history.",
    data: { required: ["ohlcv"], optional: ["session-calendar"] }, services: ["quant-engine"],
    engines: ["ENG-CYCLE", "ENG-SEASON", "ENG-AUTO", "ENG-DRAW"],
    readiness: { code: "S3", summary: "The dominant-cycle engine and cycle tools exist; seasonality and expiry studies are not on the chart yet.", limitations: ["A turning window is a time range to watch, not a prediction."] } }),
  product({ id: "xflow", name: "XFlow", tagline: "Volume, open interest, order flow and liquidity",
    description: "XVolume, XInterest, XLiquidity, XTape, XFrame, XVolume Tracker, XFlow Momentum, XEffort, XGamma, footprint, DOM and heatmaps in one place, each stating the data it was computed from.",
    data: { required: ["ohlcv", "volume"], optional: ["oi", "depth", "trades", "classified-trades", "option-chain", "greeks"] }, services: ["feed-recorder", "broker-session"],
    engines: ["ENG-XVOL", "ENG-XOI", "ENG-STUDIES", "ENG-FLOW", "ENG-REC", "ENG-LIQ", "ENG-GAMMA", "ENG-MICRO"],
    readiness: { code: "S5", summary: "Bar-based studies work; footprint, tape and DOM need trade or depth data that is not hosted yet.", limitations: ["Trade-level views show nothing until real trade or depth data is available; nothing is simulated."] } }),
  product({ id: "xrotation", name: "XRotation", tagline: "Relative strength and momentum rotation",
    description: "Relative strength against a benchmark and its momentum, plotted as rotation through four quadrants with recent trails, using documented formulas of this platform.",
    data: { required: ["ohlcv"], optional: [] }, services: [],
    engines: ["ENG-ROT", "ENG-IND"],
    readiness: { code: "S7", summary: "Two table-only rotation functions exist on owner-only pages; the rotation chart and a single core are not built.", limitations: [] } }),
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
