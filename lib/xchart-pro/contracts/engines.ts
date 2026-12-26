/**
 * Shared integration interface for the later analytical engines (B.07.5): XFrame, XSmart Zones, XVolume Tracker,
 * XReversal, XInterest, XGamma, XForecast and XChart AI. Each engine is a causal function of bars up to `asOf`
 * that returns analytical overlays whose drawings are ordinary B.03 drawing specs, rendered by the single drawing
 * engine. Engines never ship their own renderer, never execute supplied code, and are refused (unavailable) when the
 * data they require is not verified. This file defines and enforces the interface; the engines themselves are later
 * packages. XChart AI output still goes through the declarative AI drawing contract (ai-drawing.ts) first.
 */
import { validateStyle } from "../../xchart-sdk/drawings/manager.ts";
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import { VERIFIED_CAPABILITIES, missingCapabilities, type DataCapability } from "./market-data.ts";
import { validateOverlay, type AnalyticalOverlay } from "./overlay.ts";
import { unavailable, type Result } from "./provenance.ts";
import { validateSmartZone, type FrameLevel, type SmartZone } from "./zones.ts";

export const ENGINE_MODULES = ["XFrame", "XSmart Zones", "XVolume Tracker", "XReversal", "XInterest", "XGamma", "XForecast", "XChart AI"] as const;
export type EngineModule = (typeof ENGINE_MODULES)[number];

export type EngineBar = { t: number; o: number; h: number; l: number; c: number; v?: number; oi?: number };
export type EngineContext = { instrument: string; timeframe: string; have?: ReadonlySet<DataCapability> };
export type EngineOutput = { overlays: AnalyticalOverlay[]; zones?: SmartZone[]; levels?: FrameLevel[] };

export interface AnalyticalEngine {
  readonly id: string;
  readonly module: EngineModule;
  readonly version: string;
  /** Data the engine cannot run without; checked against verified capabilities before `run` is called. */
  readonly requires: readonly DataCapability[];
  /** Must read bars[0..asOf] only. */
  run(bars: readonly EngineBar[], asOf: number, ctx: EngineContext): Result<EngineOutput>;
}

/** What each engine consumes and publishes (planning contract; every engine is "interface only" until its package — XForecast is implemented in B.10 as XFORECAST_ENGINE in auto-tools.ts). */
export const ENGINE_INTERFACES: Readonly<Record<EngineModule, { consumes: DataCapability[]; publishes: ("overlays" | "zones" | "levels")[]; drawings: string[]; package: string }>> = {
  XFrame: { consumes: ["ohlcv"], publishes: ["overlays", "levels"], drawings: ["horizontal-line", "price-zone", "pitchfork", "gann-fan"], package: "B.52" },
  "XSmart Zones": { consumes: ["ohlcv"], publishes: ["overlays", "zones"], drawings: ["price-zone", "rectangle"], package: "B.57" },
  "XVolume Tracker": { consumes: ["ohlcv", "volume"], publishes: ["overlays", "zones"], drawings: ["price-zone", "horizontal-ray", "text"], package: "B.55" },
  XReversal: { consumes: ["ohlcv"], publishes: ["overlays"], drawings: ["trendline", "price-zone", "text", "pitchfork"], package: "B.53" },
  XInterest: { consumes: ["ohlcv", "oi"], publishes: ["overlays", "zones"], drawings: ["price-zone", "horizontal-line", "text"], package: "B.24" },
  XGamma: { consumes: ["ohlcv", "option-chain", "greeks"], publishes: ["overlays", "levels"], drawings: ["horizontal-line", "price-zone"], package: "B.42" },
  XForecast: { consumes: ["ohlcv"], publishes: ["overlays"], drawings: ["volatility-cone", "forecast", "projection"], package: "B.10" },
  "XChart AI": { consumes: ["ohlcv"], publishes: ["overlays"], drawings: ["trendline", "price-zone", "fib-retracement", "horizontal-line", "text"], package: "B.29" },
};

/**
 * Validates engine output against the B.03 architecture: every drawing type must be registered on the drawing
 * engine, every style must pass the engine's own validation, every overlay must satisfy the overlay contract, and no
 * anchor or confirmation may lie after the last bar the engine was given.
 */
