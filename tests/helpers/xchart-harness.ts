/**
 * Shared test harness for XChart PRO drawing tools (B.08 onwards): a DrawingManager on the XChart PRO host with every
 * registered tool, a recording canvas, three pane geometries (linear, zoomed and panned, log) and helpers to invert
 * rendered polylines back to (bar, price).
 */
import assert from "node:assert/strict";
import { DrawingManager } from "../../lib/xchart-sdk/drawings/manager.ts";
import { PRO_TOOLS, EXTENSION_TOOL_IDS } from "../../lib/xchart-pro/registry.ts";
import { createDrawingHost } from "../../lib/xchart-pro/drawing-host.ts";
import type { OBar } from "../../lib/xchart-pro/analytics/core.ts";

export const DAY = 86400, T0 = 1_600_000_000 - (1_600_000_000 % DAY);
export const close = (a: number, b: number, eps = 1e-9, msg = "") => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${msg} ${a} vs ${b}`);
export function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Seeded random walk with volume and OI (synthetic test data). */
export function walk(n: number, seed = 1, drift = 0.05): OBar[] {
  const r = rng(seed), out: OBar[] = [];
  let c = 100, oi = 1e5;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = Math.max(1, o + drift + (r() - 0.5) * 3);
    oi += (r() - 0.45) * 500;
    out.push({ t: T0 + i * DAY, o, h: Math.max(o, c) + r() * 1.5, l: Math.min(o, c) - r() * 1.5, c, v: 1000 + Math.round(r() * 5000), oi });
  }
  return out;
}
/** Piecewise-linear closes through (bar, price) knots, with a small wick (synthetic test data). */
export function path(points: [number, number][], wick = 0.2, volume = 1000): OBar[] {
  const cs: number[] = [];
  for (let k = 1; k < points.length; k++) {
    const [i0, p0] = points[k - 1], [i1, p1] = points[k];
    for (let i = i0; i < i1; i++) cs[i] = p0 + ((p1 - p0) * (i - i0)) / (i1 - i0);
  }
  cs[points[points.length - 1][0]] = points[points.length - 1][1];
  return cs.map((c, i) => ({ t: T0 + i * DAY, o: c, h: c + wick, l: c - wick, c, v: volume }));
}

export type Geo = { sx: number; ox: number; py: (p: number) => number; ip: (y: number) => number };
export type Call = { k: string; a: unknown[]; stroke?: string; alpha?: number };
export function harness(bars: OBar[], g: Geo) {
  const geo = { xOfIndex: (i: number) => g.ox + i * g.sx, getPlotWidth: () => 800, getPanes: () => [{ id: "main", top: 0, height: 500 }], priceToY: g.py, yToPrice: g.ip, requestRedraw() {} };
  const m = new DrawingManager(createDrawingHost({ engine: () => geo, bars: () => bars, fmt: (p) => p.toFixed(2), timeLabel: String, emit() {} }));
  for (const id of EXTENSION_TOOL_IDS) m.registerTool(id, PRO_TOOLS[id]);
  const draw = () => {
    const calls: Call[] = [];
    let strokeStyle = "", alpha = 1;
    const ctx = new Proxy({}, {
      get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: String(s).length * 6 }) : (...a: unknown[]) => { calls.push({ k: String(k), a, stroke: strokeStyle, alpha }); }),
      set: (_t, k, v) => { if (k === "strokeStyle") strokeStyle = v; if (k === "globalAlpha") alpha = v; return true; },
    }) as unknown as CanvasRenderingContext2D;
    m.layer().draw({ ctx, theme: { draw: "#fff", text: "#fff", bg: "#000", select: "#f00" } as never, pane: { id: "main", top: 0, height: 500, width: 800 }, from: 0, to: bars.length - 1, spacing: g.sx, barCount: bars.length, xOfIndex: geo.xOfIndex, indexOfX: (x) => (x - g.ox) / g.sx, yOfPrice: g.py, priceOfY: g.ip, bar: (i) => bars[i] as never, axisLabel() {} });
    return calls;
  };
  return { m, draw };
}
export const LIN: Geo = { sx: 6, ox: 0, py: (p) => 500 - 2 * (p - 50), ip: (y) => 50 + (500 - y) / 2 };
export const ZOOM: Geo = { sx: 11, ox: -137, py: (p) => 640 - 3.7 * (p - 50), ip: (y) => 50 + (640 - y) / 3.7 };
export const LOG: Geo = { sx: 6, ox: 0, py: (p) => 500 - 180 * Math.log(p / 50), ip: (y) => 50 * Math.exp((500 - y) / 180) };
export const GEOS = [LIN, ZOOM, LOG];
export const texts = (c: Call[]) => c.filter((x) => x.k === "fillText").map((x) => String(x.a[0]));
/** Every moveTo/lineTo vertex mapped back to (fractional bar, price). */
export const inverted = (c: Call[], g: Geo) => c.filter((x) => x.k === "lineTo" || x.k === "moveTo").map((x) => [((x.a[0] as number) - g.ox) / g.sx, g.ip(x.a[1] as number)] as [number, number]);
/** Polylines (moveTo starts a new one) as (bar, price) lists. */
export function polylines(c: Call[], g: Geo): [number, number][][] {
  const out: [number, number][][] = [];
  for (const x of c) {
    if (x.k !== "moveTo" && x.k !== "lineTo") continue;
    const q: [number, number] = [((x.a[0] as number) - g.ox) / g.sx, g.ip(x.a[1] as number)];
    if (x.k === "moveTo" || !out.length) out.push([q]);
    else out[out.length - 1].push(q);
  }
  return out;
}
export const pt = (i: number, price: number) => ({ time: T0 + i * DAY, price });
export const idxOf = (t: number) => (t - T0) / DAY;
