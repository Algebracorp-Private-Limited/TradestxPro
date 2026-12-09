/**
 * Drawing alert conditions (B.04 tool settings). Pure: evaluates whether the last completed bar crossed, touched,
 * entered or left a drawing, using the drawing's time/price anchors. In-chart only; delivery to Telegram/e-mail and
 * server-side evaluation are B.15.
 */
import type { DrawingData } from "../xchart-sdk/drawings/types.ts";
import { fitOn, type CBar, type ChannelMethod } from "./analytics/channel.ts";
import { ANALYTICAL_CHANNELS } from "./tools/channels.ts";
import { PITCHFORK_VARIANT_OF } from "./tools/pitchfork.ts";
import { pitchforkModel } from "../xchart-sdk/drawings/geometry.ts";
import { patternLinesAt } from "./tools/patterns.ts";

export type AlertBar = { t: number; h: number; l: number; c: number };
export type AlertEvent = { kind: "cross-up" | "cross-down" | "enter-zone" | "exit-zone" | "breakout" | "breakdown"; time: number; level: number };

const LINE_KINDS: Record<string, "segment" | "ray" | "line" | "flat" | "flat-ray"> = {
  trendline: "segment", "info-line": "segment", "trend-angle": "segment", arrow: "segment", ray: "ray", "extended-line": "line",
  "horizontal-line": "flat", "cross-line": "flat", "horizontal-ray": "flat-ray",
};
const GEOMETRIC_CHANNELS = ["parallel-channel", "flat-channel", "disjoint-channel"];
const FITTED_CHANNELS: Record<string, ChannelMethod> = { "regression-channel": "regression", ...ANALYTICAL_CHANNELS };
export const ALERTABLE_TOOLS: ReadonlySet<string> = new Set([...Object.keys(LINE_KINDS), "price-zone", "rectangle", ...GEOMETRIC_CHANNELS, ...Object.keys(FITTED_CHANNELS), ...Object.keys(PITCHFORK_VARIANT_OF), "head-shoulders", "triangle-pattern"]);

/** Price of a line drawing at fractional bar index `i`, or null where the drawing does not exist. */
export function linePriceAt(d: DrawingData, i: number, indexOfTime: (t: number) => number): number | null {
  const kind = LINE_KINDS[d.type];
  if (!kind) return null;
  const a = d.points[0];
  const ia = indexOfTime(a.time);
  if (kind === "flat") return a.price;
  if (kind === "flat-ray") return i >= ia ? a.price : null;
  const b = d.points[1];
  const ib = indexOfTime(b.time);
  if (ia === ib) return null;
  const extR = kind !== "segment" || !!d.style.extendRight, extL = kind === "line" || !!d.style.extendLeft;
  const lo = Math.min(ia, ib), hi = Math.max(ia, ib);
  const leftOk = extL || (kind === "ray" ? (ib > ia ? i >= ia : true) : i >= lo);
  const rightOk = extR || i <= hi;
  if (kind === "ray" && ib < ia && i > ia) return null;
  if (!leftOk || !rightOk) return null;
  return a.price + ((b.price - a.price) * (i - ia)) / (ib - ia);
}