export function validateEngineOutput(out: EngineOutput, registered: ReadonlySet<string>, asOfTime: number): string[] {
  const e: string[] = [];
  const checkDrawing = (d: DrawingSpec, where: string) => {
    if (!registered.has(d.type)) e.push(`${where}: drawing type "${d.type}" is not registered on the drawing engine`);
    try { validateStyle(d.style); } catch (err) { e.push(`${where}: ${(err as Error).message}`); }
    if (!Array.isArray(d.points) || d.points.some((p) => !Number.isFinite(p.time) || !Number.isFinite(p.price))) e.push(`${where}: anchors must be finite`);
    else if (d.points.some((p) => p.time > asOfTime)) e.push(`${where}: anchor after the last bar (future data)`);
  };
  out.overlays.forEach((o, k) => {
    for (const msg of validateOverlay(o)) e.push(`overlay ${k}: ${msg}`);
    if (o.confirmationTime !== null && o.confirmationTime > asOfTime) e.push(`overlay ${k}: confirmed after the last bar`);
    o.drawings.forEach((d, j) => checkDrawing(d, `overlay ${k} drawing ${j}`));
  });
  out.zones?.forEach((z, k) => { for (const msg of validateSmartZone(z)) e.push(`zone ${k}: ${msg}`); });
  out.levels?.forEach((l, k) => { if (!Number.isFinite(l.price) || l.time > asOfTime) e.push(`level ${k}: finite price at or before the last bar required`); });
  return e;
}

/**
 * Runs an engine behind the interface's guarantees: refuses it when required data is not verified, rejects output
 * that fails validation, and passes the engine a copy truncated at `asOf` so it cannot read later bars.
 */
export function runEngine(engine: AnalyticalEngine, bars: readonly EngineBar[], asOf: number, ctx: EngineContext, registered: ReadonlySet<string>): Result<EngineOutput> {
  const missing = missingCapabilities(engine.requires, ctx.have ?? VERIFIED_CAPABILITIES);
  if (missing.length) return unavailable(missing, engine.module, `${engine.module} needs verified ${missing.join(", ")} data`);
  if (!(asOf >= 0 && asOf < bars.length)) return unavailable(["bars"], engine.module, "asOf outside the loaded bars");
  const r = engine.run(bars.slice(0, asOf + 1), asOf, ctx);
  if (r.status !== "ok") return r;
  const errs = validateEngineOutput(r.value, registered, bars[asOf].t);
  return errs.length ? unavailable(errs.slice(0, 10), engine.module, "engine output failed the drawing/overlay contract") : r;
}

// ---------------------------------------------------------------------------------------------------------------
// XA.05 extension: chart controls for the XChart Suite analysis engines. Additive only: the interface above, the
// engine modules and runEngine are unchanged. A control says what an engine can show on a chart (main overlay,
// lower panes), what it can hand to the existing alert and backtest tools, and on which chart types it can run.

export type EngineControlSpec = {
  readonly id: string;
  readonly name: string;
  /** Drawings and overlay indicators on the price pane. */
  readonly mainOverlay: boolean;
  /** Indicators in panes below the price pane. */
  readonly lowerPanel: boolean;
  /** Signal rules the engine can hand to the existing Signals alerts (empty: no alerts). */
  readonly alertRules: readonly string[];
  /** Whether the existing strategy tester or Send to → backtest applies. */
  readonly backtest: "strategy-tester" | "send-to" | null;
  /** Uses an existing XChart tool instead of drawing itself (XScript Lab, Compare, the strategy run). */
  readonly opens: "xscript-lab" | "compare" | "strategy" | null;
  /** Always false: engines carry no AI or recommendation output (those stay in the separate XIntelligence overlays). */
  readonly ai: false;
};

/** Contract checks for a control: no AI output, alerts and backtests only through existing tools, consistent flags. */
export function validateEngineControl(c: EngineControlSpec, knownRules: ReadonlySet<string>): string[] {
  const e: string[] = [];
  if (c.ai !== false) e.push(`${c.id}: engines must not carry AI or recommendation output`);
  for (const r of c.alertRules) if (!knownRules.has(r)) e.push(`${c.id}: unknown signal rule ${r}`);
  if (!c.mainOverlay && !c.lowerPanel && !c.opens) e.push(`${c.id}: shows nothing on the chart`);
  if (c.backtest === "send-to" && !c.alertRules.length) e.push(`${c.id}: Send to backtests need signal rules`);
  return e;
}

/** Why an engine cannot draw on this chart type, or null when it can (`priceAxis` from isPriceStyle in chart-types.ts). */
export function chartTypeBlock(style: string, priceAxis: boolean): string | null {
  if (priceAxis) return `This chart type (${style}) builds its bars from price moves, not time, so engine drawings anchored to bar times cannot be placed on it. Switch to candles, bars, line or Heikin-Ashi to show them.`;
  return null;
}
