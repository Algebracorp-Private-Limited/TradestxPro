/**
 * XChart PRO trendline tool pack (B.04). Registered on the single SDK drawing engine through its
 * registerTool extension point; anchors are time/price like every other drawing.
 */
import { distToSegment, type P } from "../../xchart-sdk/drawings/geometry.ts";
import { toolKit, type ToolEnv, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { DrawingData, DrawingPoint } from "../../xchart-sdk/drawings/types.ts";

const { line, label, fill, stroke, lineStats, fmtPct, pct, TOL } = toolKit;

/** Scale-invariant slope of a line between two anchors: price units per bar and compounded % per bar. */
export function lineSlope(a: DrawingPoint, b: DrawingPoint, bars: number): { perBar: number; pctPerBar: number } {
  if (!Number.isFinite(bars) || bars === 0) return { perBar: NaN, pctPerBar: NaN };
  const perBar = (b.price - a.price) / bars;
  const pctPerBar = a.price > 0 && b.price > 0 ? (Math.pow(b.price / a.price, 1 / bars) - 1) * 100 : NaN;
  return { perBar, pctPerBar };
}
/** Visual (screen) angle in degrees, counter-clockwise from the time axis. Depends on zoom and price scale. */
export const screenAngle = (a: P, b: P) => (Math.atan2(a.y - b.y, b.x - a.x) * 180) / Math.PI;

const duration = (s: number) => {
  const d = Math.abs(s) / 86400;
  return d >= 1 ? `${d.toFixed(1)} d` : `${(d * 24).toFixed(1)} h`;
};

export const infoLine: ToolSpec = {
  anchors: 2,
  render(env, [a, b], d) {
    line(env, d, a, b);
    const [pa, pb] = d.points;
    const bars = Math.round(env.bars(pa, pb));
    const text = `${env.fmt(pb.price - pa.price)} (${fmtPct(pct(pa.price, pb.price))}) · ${bars} bars · ${duration(pb.time - pa.time)} · ${screenAngle(a, b).toFixed(1)}° on screen`;
    label(env, d, text, (a.x + b.x) / 2, Math.max(a.y, b.y) + 16, "center", true);
    lineStats(env, { ...d, style: { ...d.style, percentChange: false, barCount: false } }, a, b);
  },
  hit: (_env, [a, b], p) => distToSegment(p, a, b) <= TOL,
};

export const trendAngle: ToolSpec = {
  anchors: 2,
  render(env, [a, b], d) {
    line(env, d, a, b);
    const r = Math.min(40, Math.hypot(b.x - a.x, b.y - a.y) / 2);
    stroke(env, { ...d, style: { ...d.style, lineStyle: "dotted" } }, () => {
      env.ctx.moveTo(a.x, a.y);
      env.ctx.lineTo(a.x + Math.max(r * 1.5, 30) * Math.sign(b.x - a.x || 1), a.y);
    }, 1);
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    stroke(env, d, () => env.ctx.arc(a.x, a.y, r, b.x >= a.x ? 0 : Math.PI, ang, (b.x >= a.x ? ang < 0 : ang > -Math.PI && ang < Math.PI && ang > 0)), 1);
    const [pa, pb] = d.points;
    const s = lineSlope(pa, pb, env.bars(pa, pb));
    label(env, d, `${screenAngle(a, b).toFixed(1)}° (screen) · ${env.fmt(s.perBar)}/bar · ${fmtPct(s.pctPerBar)}/bar`, a.x + r + 6, a.y + (b.y < a.y ? 12 : -12));
  },
  hit: (_env, [a, b], p) => distToSegment(p, a, b) <= TOL,
};

export const crossLine: ToolSpec = {
  anchors: 1,
  render(env, [a], d) {
    line(env, d, { x: 0, y: a.y }, { x: env.width, y: a.y });
    line(env, d, { x: a.x, y: env.top }, { x: a.x, y: env.top + env.height });
    if (d.style.showLabels !== false) {
      label(env, d, env.fmt(d.points[0].price), 6, a.y - 8);
      label(env, d, env.timeLabel(d.points[0].time), a.x + 4, env.top + 12);
    }
  },
  hit: (_env, [a], p) => Math.abs(p.y - a.y) <= TOL || Math.abs(p.x - a.x) <= TOL,
};

/** Price zone: a time-anchored price band (support, resistance, supply or demand), extended right by default. */
export const priceZone: ToolSpec = {
  anchors: 2,
  render(env, [a, b], d) {
    const x0 = Math.min(a.x, b.x), x1 = d.style.extendRight === false ? Math.max(a.x, b.x) : env.width;
    const y0 = Math.min(a.y, b.y), h = Math.abs(b.y - a.y);
    fill(env, d, () => env.ctx.rect(x0, y0, x1 - x0, h), d.style.fillOpacity ?? 0.14);
    stroke(env, d, () => {
      env.ctx.moveTo(x0, y0);
      env.ctx.lineTo(x1, y0);
      env.ctx.moveTo(x0, y0 + h);
      env.ctx.lineTo(x1, y0 + h);
    }, 1);
    if (d.style.showLabels !== false) {
      const hi = Math.max(d.points[0].price, d.points[1].price), lo = Math.min(d.points[0].price, d.points[1].price);
      label(env, d, `${d.text ?? "Zone"} ${env.fmt(lo)}–${env.fmt(hi)}`, x0 + 4, y0 - 8);
    }
  },
  hit(env, [a, b], p, d: DrawingData) {
    const x0 = Math.min(a.x, b.x), x1 = d.style.extendRight === false ? Math.max(a.x, b.x) : env.width;
    return p.x >= x0 - TOL && p.x <= x1 + TOL && p.y >= Math.min(a.y, b.y) - TOL && p.y <= Math.max(a.y, b.y) + TOL;
  },
};

export const LINE_TOOLS: Record<string, ToolSpec> = { "info-line": infoLine, "trend-angle": trendAngle, "cross-line": crossLine, "price-zone": priceZone };
export type { ToolEnv };
