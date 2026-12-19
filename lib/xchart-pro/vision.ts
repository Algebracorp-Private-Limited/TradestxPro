/**
 * OptionVision and TradeVision on the /charts terminal (B.28).
 *
 * No new analytics: OptionVision values come from /api/intelligence/option-chain/analyze (chainAnalytics) and
 * TradeVision elements from /api/intelligence/tradevision (a spec already checked by validateChartSpec). This module
 * only decides when each can be shown and maps their output onto the terminal's bars (levels, zones, markers).
 *
 * Both use the latest data (the current option chain; a spec built on the latest daily bars), so neither is shown
 * during bar replay before the last bar (that would place later information on earlier bars).
 * Methodology: docs/project/XCHART_VISION_METHODOLOGY.md.
 */
import { underlyingOf } from "./oi-store.ts";
import type { ChartSpec, Element } from "../intelligence/tradevision/spec.ts";
import { LAYERS, ROLE_COLOR } from "../intelligence/tradevision/render.ts";
import type { MultiAiConsensus } from "./multi-ai.ts";
import type { AiSignalFacts } from "./signals/ai-context.ts";

export type Availability = { ok: true } | { ok: false; reason: string };
export type VisionLevel = { id: string; label: string; price: number; color: string; dashed: boolean; group: string };
export type VisionZone = { id: string; label: string; from: number; to: number; extendRight: boolean; low: number; high: number; color: string; group: string };
export type VisionMarker = { id: string; index: number; text: string; color: string; position: "above" | "below" };

const finitePos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const IST = 19800;
const istDate = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- OptionVision

/** The subset of the option-chain analyze response the terminal uses (structural; see chainAnalytics). */
export type OptionVisionData = {
  source: string;
  provenance: { source?: string; exchangeTime?: string | null; fetchedAt?: string | null; [k: string]: unknown } | null;
  expiries: string[];
  expiry: string;
  lotSize: number | null;
  analytics: {
    spot: number | null;
    totals: { ceOi: number; peOi: number; pcrOi: number | null; pcrVolume: number | null; ceOiChange: number; peOiChange: number };
    concentration: { calls: { strike: number; oi: number | null; share: number | null }[]; puts: { strike: number; oi: number | null; share: number | null }[] };
    expectedMove: { atmStrike: number | null; atmIv: number | null; straddle: number | null; ivMove: number | null; assumption: string };
    skew: { putIv95: number | null; callIv105: number | null; skewPts: number | null; note: string };
    maxPain: { strike: number | null; note: string };
    outlook: { positioning: string };
  };
  termStructure: { expiry: string; atmIv: number | null; expectedMove: number | null }[];
};

export const OPTIONVISION_COLORS = { em: "#38bdf8", straddle: "#7dd3fc", maxPain: "#a78bfa", calls: "#ef4444", puts: "#22c55e" } as const;
export type OptionVisionLayers = { expectedMove: boolean; straddle: boolean; maxPain: boolean; concentration: boolean };
export const DEFAULT_OPTIONVISION_LAYERS: OptionVisionLayers = { expectedMove: true, straddle: false, maxPain: true, concentration: true };

/** OptionVision needs an NSE F&O underlying and the latest bar (the chain is the current one). */
export function optionVisionAvailability(symbol: string, replayBeforeEnd: boolean): Availability & { underlying?: string } {
  const u = underlyingOf(symbol);
  if (!u) return { ok: false, reason: "OptionVision is available for NSE F&O underlyings (F&O stocks and NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, NIFTYNXT50)." };
  if (replayBeforeEnd) return { ok: false, reason: "OptionVision uses the current option chain; it is hidden during replay until the last bar." };
  return { ok: true, underlying: u };
}

