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
import * as C from "./analytics/channel-auto.ts";
import * as F from "./analytics/fib.ts";
import * as PF from "./analytics/pitchfork.ts";
import * as G from "./analytics/gann.ts";
import * as CY from "./analytics/cycle.ts";
import * as FC from "./analytics/forecast.ts";
import type { AnalyticalEngine, EngineModule } from "./contracts/engines.ts";
import { ok } from "./contracts/provenance.ts";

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

const A = (id: string, number: number, name: string, requires: DataCapability[], run: AutoTool["run"], pkg = "B.04"): AutoTool => ({ id: `auto-${id}`, name, number, package: pkg, requires, run });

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

/** B.05 automatic channels (#10, #15–18); channels 1–9 and 11–14 are anchored drawing tools in the registry. */
export const AUTO_CHANNEL_TOOLS: AutoTool[] = [
  A("oi-channel", 10, "OI-confirmed channel", ["ohlcv", "oi"], one((b, a) => C.oiConfirmedChannel(b, a)), "B.05"),
  A("mtf-channel", 15, "Multi-timeframe channel (5×)", ["ohlcv"], one((b, a) => C.mtfChannel(b, a)), "B.05"),
  A("liquidity-channel", 16, "Liquidity channel", ["ohlcv", "depth"], one(() => C.liquidityChannel()), "B.05"),
  A("orderflow-channel", 17, "Order-flow-confirmed channel", ["ohlcv", "classified-trades"], one(() => C.orderFlowChannel()), "B.05"),
  A("gamma-channel", 18, "Gamma-confluence channel", ["ohlcv", "option-chain", "greeks"], one((b, a) => C.gammaChannel(b, a)), "B.05"),
];

/** B.06 automatic Fibonacci tools (#12–22); tools 1–11 are drawing tools in the registry. */
export const AUTO_FIB_TOOLS: AutoTool[] = [
  A("fib-retracement", 12, "Automatic Fibonacci retracement", ["ohlcv"], one((b, a) => F.autoFibRetracement(b, a)), "B.06"),
  A("fib-extension", 13, "Automatic Fibonacci extension", ["ohlcv"], one((b, a) => F.autoFibExtension(b, a)), "B.06"),
  A("fib-mtf", 14, "Multi-timeframe Fibonacci confluence (5×)", ["ohlcv"], one((b, a) => F.mtfFibConfluence(b, a)), "B.06"),
  A("fib-cluster", 15, "Fibonacci cluster zones", ["ohlcv"], one((b, a) => F.fibClusterZones(b, a)), "B.06"),
  A("fib-volume", 16, "Volume-confirmed Fibonacci zones", ["ohlcv", "volume"], one((b, a) => F.volumeConfirmedFibZones(b, a)), "B.06"),
  A("fib-oi", 17, "OI-confirmed Fibonacci zones", ["ohlcv", "oi"], one((b, a) => F.oiConfirmedFib(b, a)), "B.06"),
  A("fib-vwap", 18, "VWAP–Fibonacci confluence", ["ohlcv", "volume"], one((b, a) => F.vwapFibConfluence(b, a)), "B.06"),
  A("fib-liquidity", 19, "Liquidity–Fibonacci confluence", ["ohlcv", "depth"], one(() => F.liquidityFib()), "B.06"),
  A("fib-gamma", 20, "Gamma–Fibonacci confluence", ["ohlcv", "option-chain", "greeks"], one((b, a) => F.gammaFib(b, a)), "B.06"),
  A("fib-stats", 21, "Statistical Fibonacci outcome analysis", ["ohlcv"], one((b, a) => F.fibOutcomeAnalysis(b, a)), "B.06"),
  A("fib-lifecycle", 22, "Fibonacci zone lifecycle", ["ohlcv"], one((b, a) => F.fibLifecycleZones(b, a)), "B.06"),
];

