/**
 * Shared, causal analytics primitives for automatic drawing tools (B.04–B.07).
 * Every function takes an `asOf` bar index and reads only bars[0..asOf]; nothing looks ahead.
 */
import { atr as atrTa } from "../../ta/indicators.ts";
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import type { AnalyticalOverlay, Lifecycle, LifecycleEvent } from "../contracts/overlay.ts";
import type { Provenance } from "../contracts/provenance.ts";

export type OBar = { t: number; o: number; h: number; l: number; c: number; v?: number; oi?: number };
export type Side = "support" | "resistance";
export type Pivot = { i: number; price: number; kind: "high" | "low"; confirmedAt: number };
export type AutoResult = { drawings: DrawingSpec[]; overlay: AnalyticalOverlay; stats: Record<string, number | string | boolean | null> };

export const CALC_VERSION = "xpro-trend-1";

export function checkAsOf(bars: readonly OBar[], asOf: number): number {
  if (!Number.isInteger(asOf) || asOf < 0 || asOf >= bars.length) throw new RangeError(`asOf ${asOf} outside 0..${bars.length - 1}`);
  return asOf;
}

/** Wilder ATR (causal). Values before warm-up are NaN. */
export function atrSeries(bars: readonly OBar[], asOf: number, n = 14): number[] {
  const b = bars.slice(0, asOf + 1);
  return atrTa(b.map((x) => x.h), b.map((x) => x.l), b.map((x) => x.c), n);
}
/** ATR at asOf, falling back to the mean true range of the available bars during warm-up. */
/**
 * ATR is a causal recursion: its value at bar i depends only on bars 0..i, so one series over all bars gives the
 * same value at i as a series truncated at i. Cached per bars array (and invalidated if its length or last bar
 * changes) so that callers evaluating ATR at many bars, such as the zigzag, stay linear instead of quadratic.
 */
const atrCache = new WeakMap<readonly OBar[], { len: number; last: OBar; byN: Map<number, number[]> }>();
function atrFull(bars: readonly OBar[], n: number): number[] {
  let c = atrCache.get(bars);
  if (!c || c.len !== bars.length || c.last !== bars[bars.length - 1]) atrCache.set(bars, (c = { len: bars.length, last: bars[bars.length - 1], byN: new Map() }));
  let a = c.byN.get(n);
  if (!a) c.byN.set(n, (a = atrSeries(bars, bars.length - 1, n)));
  return a;
}
export function atrAt(bars: readonly OBar[], asOf: number, n = 14): number {
  const a = atrFull(bars, n)[asOf];
  if (Number.isFinite(a) && a > 0) return a;
  let s = 0, k = 0;
  for (let i = Math.max(0, asOf - n + 1); i <= asOf; i++) {
    const pc = i > 0 ? bars[i - 1].c : bars[i].o;
    s += Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - pc), Math.abs(bars[i].l - pc));
    k++;
  }
  return k ? s / k : NaN;
}

/**
 * Swing pivots with k bars on each side. A pivot at i is CONFIRMED at bar i + k (the earliest bar at which it
 * is knowable); pivots with i + k > asOf are not returned. Ties: strict on the left, non-strict on the right,
 * so a flat top yields one pivot (its first bar).
 */
export function pivots(bars: readonly OBar[], asOf: number, k = 3, from = 0): Pivot[] {
  const out: Pivot[] = [];
  for (let i = Math.max(k, from); i + k <= asOf; i++) {
    let hi = true, lo = true;
    for (let j = 1; j <= k && (hi || lo); j++) {
      if (!(bars[i].h > bars[i - j].h && bars[i].h >= bars[i + j].h)) hi = false;
      if (!(bars[i].l < bars[i - j].l && bars[i].l <= bars[i + j].l)) lo = false;
    }
    if (hi) out.push({ i, price: bars[i].h, kind: "high", confirmedAt: i + k });
    if (lo) out.push({ i, price: bars[i].l, kind: "low", confirmedAt: i + k });
  }
  return out;
}

/** Straight line through (i1, p1) and (i2, p2) in bar-index space. */
export type Line = { i1: number; p1: number; i2: number; p2: number };
export const lineAt = (L: Line, i: number) => L.p1 + ((L.p2 - L.p1) * (i - L.i1)) / (L.i2 - L.i1 || 1);
export const slopeOf = (L: Line) => (L.p2 - L.p1) / (L.i2 - L.i1 || 1);