/** Chart levels from the chain analytics. Missing values produce no level (nothing is estimated). */
export function optionVisionLevels(d: OptionVisionData, layers: OptionVisionLayers): VisionLevel[] {
  const a = d.analytics, out: VisionLevel[] = [];
  const spot = a.spot, em = a.expectedMove, C = OPTIONVISION_COLORS;
  if (layers.expectedMove && finitePos(spot) && finitePos(em.ivMove) && em.ivMove < spot) {
    out.push({ id: "ov-em-up", label: `+1σ to ${d.expiry}`, price: spot + em.ivMove, color: C.em, dashed: true, group: "expectedMove" });
    out.push({ id: "ov-em-dn", label: `−1σ to ${d.expiry}`, price: spot - em.ivMove, color: C.em, dashed: true, group: "expectedMove" });
  }
  if (layers.straddle && finitePos(spot) && finitePos(em.straddle) && em.straddle < spot) {
    out.push({ id: "ov-st-up", label: "+ATM straddle", price: spot + em.straddle, color: C.straddle, dashed: true, group: "straddle" });
    out.push({ id: "ov-st-dn", label: "−ATM straddle", price: spot - em.straddle, color: C.straddle, dashed: true, group: "straddle" });
  }
  if (layers.maxPain && finitePos(a.maxPain.strike)) out.push({ id: "ov-mp", label: "Max pain", price: a.maxPain.strike, color: C.maxPain, dashed: true, group: "maxPain" });
  if (layers.concentration) {
    for (const [side, list, color] of [["Call", a.concentration.calls, C.calls], ["Put", a.concentration.puts, C.puts]] as const) {
      list.forEach((r, k) => {
        if (finitePos(r.strike) && finitePos(r.oi)) out.push({ id: `ov-${side.toLowerCase()}-${k}`, label: `${side} OI ${r.share !== null ? `${r.share}%` : ""}`.trim(), price: r.strike, color, dashed: false, group: "concentration" });
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- TradeVision

export type TradeVisionData = {
  symbol: string;
  name?: string;
  spec: ChartSpec | null;
  specIssues?: { path: string; message: string }[];
  insufficient?: string[];
  annotation: { summary: string; notes: { elementId: string; text: string }[]; levels: Element[]; rejected: string[]; source: string; model: string | null; fallbackReason: string | null } | null;
  /** B.29: independent multi-AI readings of this spec (only when requested with consensus=1). */
  consensus?: MultiAiConsensus | null;
  consensusAllowed?: boolean;
  /** S.07: the chart's enabled signals as evaluated by the route on its own bars (in the AI facts). */
  chartSignals?: AiSignalFacts | null;
  setupStatus: string | null;
  notices: string[];
  provenance: { exchangeTime?: string | null; [k: string]: unknown } | null;
};

/** TradeVision specs are built for NSE equities on daily bars, from the latest bar. */
export function tradeVisionAvailability(o: { symbol: string; tf: string; replayBeforeEnd: boolean; priceAxis: boolean }): Availability & { code?: string } {
  const [prefix, code] = o.symbol.split(":");
  if (prefix !== "NSE" || !code || !/^[A-Z0-9&.-]{1,30}$/.test(code.toUpperCase())) return { ok: false, reason: "TradeVision is available for NSE equities." };
  if (o.tf !== "1D") return { ok: false, reason: "TradeVision levels are built on daily bars; switch to the 1D timeframe." };
  if (o.priceAxis) return { ok: false, reason: "TradeVision needs a time-based chart type (price-based types have no time axis)." };
  if (o.replayBeforeEnd) return { ok: false, reason: "TradeVision is built from the latest bars; it is hidden during replay until the last bar." };
  return { ok: true, code: code.toUpperCase() };
}

/** Layer groups (reused from the TradeVision page) present in a spec, for the toggles. */
export function tradeVisionGroups(elements: readonly Element[]) {
  return LAYERS.filter((L) => elements.some((e) => L.match(e))).map((L) => ({ key: L.key, label: L.label, color: L.color, count: elements.filter((e) => L.match(e)).length }));
}

const groupOf = (e: Element) => LAYERS.find((L) => L.match(e))?.key ?? "other";
const colorOf = (e: Element) => (e.source === "ai" ? "#c084fc" : ROLE_COLOR["role" in e ? e.role : ""] ?? "#94a3b8");

/**
 * Maps validated spec elements onto the chart's bars by IST session date. A level needs a finite positive price; a
 * zone starts at the first bar on or after its start date and ends at the last bar on or before its end date (open
 * zones extend to the right edge); a marker needs a bar on exactly its date. Indicator and precomputed-series
 * elements are listed, not drawn (indicators are added from the Indicators menu). Anything that cannot be placed is
 * reported in `skipped`, never moved to another bar.
 */
export function tradeVisionOverlay(elements: readonly Element[], times: readonly number[], visible: Record<string, boolean>) {
  const levels: VisionLevel[] = [], zones: VisionZone[] = [], markers: VisionMarker[] = [], skipped: { id: string; reason: string }[] = [], listed: { id: string; label: string }[] = [];
  const dates = times.map(istDate);
  const firstOnOrAfter = (d: string) => dates.findIndex((x) => x >= d);
  const lastOnOrBefore = (d: string) => { for (let i = dates.length - 1; i >= 0; i--) if (dates[i] <= d) return i; return -1; };
  for (const e of elements) {
    const group = groupOf(e);
    if (visible[group] === false) continue;
    const color = colorOf(e);
    if (e.kind === "level") {
      if (!finitePos(e.price)) { skipped.push({ id: e.id, reason: "price is not a positive number" }); continue; }
      levels.push({ id: e.id, label: e.label.slice(0, 32), price: e.price, color, dashed: ["support", "resistance", "confirmation", "invalidation", "statistical"].includes(e.role), group });
    } else if (e.kind === "zone") {
      if (!finitePos(e.low) || !finitePos(e.high) || e.high < e.low) { skipped.push({ id: e.id, reason: "invalid price range" }); continue; }
      const from = firstOnOrAfter(istDate(e.from));
      const to = e.to === null ? dates.length - 1 : lastOnOrBefore(istDate(e.to));
      if (from < 0 || to < 0 || to < from) { skipped.push({ id: e.id, reason: "zone dates are outside the loaded bars" }); continue; }
      zones.push({ id: e.id, label: e.label.slice(0, 40), from, to, extendRight: e.to === null, low: e.low, high: e.high, color, group });
    } else if (e.kind === "marker") {
      const i = dates.indexOf(istDate(e.time));
      if (i < 0) { skipped.push({ id: e.id, reason: "no bar on the marker's date" }); continue; }
      markers.push({ id: e.id, index: i, text: e.label.slice(0, 12), color, position: e.position === "belowBar" ? "below" : "above" });
    } else {
      listed.push({ id: e.id, label: e.label });
    }
  }
  return { levels, zones, markers, skipped, listed };
}