/** B.07 automatic pitchfork tools (#5–12); the four standard pitchforks are drawing tools in the registry. */
export const AUTO_PITCHFORK_TOOLS: AutoTool[] = [
  A("pitchfork", 5, "Automatic pitchfork", ["ohlcv"], one((b, a) => PF.autoPitchfork(b, a)), "B.07"),
  A("pitchfork-multi", 6, "Multi-level pitchfork (two swing degrees)", ["ohlcv"], one((b, a) => PF.multiLevelPitchfork(b, a)), "B.07"),
  A("pitchfork-volume", 7, "Volume-confirmed pitchfork", ["ohlcv", "volume"], one((b, a) => PF.volumeConfirmedPitchfork(b, a)), "B.07"),
  A("pitchfork-oi", 8, "OI-confirmed pitchfork", ["ohlcv", "oi"], one((b, a) => PF.oiConfirmedPitchfork(b, a)), "B.07"),
  A("pitchfork-mtf", 9, "Multi-timeframe pitchfork (5×)", ["ohlcv"], one((b, a) => PF.mtfPitchfork(b, a)), "B.07"),
  A("pitchfork-volatility", 10, "Volatility-adjusted pitchfork", ["ohlcv"], one((b, a) => PF.volatilityAdjustedPitchfork(b, a)), "B.07"),
  A("pitchfork-liquidity", 11, "Liquidity-confirmed pitchfork", ["ohlcv", "depth"], one(() => PF.liquidityPitchfork()), "B.07"),
  A("pitchfork-stats", 12, "Statistical median-line analysis", ["ohlcv"], one((b, a) => PF.medianLineAnalysis(b, a)), "B.07"),
];

/** B.07 automatic Gann tools (#8, 9, 11, 12); Gann tools 1–7 and the Square of Nine (#10) are drawing tools / a calculator. */
export const AUTO_GANN_TOOLS: AutoTool[] = [
  A("gann-confluence", 8, "Gann angle confluence", ["ohlcv"], one((b, a) => G.gannAngleConfluence(b, a)), "B.07"),
  A("gann-matrix", 9, "Gann time–price matrix", ["ohlcv"], one((b, a) => G.gannTimePriceMatrix(b, a)), "B.07"),
  A("gann-mtf", 11, "Multi-timeframe Gann analysis (5×)", ["ohlcv"], one((b, a) => G.mtfGann(b, a)), "B.07"),
  A("gann-fib", 12, "Gann–Fibonacci confluence", ["ohlcv"], one((b, a) => G.gannFibConfluence(b, a)), "B.07"),
];

/** B.09 automatic cycle tool: reported only when significant against red noise. */
export const AUTO_CYCLE_TOOLS: AutoTool[] = [
  A("dominant-cycle", 1, "Dominant cycle (significance-tested)", ["ohlcv"], one((b, a) => CY.autoDominantCycle(b, a)), "B.09"),
];

/** B.10 XForecast: empirical volatility cone with measured out-of-sample coverage. */
export const AUTO_FORECAST_TOOLS: AutoTool[] = [
  A("volatility-cone", 1, "XForecast volatility cone (coverage-tested)", ["ohlcv"], one((b, a) => FC.autoVolatilityCone(b, a)), "B.10"),
];

export const AUTO_TOOLS: AutoTool[] = [...AUTO_TREND_TOOLS, ...AUTO_CHANNEL_TOOLS, ...AUTO_FIB_TOOLS, ...AUTO_PITCHFORK_TOOLS, ...AUTO_GANN_TOOLS, ...AUTO_CYCLE_TOOLS, ...AUTO_FORECAST_TOOLS];
export const AUTO_TOOL_BY_ID: Readonly<Record<string, AutoTool>> = Object.fromEntries(AUTO_TOOLS.map((t) => [t.id, t]));

/**
 * Exposes an automatic tool through the shared engine interface (B.07.5), so a later engine module can publish the
 * same overlays without its own drawing implementation. Unavailable results are passed through unchanged.
 */
export function engineFromAutoTool(t: AutoTool, module: EngineModule): AnalyticalEngine {
  return {
    id: t.id, module, version: `${t.package}-${t.number}`, requires: t.requires,
    run(bars, asOf) {
      const r = t.run(bars as readonly OBar[], asOf);
      return r.overlays.length || !r.unavailable.length ? ok({ overlays: r.overlays }) : r.unavailable[0];
    },
  };
}

/** XForecast engine (B.10): the coverage-tested volatility cone published through the shared engine interface. */
export const XFORECAST_ENGINE: AnalyticalEngine = engineFromAutoTool(AUTO_FORECAST_TOOLS[0], "XForecast");
