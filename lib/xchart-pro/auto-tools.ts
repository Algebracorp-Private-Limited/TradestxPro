/**
 * Catalogue of automatic analytical drawing tools (B.04+). Each entry runs a causal generator at the chart's last
 * completed bar and returns engine drawings plus the analytical overlays (evidence, methodology, lifecycle), or the
 * explicit reason it is unavailable. Nothing here executes user- or AI-supplied code.
 */
import type { DrawingSpec } from "../xchart-sdk/drawings/types.ts";
import type { AnalyticalOverlay } from "./contracts/overlay.ts";
import type { Result, Unavailable } from "./contracts/provenance.ts";
import type { DataCapability } from "./contracts/market-data.ts";
import type { AutoResult, OBar, Side } from "./analytics/core.ts";
import * as T from "./analytics/trend.ts";

export type AutoRun = { drawings: DrawingSpec[]; overlays: AnalyticalOverlay[]; unavailable: Unavailable[]; summary: string[] };
export type AutoTool = { id: string; name: string; number: number; package: string; requires: DataCapability[]; run(bars: readonly OBar[], asOf: number): AutoRun };

const both = (f: (b: readonly OBar[], a: number, s: Side) => Result<AutoResult>) => (b: readonly OBar[], a: number) => collect([f(b, a, "support"), f(b, a, "resistance")]);
const one = (f: (b: readonly OBar[], a: number) => Result<AutoResult>) => (b: readonly OBar[], a: number) => collect([f(b, a)]);

export function collect(rs: Result<AutoResult>[]): AutoRun {
  const out: AutoRun = { drawings: [], overlays: [], unavailable: [], summary: [] };
  for (const r of rs) {
    if (r.status === "ok") {
      out.drawings.push(...r.value.drawings);
      out.overlays.push(r.value.overlay);
      out.summary.push(Object.entries(r.value.stats).filter(([, v]) => v !== null && v !== "").slice(0, 5).map(([k, v]) => `${k}: ${v}`).join(", "));
    } else out.unavailable.push(r);
  }
  return out;
}

const A = (id: string, number: number, name: string, requires: DataCapability[], run: AutoTool["run"]): AutoTool => ({ id: `auto-${id}`, name, number, package: "B.04", requires, run });

/** B.04 tools 11–30 (standard tools 1–10 are manual drawing tools in the registry). */
export const AUTO_TREND_TOOLS: AutoTool[] = [
  A("swing-trendline", 11, "Automatic swing trendline", ["ohlcv"], both(T.autoSwingTrendline)),
  A("support-zone", 12, "Support zones", ["ohlcv"], one(T.supportZones)),
  A("resistance-zone", 13, "Resistance zones", ["ohlcv"], one(T.resistanceZones)),
  A("supply-zone", 14, "Supply zones", ["ohlcv"], one(T.supplyZones)),
  A("demand-zone", 15, "Demand zones", ["ohlcv"], one(T.demandZones)),
  A("multi-touch", 16, "Multi-touch trendline", ["ohlcv"], both((b, a, s) => T.multiTouchTrendline(b, a, s))),
  A("breakout", 17, "Breakout trendline", ["ohlcv"], both((b, a, s) => T.breakoutTrendline(b, a, s))),
  A("atr-trendline", 18, "ATR-adjusted trendline", ["ohlcv"], both((b, a, s) => T.atrAdjustedTrendline(b, a, s))),
  A("mtf-trendline", 19, "Multi-timeframe trendline (5×)", ["ohlcv"], both((b, a, s) => T.mtfTrendline(b, a, s))),
  A("volume-trendline", 20, "Volume-weighted trendline", ["ohlcv", "volume"], one((b, a) => T.volumeWeightedTrendline(b, a))),
  A("oi-trendline", 21, "OI-confirmed trendline", ["ohlcv", "oi"], both((b, a, s) => T.oiConfirmedTrendline(b, a, s))),
  A("vwap-trendline", 22, "VWAP-aligned trendline", ["ohlcv", "volume"], both((b, a, s) => T.vwapAlignedTrendline(b, a, s))),
  A("regression-trendline", 23, "Regression trendline", ["ohlcv"], one((b, a) => T.regressionTrendline(b, a))),
  A("quantile-trendline", 24, "Quantile trendline (10th / 90th)", ["ohlcv"], both((b, a, s) => T.quantileTrendline(b, a, s))),
  A("adaptive-trendline", 25, "Adaptive trendline", ["ohlcv"], one((b, a) => T.adaptiveTrendline(b, a))),
  A("trend-strength", 26, "Trend strength overlay", ["ohlcv"], one((b, a) => T.trendStrength(b, a))),
  A("trend-exhaustion", 27, "Trend exhaustion overlay", ["ohlcv"], one((b, a) => T.trendExhaustion(b, a))),
  A("liquidity-trendline", 28, "Liquidity-confirmed trendline", ["ohlcv", "depth"], one(() => T.liquidityConfirmedTrendline())),
  A("orderflow-trendline", 29, "Order-flow-confirmed trendline", ["ohlcv", "classified-trades"], one(() => T.orderFlowConfirmedTrendline())),
  A("gamma-trendline", 30, "Gamma-confluence trendline", ["ohlcv", "option-chain", "greeks"], both((b, a, s) => T.gammaConfluenceTrendline(b, a, s))),
];

export const AUTO_TOOLS: AutoTool[] = [...AUTO_TREND_TOOLS];
export const AUTO_TOOL_BY_ID: Readonly<Record<string, AutoTool>> = Object.fromEntries(AUTO_TOOLS.map((t) => [t.id, t]));
