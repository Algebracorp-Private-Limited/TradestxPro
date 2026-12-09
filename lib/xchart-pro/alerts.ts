/**
 * Drawing alert conditions (B.04 tool settings). Pure: evaluates whether the last completed bar crossed, touched,
 * entered or left a drawing, using the drawing's time/price anchors. In-chart only; delivery to Telegram/e-mail and
 * server-side evaluation are B.15.
 */
import type { DrawingData } from "../xchart-sdk/drawings/types.ts";

export type AlertBar = { t: number; h: number; l: number; c: number };
export type AlertEvent = { kind: "cross-up" | "cross-down" | "enter-zone" | "exit-zone"; time: number; level: number };

const LINE_KINDS: Record<string, "segment" | "ray" | "line" | "flat" | "flat-ray"> = {
  trendline: "segment", "info-line": "segment", "trend-angle": "segment", arrow: "segment", ray: "ray", "extended-line": "line",
  "horizontal-line": "flat", "cross-line": "flat", "horizontal-ray": "flat-ray",
};
export const ALERTABLE_TOOLS: ReadonlySet<string> = new Set([...Object.keys(LINE_KINDS), "price-zone", "rectangle"]);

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
export function evaluateAlert(d: DrawingData, prev: AlertBar, bar: AlertBar, indexOfTime: (t: number) => number): AlertEvent[] {
  if (!d.visible) return [];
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
