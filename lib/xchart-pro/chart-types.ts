/**
 * Advanced chart types on the /charts terminal (B.26). No chart type is re-implemented here:
 * - time-based types map to the engine's existing draw types (the same mapping the XChart SDK uses);
 * - price-based types (Renko, Kagi, Point & Figure, Line Break, Range bars) reuse the SDK's DerivedSeriesEngine and its
 *   settings validation, and are drawn by the engine's derived renderer on a logical axis (no invented timestamps).
 * The rules the SDK applies on a logical axis are applied here too: indicators run on the derived OHLC and those that
 * need volume or session time are hidden; time-anchored items (drawings, markers, scripts, analytics overlays) are hidden.
 * Methodology: docs/project/XCHART_CHART_TYPES_METHODOLOGY.md.
 */
import { DerivedSeriesEngine, PATH_ASSUMPTION, resolveSettings as resolveDerivedSettings } from "../xchart-sdk/derived/index.ts";
import { methodology } from "../xchart-sdk/derived/builders.ts";
import type { DerivedKind, DerivedPoint } from "../xchart-sdk/derived/types.ts";
import { NATIVE_INDICATORS } from "../xchart-sdk/indicators/native/index.ts";
import { CHART_INDICATOR_INFO } from "../ta/chart-catalog.ts";

export type TimeStyle = "candles" | "heikin" | "hollow" | "bars" | "hilo" | "line" | "line-markers" | "step" | "area" | "baseline" | "columns";
export type TerminalStyle = TimeStyle | DerivedKind;

export const TERMINAL_CHART_TYPES: { id: TerminalStyle; label: string; axis: "time" | "price" }[] = [
  { id: "candles", label: "Candles", axis: "time" },
  { id: "hollow", label: "Hollow candles", axis: "time" },
  { id: "heikin", label: "Heikin-Ashi", axis: "time" },
  { id: "bars", label: "Bars (OHLC)", axis: "time" },
  { id: "hilo", label: "High-low", axis: "time" },
  { id: "line", label: "Line", axis: "time" },
  { id: "line-markers", label: "Line with markers", axis: "time" },
  { id: "step", label: "Step line", axis: "time" },
  { id: "area", label: "Area", axis: "time" },
  { id: "baseline", label: "Baseline", axis: "time" },
  { id: "columns", label: "Columns", axis: "time" },
  { id: "renko", label: "Renko", axis: "price" },
  { id: "kagi", label: "Kagi", axis: "price" },
  { id: "point-and-figure", label: "Point & Figure", axis: "price" },
  { id: "line-break", label: "Line break", axis: "price" },
  { id: "range-bars", label: "Range bars", axis: "price" },
];
const IDS = new Set<string>(TERMINAL_CHART_TYPES.map((t) => t.id));
export const isTerminalStyle = (s: unknown): s is TerminalStyle => typeof s === "string" && IDS.has(s);
export const isPriceStyle = (s: TerminalStyle): s is DerivedKind => TERMINAL_CHART_TYPES.find((t) => t.id === s)?.axis === "price";

/** Engine draw type and main-style flags of a time-based style. */
export function engineStyle(s: TimeStyle): { type: "candles" | "bars" | "line" | "area" | "hollow" | "hilo" | "step" | "baseline" | "columns"; markers: boolean; heikin: boolean } {
  if (s === "heikin") return { type: "candles", markers: false, heikin: true };
  if (s === "line-markers") return { type: "line", markers: true, heikin: false };
  return { type: s, markers: false, heikin: false };
}

/** Settings editable in the terminal per price-based type (subset of the SDK settings; colours keep the theme). */
export type Field = { key: string; label: string; kind: "select"; options: { v: string; l: string }[] } | { key: string; label: string; kind: "number"; min: number; max: number; step: number } | { key: string; label: string; kind: "bool" };
const METHOD: Field = { key: "method", label: "Size", kind: "select", options: [{ v: "atr", l: "ATR" }, { v: "percentage", l: "% of price" }, { v: "fixed", l: "Fixed" }] };
const ATR: Field = { key: "atrPeriod", label: "ATR period", kind: "number", min: 2, max: 200, step: 1 };
export const SETTINGS_FIELDS: Record<DerivedKind, Field[]> = {
  renko: [METHOD, { key: "size", label: "Brick (price or %)", kind: "number", min: 0.0001, max: 1e7, step: 0.1 }, ATR, { key: "reversal", label: "Reversal bricks", kind: "number", min: 1, max: 10, step: 1 }, { key: "source", label: "Source", kind: "select", options: [{ v: "close", l: "Close" }, { v: "high-low", l: "High/low" }, { v: "hl2", l: "(H+L)/2" }, { v: "hlc3", l: "(H+L+C)/3" }, { v: "ohlc4", l: "OHLC/4" }] }, { key: "wicks", label: "Wicks", kind: "bool" }],
  kagi: [METHOD, { key: "reversal", label: "Reversal (price or %)", kind: "number", min: 0.0001, max: 1e7, step: 0.1 }, ATR, { key: "source", label: "Source", kind: "select", options: [{ v: "close", l: "Close" }, { v: "hl2", l: "(H+L)/2" }, { v: "hlc3", l: "(H+L+C)/3" }, { v: "ohlc4", l: "OHLC/4" }] }],
  "point-and-figure": [METHOD, { key: "boxSize", label: "Box (price or %)", kind: "number", min: 0.0001, max: 1e7, step: 0.1 }, ATR, { key: "reversal", label: "Reversal boxes", kind: "number", min: 1, max: 10, step: 1 }, { key: "source", label: "Source", kind: "select", options: [{ v: "high-low", l: "High/low" }, { v: "close", l: "Close" }] }],
  "line-break": [{ key: "lines", label: "Lines", kind: "number", min: 2, max: 10, step: 1 }, { key: "source", label: "Source", kind: "select", options: [{ v: "close", l: "Close" }, { v: "hl2", l: "(H+L)/2" }, { v: "hlc3", l: "(H+L+C)/3" }, { v: "ohlc4", l: "OHLC/4" }] }],
  "range-bars": [{ key: "method", label: "Range", kind: "select", options: [{ v: "atr", l: "ATR" }, { v: "percentage", l: "% of price" }, { v: "fixed", l: "Fixed" }] }, { key: "range", label: "Range (price or %)", kind: "number", min: 0.0001, max: 1e7, step: 0.1 }, ATR, { key: "wicks", label: "Wicks", kind: "bool" }],
};