/** Events triggered by the transition from `prev` to `bar` (closes are compared, so intrabar wicks do not trigger crosses). */
export function evaluateAlert(d: DrawingData, prev: AlertBar, bar: AlertBar, indexOfTime: (t: number) => number, bars?: readonly CBar[]): AlertEvent[] {
  if (!d.visible) return [];
  if (d.type in PITCHFORK_VARIANT_OF) return evaluatePitchforkAlert(d, prev, bar, indexOfTime);
  if (d.type === "head-shoulders" || d.type === "triangle-pattern") return evaluatePatternAlert(d, prev, bar, indexOfTime);
  if (GEOMETRIC_CHANNELS.includes(d.type) || d.type in FITTED_CHANNELS) return evaluateChannelAlert(d, prev, bar, indexOfTime, bars);
  if (d.type === "price-zone" || d.type === "rectangle") {
    const hi = Math.max(d.points[0].price, d.points[1].price), lo = Math.min(d.points[0].price, d.points[1].price);
    const t0 = Math.min(d.points[0].time, d.points[1].time), t1 = d.type === "rectangle" && !d.style.extendRight ? Math.max(d.points[0].time, d.points[1].time) : Infinity;
    if (bar.t < t0 || bar.t > t1) return [];
    const was = prev.c >= lo && prev.c <= hi, is = bar.c >= lo && bar.c <= hi;
    if (!was && is) return [{ kind: "enter-zone", time: bar.t, level: bar.c > (hi + lo) / 2 ? hi : lo }];
    if (was && !is) return [{ kind: "exit-zone", time: bar.t, level: bar.c > hi ? hi : lo }];
    return [];
  }
  const p0 = linePriceAt(d, indexOfTime(prev.t), indexOfTime), p1 = linePriceAt(d, indexOfTime(bar.t), indexOfTime);
  if (p0 === null || p1 === null) return [];
  if (prev.c <= p0 && bar.c > p1) return [{ kind: "cross-up", time: bar.t, level: p1 }];
  if (prev.c >= p0 && bar.c < p1) return [{ kind: "cross-down", time: bar.t, level: p1 }];
  return [];
}

const lerp = (ia: number, pa: number, ib: number, pb: number, i: number) => (ib === ia ? pa : pa + ((pb - pa) * (i - ia)) / (ib - ia));
const inSpan = (d: DrawingData, lo: number, hi: number, i: number) => (d.style.extendLeft || i >= lo) && (d.style.extendRight || i <= hi);

/**
 * Upper and lower boundary prices of a channel drawing at bar `i` (null where it does not exist). Geometric channels use
 * anchor prices (linear price geometry); fitted channels refit on the anchored window clipped to bar `upTo`, so an
 * alert never uses a bar later than the one being evaluated.
 */
export function channelBoundsAt(d: DrawingData, i: number, indexOfTime: (t: number) => number, bars?: readonly CBar[], upTo = i): { upper: number; lower: number } | null {
  const ix = d.points.map((p) => indexOfTime(p.time)), px = d.points.map((p) => p.price);
  const pair = (u: number, l: number) => ({ upper: Math.max(u, l), lower: Math.min(u, l) });
  if (GEOMETRIC_CHANNELS.includes(d.type)) {
    const lo = Math.min(...ix), hi = Math.max(...ix);
    if (!inSpan(d, lo, hi, i)) return null;
    const base = lerp(ix[0], px[0], ix[1], px[1], i);
    if (d.type === "parallel-channel") return pair(base, base + (px[2] - lerp(ix[0], px[0], ix[1], px[1], ix[2])));
    if (d.type === "flat-channel") return pair(base, px[2]);
    return pair(base, lerp(ix[2], px[2], ix[3], px[3], i));
  }
  const method = FITTED_CHANNELS[d.type];
  if (!method || !bars) return null;
  const from = Math.max(0, Math.ceil(Math.min(ix[0], ix[1]))), to = Math.min(Math.floor(Math.max(ix[0], ix[1])), upTo, bars.length - 1);
  if (to - from < 2) return null;
  const r = fitOn(method, bars, from, to, { multiplier: d.style.multiplier, quantile: d.style.quantile, period: d.style.period });
  if (r.status !== "ok") return null;
  const ch = r.value;
  if (i < ch.definedFrom || (i > ch.to && (!ch.straight || !d.style.extendRight)) || (i < ch.from && (!ch.straight || !d.style.extendLeft))) return null;
  const u = ch.upper(i), l = ch.lower(i);
  return Number.isFinite(u) && Number.isFinite(l) ? { upper: u, lower: l } : null;
}

