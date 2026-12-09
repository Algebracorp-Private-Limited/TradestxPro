/**
 * XChart PRO volume-based drawing tools (B.11), on the single SDK drawing engine.
 *
 * | Tool | Anchors | Bars used | Counted as a new tool? |
 * |---|---|---|---|
 * | Fixed range volume profile | 2 | Between the anchors | Yes |
 * | Anchored volume profile | 1 | From the anchor to the last loaded bar | No: a preset of the fixed range profile |
 * | Anchored VWAP | 1 | From the anchor to the last loaded bar | No: the B.05 VWAP channel calculation with its end at the last bar |
 *
 * - The profile is labelled as an OHLCV approximation (analytics/volume-profile.ts).
 * - When volume is missing on more than 20% of the bars (indices, derived series), the tools say so instead of
 *   drawing a misleading profile.
 *
 * Methodology: docs/project/XCHART_VOLUME_TOOLS_METHODOLOGY.md.
 */
import { distToSegment } from "../../xchart-sdk/drawings/geometry.ts";
import { toolKit, type ToolEnv, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { DrawingData, DrawingPoint } from "../../xchart-sdk/drawings/types.ts";
import { DEFAULT_ROWS, DEFAULT_VALUE_AREA, MIN_VOLUME_SHARE, volumeProfile, type VolumeProfile } from "../analytics/volume-profile.ts";
import { CHANNEL_TOOLS } from "./channels.ts";

const { stroke, fill, label, TOL } = toolKit;
const FAR_FUTURE = 1e13;
/** Down-bar share colour (neutral grey) unless the drawing sets fillColor. */
const DOWN_COLOR = "#9CA3AF";
const toEnd = (d: DrawingData): DrawingData => ({ ...d, points: [d.points[0], { time: FAR_FUTURE, price: d.points[0].price }] });

export type ProfileView = { p: VolumeProfile; x0: number; x1: number; from: number; count: number };
/** Profile for the bars between the drawing's anchors, or null when volume is unusable. Cached per input. */
const cache = new Map<string, VolumeProfile | null>();
export function profileFor(env: ToolEnv, d: DrawingData): { view: ProfileView | null; reason?: string } {
  const [a, b] = d.points;
  const { from, bars } = env.ohlcv(a, b);
  if (!bars.length) return { view: null, reason: "no loaded bars in range" };
  const rows = d.style.period ?? DEFAULT_ROWS, last = bars[bars.length - 1];
  const key = [from, bars.length, rows, bars[0].o, last.o, last.h, last.l, last.c, last.v].join("|");
  let p = cache.get(key);
  if (p === undefined) {
    p = volumeProfile(bars, rows, DEFAULT_VALUE_AREA);
    if (cache.size > 64) cache.delete(cache.keys().next().value as string);
    cache.set(key, p);
  }
  if (!p) return { view: null, reason: "no bars with finite OHLC" };
  if (p.volumeShare < MIN_VOLUME_SHARE || p.total <= 0) return { view: null, reason: `volume missing on ${Math.round((1 - p.volumeShare) * 100)}% of bars (index or derived series)` };
  return { view: { p, x0: env.xAt(from), x1: env.xAt(from + bars.length - 1), from, count: bars.length } };
}

/** Width of the widest row: 30% of the range width (at least 40 px), or 120 px for a one-bar range. */
const histWidth = (v: ProfileView) => (v.x1 > v.x0 ? Math.max(40, 0.3 * (v.x1 - v.x0)) : 120);

function renderProfile(env: ToolEnv, d: DrawingData, v: ProfileView) {
  const { p } = v, max = Math.max(...p.rows.map((r) => r.volume)) || 1, W = histWidth(v);
  const op = d.style.fillOpacity ?? 0.35;
  const inVa = (k: number) => p.rows[k].lo >= p.val - 1e-12 && p.rows[k].hi <= p.vah + 1e-12;
  p.rows.forEach((r, k) => {
    if (r.volume <= 0) return;
    const y0 = env.yOf(r.hi), y1 = env.yOf(r.lo), h = Math.max(1, y1 - y0 - 1), wUp = (W * r.up) / max, wDn = (W * r.down) / max;
    const a = inVa(k) ? op : op * 0.45;
    fill(env, d, () => env.ctx.rect(v.x0, y0, wUp, h), a, d.style.color ?? env.color);
    fill(env, d, () => env.ctx.rect(v.x0 + wUp, y0, wDn, h), a, d.style.fillColor ?? DOWN_COLOR);
  });
  // Range frame, POC, VAH, VAL.
  stroke(env, { ...d, style: { ...d.style, lineStyle: "dotted" } }, () => { env.ctx.rect(v.x0, env.yOf(p.rows[p.rows.length - 1].hi), Math.max(v.x1 - v.x0, W), env.yOf(p.rows[0].lo) - env.yOf(p.rows[p.rows.length - 1].hi)); });
  const xr = Math.max(v.x1, v.x0 + W);
  const lines: [string, number, "solid" | "dashed"][] = [["POC", p.pocPrice, "solid"], ["VAH", p.vah, "dashed"], ["VAL", p.val, "dashed"]];
  for (const [name, price, ls] of lines) {
    const y = env.yOf(price);
    stroke(env, { ...d, style: { ...d.style, lineStyle: ls, lineWidth: name === "POC" ? 2 : 1 } }, () => { env.ctx.moveTo(v.x0, y); env.ctx.lineTo(xr, y); });
    if (d.style.showLabels !== false) label(env, d, `${name} ${env.fmt(price)}`, xr + 4, y);
  }
  if (d.style.showLabels !== false) {
    const top = env.yOf(p.rows[p.rows.length - 1].hi) - 12;
    label(env, d, `Volume profile (OHLCV approximation) · ${v.count} bars · ${p.rows.length} rows · value area ${(p.valueArea * 100).toFixed(0)}% · up/down by bar direction`, v.x0, top);
  }
}
function hitProfile(env: ToolEnv, v: ProfileView, q: { x: number; y: number }) {
  const { p } = v, W = histWidth(v), xr = Math.max(v.x1, v.x0 + W);
  const yTop = env.yOf(p.rows[p.rows.length - 1].hi), yBot = env.yOf(p.rows[0].lo);
  if (q.x >= v.x0 - TOL && q.x <= v.x0 + W && q.y >= yTop - TOL && q.y <= yBot + TOL) return true;
  return [p.pocPrice, p.vah, p.val].some((price) => distToSegment(q, { x: v.x0, y: env.yOf(price) }, { x: xr, y: env.yOf(price) }) <= TOL);
}

function profileTool(anchors: 1 | 2): ToolSpec {
  const dataOf = (d: DrawingData) => (anchors === 1 ? toEnd(d) : d);
  return {
    anchors,
    render(env, pts, d) {
      const r = profileFor(env, dataOf(d));
      if (!r.view) {
        label(env, d, `Volume profile unavailable: ${r.reason}`, pts[0].x + 4, pts[0].y - 6);
        if (pts[1]) stroke(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, () => { env.ctx.moveTo(pts[0].x, pts[0].y); env.ctx.lineTo(pts[1].x, pts[1].y); });
        return;
      }
      renderProfile(env, d, r.view);
    },
    hit(env, pts, q, d) {
      const r = profileFor(env, dataOf(d));
      if (!r.view) return Math.hypot(q.x - pts[0].x, q.y - pts[0].y) <= TOL + 4;
      return hitProfile(env, r.view, q);
    },
  };
}

/** Anchored VWAP: the B.05 VWAP channel calculation from the anchor to the last loaded bar. */
const vwapChannel = CHANNEL_TOOLS["vwap-channel"];
export const anchoredVwapTool: ToolSpec = {
  anchors: 1,
  render(env, pts, d) {
    const d2 = toEnd(d);
    vwapChannel.render(env, [pts[0], env.px(d2.points[1] as DrawingPoint)], d2);
  },
  hit: (env, pts, q, d) => {
    const d2 = toEnd(d);
    return vwapChannel.hit(env, [pts[0], env.px(d2.points[1] as DrawingPoint)], q, d2);
  },
};

export const fixedRangeProfileTool = profileTool(2);
export const anchoredProfileTool = profileTool(1);

export const VOLUME_TOOLS: Record<string, ToolSpec> = {
  "anchored-vwap": anchoredVwapTool,
  "fixed-range-profile": fixedRangeProfileTool,
  "anchored-profile": anchoredProfileTool,
};