/**
 * Terminal defaults on top of the SDK's: sizes scale with the instrument (1 × ATR(14)) instead of the SDK's fixed
 * 1-point size, which on index-level prices produces thousands of points or hits the SDK's point limit.
 */
export const TERMINAL_DEFAULTS: Record<DerivedKind, Record<string, unknown>> = {
  renko: { method: "atr" }, kagi: { method: "atr" }, "point-and-figure": { method: "atr" }, "line-break": {}, "range-bars": { method: "atr" },
};

/** Validated settings (SDK rules); unknown keys are dropped, invalid values fall back to the terminal/SDK defaults. */
export function cleanSettings(kind: DerivedKind, raw: unknown): Record<string, unknown> {
  const allowed = new Set(SETTINGS_FIELDS[kind].map((f) => f.key));
  const pick: Record<string, unknown> = { ...TERMINAL_DEFAULTS[kind] };
  if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw)) if (allowed.has(k)) pick[k] = v;
  try { return resolveDerivedSettings(kind, pick) as Record<string, unknown>; } catch {
    const out: Record<string, unknown> = { ...TERMINAL_DEFAULTS[kind] };
    for (const [k, v] of Object.entries(pick)) { try { resolveDerivedSettings(kind, { ...out, [k]: v }); out[k] = v; } catch {} }
    return resolveDerivedSettings(kind, out) as Record<string, unknown>;
  }
}

export type HostBar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type DerivedBuild =
  | { ok: true; kind: DerivedKind; bars: HostBar[]; points: DerivedPoint[]; provisional: number; boxLevel?: (k: number) => number; methodology: string; settings: Record<string, unknown>; pathNote: string | null }
  | { ok: false; kind: DerivedKind; error: string };

/** Derived bars for the chart's candles (one point per brick/line/column/bar; the last ones may be provisional). */
export function buildDerived(kind: DerivedKind, candles: readonly HostBar[], raw: unknown): DerivedBuild {
  const settings = cleanSettings(kind, raw);
  try {
    const e = new DerivedSeriesEngine(kind, { ...settings, showProvisional: true } as never);
    e.sync(candles.map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })), 1);
    const bars = e.bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: 0 }));
    const reconstructed = e.points.some((p) => p.reconstructed);
    return { ok: true, kind, bars, points: e.points.map((p) => ({ ...p })), provisional: e.provisionalCount(), boxLevel: e.boxLevel(), methodology: methodology(kind, settings), settings, pathNote: reconstructed ? PATH_ASSUMPTION : null };
  } catch (err) {
    return { ok: false, kind, error: (err as Error).message };
  }
}

const NATIVE_REQ = new Map(NATIVE_INDICATORS.map((d) => [d.id, d.requires ?? []]));
/** True when an indicator can run on a price-based chart (needs neither volume nor session time). */
export function usableOnPriceAxis(id: string): boolean {
  const req = [...(NATIVE_REQ.get(id) ?? []), ...(CHART_INDICATOR_INFO[id]?.requires ?? [])];
  return !req.includes("volume") && !req.includes("time");
}

/**
 * Compare series rebased to the main symbol: from the first time both series have a bar, value = mainClose[i0] ×
 * compareClose[i] / compareClose[i0]. Bars match by exact timestamp; a missing compare bar is NaN (never filled).
 */
export function rebaseCompare(main: readonly { t: number; c: number }[], other: readonly { t: number; c: number }[]): { values: number[]; anchorIndex: number | null; matched: number } {
  const byT = new Map(other.map((b) => [b.t, b.c]));
  const values = new Array(main.length).fill(NaN);
  let i0 = -1, base = NaN, matched = 0;
  for (let i = 0; i < main.length; i++) {
    const c = byT.get(main[i].t);
    if (c === undefined || !(c > 0) || !(main[i].c > 0)) continue;
    if (i0 < 0) { i0 = i; base = main[i].c / c; }
    values[i] = c * base;
    matched++;
  }
  return { values, anchorIndex: i0 < 0 ? null : i0, matched };
}

export const PRICE_AXIS_HIDDEN = "Price-based charts use a logical axis without time: drawings, markers, scripts, compare series, volume/OI overlays and indicators that need volume or session time are hidden. Other indicators are computed on the derived bars, not on the candles. Switch to a time-based type to see the hidden items.";