/** Breakout (close crosses above the upper boundary) and breakdown (close crosses below the lower boundary). */
export function evaluateChannelAlert(d: DrawingData, prev: AlertBar, bar: AlertBar, indexOfTime: (t: number) => number, bars?: readonly CBar[]): AlertEvent[] {
  const i1 = indexOfTime(bar.t), i0 = indexOfTime(prev.t);
  const b0 = channelBoundsAt(d, i0, indexOfTime, bars, i1), b1 = channelBoundsAt(d, i1, indexOfTime, bars, i1);
  if (!b0 || !b1) return [];
  if (prev.c <= b0.upper && bar.c > b1.upper) return [{ kind: "breakout", time: bar.t, level: b1.upper }];
  if (prev.c >= b0.lower && bar.c < b1.lower) return [{ kind: "breakdown", time: bar.t, level: b1.lower }];
  return [];
}

/**
 * Median and outer tines of a pitchfork drawing at bar `i` (bar–price geometry, identical to what is drawn on any
 * scale). Null before the median's origin bar, or past the fork's end when it is not extended to the right.
 */
export function pitchforkAt(d: DrawingData, i: number, indexOfTime: (t: number) => number): { median: number; upper: number; lower: number } | null {
  const v = PITCHFORK_VARIANT_OF[d.type];
  if (!v || d.points.length < 3) return null;
  const [a, b, c] = d.points.map((p) => ({ i: indexOfTime(p.time), p: p.price }));
  const m = pitchforkModel(v, a, b, c);
  if (!m) return null;
  const dir = Math.sign(m.mid.i - m.origin.i);
  if (!d.style.extendLeft && (i - m.origin.i) * dir < 0) return null;
  if (d.style.extendRight === false && (i - (m.mid.i + (m.mid.i - m.origin.i))) * dir > 0) return null;
  const t1 = m.priceAt(1, i), t2 = m.priceAt(-1, i);
  return { median: m.priceAt(0, i), upper: Math.max(t1, t2), lower: Math.min(t1, t2) };
}

/** Median-line crossings (cross-up / cross-down) and closes through the outer tines (breakout / breakdown). */
export function evaluatePitchforkAlert(d: DrawingData, prev: AlertBar, bar: AlertBar, indexOfTime: (t: number) => number): AlertEvent[] {
  const f0 = pitchforkAt(d, indexOfTime(prev.t), indexOfTime), f1 = pitchforkAt(d, indexOfTime(bar.t), indexOfTime);
  if (!f0 || !f1) return [];
  const out: AlertEvent[] = [];
  if (prev.c <= f0.median && bar.c > f1.median) out.push({ kind: "cross-up", time: bar.t, level: f1.median });
  if (prev.c >= f0.median && bar.c < f1.median) out.push({ kind: "cross-down", time: bar.t, level: f1.median });
  if (prev.c <= f0.upper && bar.c > f1.upper) out.push({ kind: "breakout", time: bar.t, level: f1.upper });
  if (prev.c >= f0.lower && bar.c < f1.lower) out.push({ kind: "breakdown", time: bar.t, level: f1.lower });
  return out;
}

/** Head and shoulders: closes crossing the neckline. Triangle pattern: closes through the upper (breakout) or lower (breakdown) boundary. */
export function evaluatePatternAlert(d: DrawingData, prev: AlertBar, bar: AlertBar, indexOfTime: (t: number) => number): AlertEvent[] {
  const a = patternLinesAt(d, indexOfTime(prev.t), indexOfTime), b = patternLinesAt(d, indexOfTime(bar.t), indexOfTime);
  if (!a || !b) return [];
  if (a.neckline !== undefined && b.neckline !== undefined) {
    if (prev.c <= a.neckline && bar.c > b.neckline) return [{ kind: "cross-up", time: bar.t, level: b.neckline }];
    if (prev.c >= a.neckline && bar.c < b.neckline) return [{ kind: "cross-down", time: bar.t, level: b.neckline }];
    return [];
  }
  if (a.upper !== undefined && b.upper !== undefined && prev.c <= a.upper && bar.c > b.upper) return [{ kind: "breakout", time: bar.t, level: b.upper }];
  if (a.lower !== undefined && b.lower !== undefined && prev.c >= a.lower && bar.c < b.lower) return [{ kind: "breakdown", time: bar.t, level: b.lower }];
  return [];
}