/** Weighted least squares y = a + b·x. Returns null for fewer than 2 points or zero x-variance. */
export function wls(xs: readonly number[], ys: readonly number[], ws?: readonly number[]) {
  let sw = 0, sx = 0, sy = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = ws ? ws[i] : 1;
    if (!(w > 0) || !Number.isFinite(ys[i])) continue;
    sw += w; sx += w * xs[i]; sy += w * ys[i];
  }
  if (!(sw > 0)) return null;
  const mx = sx / sw, my = sy / sw;
  let sxx = 0, sxy = 0, syy = 0, n = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = ws ? ws[i] : 1;
    if (!(w > 0) || !Number.isFinite(ys[i])) continue;
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxx += w * dx * dx; sxy += w * dx * dy; syy += w * dy * dy; n++;
  }
  if (n < 2 || sxx === 0) return null;
  const slope = sxy / sxx, intercept = my - slope * mx;
  let sse = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = ws ? ws[i] : 1;
    if (!(w > 0) || !Number.isFinite(ys[i])) continue;
    const r = ys[i] - (intercept + slope * xs[i]);
    sse += w * r * r;
  }
  const r2 = syy > 0 ? 1 - sse / syy : 1;
  // Unweighted standard errors (OLS); for WLS these are reported as approximate.
  const sigma = n > 2 ? Math.sqrt(sse / sw * n / (n - 2)) : NaN;
  const seSlope = n > 2 ? sigma / Math.sqrt(sxx / sw * n) : NaN;
  return { slope, intercept, r2, n, sigma, seSlope, tStat: Number.isFinite(seSlope) && seSlope > 0 ? slope / seSlope : NaN };
}

/** Builds the analytical overlay record for an automatic tool. */
export function overlay(o: {
  id: string; module: string; bars: readonly OBar[]; asOf: number; formation: number; confirmation: number | null; drawings: DrawingSpec[];
  evidence: AnalyticalOverlay["evidence"]; methodology: string; strength?: number | null; invalidation: AnalyticalOverlay["invalidation"];
  lifecycle: LifecycleEvent[]; quality?: Provenance["quality"]; timeframe?: string; instrument?: string;
}): AnalyticalOverlay {
  const b = o.bars;
  return {
    id: o.id, module: o.module, instrument: o.instrument ?? "chart", timeframe: o.timeframe ?? "chart", sourceSnapshot: `${b[0]?.t ?? 0}-${b[o.asOf].t}-${o.asOf + 1}`,
    calculationVersion: CALC_VERSION, formationTime: b[o.formation].t, confirmationTime: o.confirmation === null ? null : b[o.confirmation].t, drawings: o.drawings,
    evidence: o.evidence, dataQuality: o.quality ?? "provider", methodology: o.methodology, strength: o.strength ?? null, invalidation: o.invalidation,
    lifecycle: o.lifecycle, expiry: null, visible: true,
  };
}

export const ev = (bars: readonly OBar[], state: Lifecycle, i: number, reason: string): LifecycleEvent => ({ state, time: bars[i].t, reason });

/** Spec for an automatically generated line (dashed = model origin). */
export function autoLine(type: "trendline" | "extended-line" | "ray", bars: readonly OBar[], i1: number, p1: number, i2: number, p2: number, color: string, text: string, extendRight = true): DrawingSpec {
  return { type, points: [{ time: bars[i1].t, price: p1 }, { time: bars[i2].t, price: p2 }], style: { color, lineStyle: "dashed", lineWidth: 1.5, ...(type === "trendline" && extendRight ? { extendRight: true } : {}) }, text };
}
/** Zone anchored at bars i and i + 1, never beyond `last` (pass the evaluation bar so no anchor lies after it). */
export function autoZone(bars: readonly OBar[], i: number, lo: number, hi: number, color: string, text: string, last = bars.length - 1): DrawingSpec {
  const i0 = Math.min(i, last), i1 = Math.min(last, i0 + 1);
  return { type: "price-zone", points: [{ time: bars[i0].t, price: hi }, { time: bars[i1].t, price: lo }], style: { color, fillOpacity: 0.14, lineStyle: "dashed", extendRight: true }, text };
}
export function autoLabel(bars: readonly OBar[], i: number, price: number, color: string, text: string): DrawingSpec {
  return { type: "text", points: [{ time: bars[i].t, price }], style: { color }, text };
}
