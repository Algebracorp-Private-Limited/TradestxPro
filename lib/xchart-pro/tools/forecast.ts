/**
 * XChart PRO forecasting and projection drawing tools (B.10), on the single SDK drawing engine.
 *
 * | Tool | What it draws | How it is evaluated |
 * |---|---|---|
 * | Forecast | The user's target, from a source bar to a target price and time | Against bars that actually printed after the source: reached, not reached by the target time, or pending |
 * | Projection | A measured move: C + r·(B − A) in price and time, r = 1 by default (a convention) | Not evaluated |
 * | Bar pattern | A **hypothetical** copy of real bars A–B, placed at C, scaled multiplicatively so % moves are kept | Not evaluated |
 * | Scenario path | A **hypothetical** path through the user's points | Not evaluated |
 * | Volatility cone | The empirical range of past h-bar moves at the anchor (analytics/forecast.ts), from bars up to the anchor only | Not evaluated |
 *
 * Bar patterns and scenario paths are labelled as hypothetical on the chart. They never enter the bar series and
 * never feed indicators, alerts or analytics. Methodology: docs/project/XCHART_FORECAST_METHODOLOGY.md.
 */
import { distToSegment, type P } from "../../xchart-sdk/drawings/geometry.ts";
import { toolKit, type OhlcvBar, type ToolEnv, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { DrawingData, DrawingPoint } from "../../xchart-sdk/drawings/types.ts";
import { DEFAULT_CONE_LEVELS, DEFAULT_HORIZON, DEFAULT_LOOKBACK, empiricalCone, type Cone } from "../analytics/forecast.ts";
import { nearPoly, poly, statusBox } from "./patterns.ts";

const { stroke, fill, label, TOL } = toolKit;
const pct = (a: number, b: number) => `${b >= a ? "+" : ""}${(((b - a) / a) * 100).toFixed(2)}%`;
const dashed = (d: DrawingData): DrawingData => ({ ...d, style: { ...d.style, lineStyle: "dashed" } });
const FAR_PAST: DrawingPoint = { time: -1e12, price: 0 };

/** Absolute (fractional) bar index of an anchor, from the pane's x mapping. */
export function absIndex(env: ToolEnv, p: DrawingPoint): number {
  const dx = env.xAt(1) - env.xAt(0) || 1;
  return (env.px(p).x - env.xAt(0)) / dx;
}

// ---------------------------------------------------------------- forecast evaluation (pure)
export type ForecastOutcome =
  | { status: "reached"; at: number; adverse: number }
  | { status: "not reached"; adverse: number }
  | { status: "pending"; barsLeft: number; adverse: number };
/**
 * Evaluates a forecast from source (index s, price ps) to target (index t, price pt) against real bars.
 * - `bars[j]` has absolute index `from + j`; bars at or before s are ignored.
 * - **Reached:** the first bar after s, up to t, whose high (up forecast) or low (down forecast) touches pt.
 * - **Not reached:** no such bar, and the last loaded bar is at or after t.
 * - **Pending:** otherwise.
 * - `adverse`: the largest move against the forecast before the outcome, as a fraction of ps.
 */
export function forecastOutcome(s: number, ps: number, t: number, pt: number, from: number, bars: readonly OhlcvBar[]): ForecastOutcome {
  const up = pt >= ps;
  let adverse = 0, last = -Infinity;
  for (let j = 0; j < bars.length; j++) {
    const i = from + j;
    if (i <= s) continue;
    if (i > t) break;
    last = i;
    const b = bars[j];
    if (up ? b.h >= pt : b.l <= pt) return { status: "reached", at: i, adverse };
    adverse = Math.max(adverse, up ? (ps - b.l) / ps : (b.h - ps) / ps);
  }
  return last >= Math.floor(t) ? { status: "not reached", adverse } : { status: "pending", barsLeft: Math.max(0, Math.ceil(t - Math.max(last, s))), adverse };
}

// ---------------------------------------------------------------- forecast
export const forecastTool: ToolSpec = {
  anchors: 2,
  render(env, pts, d) {
    const [S, T] = d.points;
    const s = absIndex(env, S), t = absIndex(env, T), o = env.ohlcv(S, T);
    const out = forecastOutcome(s, S.price, t, T.price, o.from, o.bars);
    stroke(env, dashed(d), () => { env.ctx.moveTo(pts[0].x, pts[0].y); env.ctx.lineTo(pts[1].x, pts[1].y); });
    stroke(env, d, () => { env.ctx.arc(pts[1].x, pts[1].y, 4, 0, Math.PI * 2); });
    const head = `Forecast ${pct(S.price, T.price)} in ${Math.round(t - s)} bars`;
    const tail = out.status === "reached" ? `reached after ${out.at - Math.round(s)} bars` : out.status === "not reached" ? "not reached by the target time" : `pending (${out.barsLeft} bars left)`;
    if (d.style.showLabels !== false) label(env, d, `${head} · ${tail} · max adverse ${(out.adverse * 100).toFixed(2)}%`, pts[1].x + 8, pts[1].y);
  },
  hit: (_env, pts, p) => distToSegment(p, pts[0], pts[1]) <= TOL || Math.hypot(p.x - pts[1].x, p.y - pts[1].y) <= TOL + 4,
};

// ---------------------------------------------------------------- projection
export const PROJECTION_DEFAULT_LEVELS = [1] as const;
/** Measured-move target r: price C + r·(B − A) at bar C + r·(B − A) in bars. */
export function projectionTarget(a: { i: number; p: number }, b: { i: number; p: number }, c: { i: number; p: number }, r: number) {
  return { i: c.i + r * (b.i - a.i), p: c.p + r * (b.p - a.p) };
}
export const projectionTool: ToolSpec = {
  anchors: 3,
  render(env, pts, d) {
    const [A, B, C] = d.points;
    const ia = absIndex(env, A), ib = absIndex(env, B), ic = absIndex(env, C);
    poly(env, d, pts);
    const levels = d.style.levels?.length ? d.style.levels : PROJECTION_DEFAULT_LEVELS;
    const dx = env.xAt(1) - env.xAt(0);
    for (const r of levels) {
      const tg = projectionTarget({ i: ia, p: A.price }, { i: ib, p: B.price }, { i: ic, p: C.price }, r);
      const x = env.xAt(tg.i), y = env.yOf(tg.p);
      stroke(env, dashed(d), () => { env.ctx.moveTo(pts[2].x, pts[2].y); env.ctx.lineTo(x, y); env.ctx.moveTo(pts[2].x, y); env.ctx.lineTo(x + 3 * dx, y); });
      if (d.style.showLabels !== false) label(env, d, `${r.toFixed(3)} · ${env.fmt(tg.p)} (${pct(C.price, tg.p)}) · ${Math.round(tg.i - ic)} bars`, x + 3 * dx + 4, y);
    }
    if (d.style.showLabels !== false) statusBox(env, d, { x: pts[2].x, y: Math.min(...pts.map((q) => q.y)) - 24 }, "Projection · measured move from C (convention, not a forecast)");
  },
  hit(env, pts, p, d) {
    if (nearPoly(p, pts)) return true;
    const [A, B, C] = d.points;
    const levels = d.style.levels?.length ? d.style.levels : PROJECTION_DEFAULT_LEVELS;
    return levels.some((r) => {
      const tg = projectionTarget({ i: absIndex(env, A), p: A.price }, { i: absIndex(env, B), p: B.price }, { i: absIndex(env, C), p: C.price }, r);
      return distToSegment(p, pts[2], { x: env.xAt(tg.i), y: env.yOf(tg.p) }) <= TOL;
    });
  },
};

// ---------------------------------------------------------------- bar pattern
export const MAX_COPIED_BARS = 500;
/**
 * A hypothetical copy of bars, placed at index `at`. Each price is multiplied by `scale`, so percentage moves are
 * kept on both linear and log scales.
 */
export function copiedBars(src: readonly OhlcvBar[], at: number, scale: number): { i: number; o: number; h: number; l: number; c: number }[] {
  return src.slice(0, MAX_COPIED_BARS).map((b, j) => ({ i: at + j, o: b.o * scale, h: b.h * scale, l: b.l * scale, c: b.c * scale }));
}
function barPatternCopy(env: ToolEnv, d: DrawingData) {
  const [A, B, C] = d.points;
  const src = env.ohlcv(A, B).bars;
  if (!src.length || !(src[0].o > 0)) return [];
  return copiedBars(src, Math.round(absIndex(env, C)), C.price / src[0].o);
}
export const barPatternTool: ToolSpec = {
  anchors: 3,
  render(env, pts, d) {
    const copy = barPatternCopy(env, d), dx = env.xAt(1) - env.xAt(0), w = Math.max(1, dx * 0.3);
    stroke(env, dashed(d), () => { env.ctx.moveTo(pts[0].x, pts[0].y); env.ctx.lineTo(pts[1].x, pts[1].y); });
    stroke(env, dashed(d), () => {
      for (const b of copy) {
        const x = env.xAt(b.i), yo = env.yOf(b.o), yc = env.yOf(b.c);
        env.ctx.moveTo(x, env.yOf(b.h)); env.ctx.lineTo(x, Math.min(yo, yc));
        env.ctx.moveTo(x, Math.max(yo, yc)); env.ctx.lineTo(x, env.yOf(b.l));
        env.ctx.rect(x - w, Math.min(yo, yc), 2 * w, Math.max(1, Math.abs(yc - yo)));
      }
    });
    if (copy.length) {
      const top = Math.min(...copy.map((b) => env.yOf(b.h)));
      label(env, d, `Hypothetical copy of ${copy.length} bars (not market data)`, env.xAt(copy[0].i), top - 12);
    }
  },
  hit(env, pts, p, d) {
    if (distToSegment(p, pts[0], pts[1]) <= TOL) return true;
    const copy = barPatternCopy(env, d);
    if (!copy.length) return false;
    const x0 = env.xAt(copy[0].i), x1 = env.xAt(copy[copy.length - 1].i);
    const y0 = Math.min(...copy.map((b) => env.yOf(b.h))), y1 = Math.max(...copy.map((b) => env.yOf(b.l)));
    return p.x >= x0 - TOL && p.x <= x1 + TOL && p.y >= y0 - TOL && p.y <= y1 + TOL;
  },
};

// ---------------------------------------------------------------- scenario path
export const scenarioPathTool: ToolSpec = {
  anchors: "multi",
  render(env, pts, d) {
    poly(env, dashed(d), pts);
    const n = pts.length, a = pts[n - 2], b = pts[n - 1], ang = Math.atan2(b.y - a.y, b.x - a.x);
    stroke(env, d, () => {
      env.ctx.moveTo(b.x, b.y); env.ctx.lineTo(b.x - 9 * Math.cos(ang - 0.4), b.y - 9 * Math.sin(ang - 0.4));
      env.ctx.moveTo(b.x, b.y); env.ctx.lineTo(b.x - 9 * Math.cos(ang + 0.4), b.y - 9 * Math.sin(ang + 0.4));
    });
    if (d.style.showLabels !== false) {
      d.points.slice(1).forEach((q, k) => label(env, d, pct(d.points[k].price, q.price), (pts[k].x + pts[k + 1].x) / 2 + 4, (pts[k].y + pts[k + 1].y) / 2));
      label(env, d, `Hypothetical scenario path (not market data) · ${pct(d.points[0].price, d.points[n - 1].price)} overall`, pts[0].x, Math.min(...pts.map((q) => q.y)) - 14);
    }
  },
  hit: (_env, pts, p) => nearPoly(p, pts),
};

// ---------------------------------------------------------------- volatility cone
/** Cone at the anchor bar, from loaded bars up to and including it. Also returns the anchor close. */
export function coneAt(env: ToolEnv, d: DrawingData): { cone: Cone; base: number } | null {
  const o = env.ohlcv(FAR_PAST, d.points[0]);
  if (!o.bars.length) return null;
  const closes = o.bars.map((b) => b.c), a = closes.length - 1;
  const cone = empiricalCone(closes, a, d.style.period ?? DEFAULT_HORIZON, DEFAULT_LOOKBACK, d.style.levels?.length ? d.style.levels : DEFAULT_CONE_LEVELS);
  return cone ? { cone, base: closes[a] } : null;
}
function bandPolygon(env: ToolEnv, d: DrawingData, base: number, lo: number[], hi: number[]): P[] {
  const a = d.points[0], up: P[] = [{ x: env.px(a).x, y: env.yOf(base) }], dn: P[] = [];
  for (let h = 1; h <= lo.length; h++) {
    if (!Number.isFinite(lo[h - 1])) break;
    const x = env.xAfter(a, h);
    up.push({ x, y: env.yOf(base * Math.exp(hi[h - 1])) });
    dn.push({ x, y: env.yOf(base * Math.exp(lo[h - 1])) });
  }
  return [...up, ...dn.reverse()];
}
export const volatilityConeTool: ToolSpec = {
  anchors: 1,
  render(env, pts, d) {
    const c = coneAt(env, d);
    if (!c) {
      label(env, d, "Volatility cone · not enough history before this bar", pts[0].x + 6, pts[0].y);
      return;
    }
    const bands = [...c.cone.bands].sort((p, q) => q.level - p.level);
    bands.forEach((b, k) => {
      const poly2 = bandPolygon(env, d, c.base, b.lo, b.hi);
      fill(env, d, () => { poly2.forEach((q, j) => (j ? env.ctx.lineTo(q.x, q.y) : env.ctx.moveTo(q.x, q.y))); env.ctx.closePath(); }, (d.style.fillOpacity ?? 0.1) * (1 + k * 0.6));
      poly(env, dashed(d), [...poly2, poly2[0]]);
      if (d.style.showLabels !== false) {
        const h = b.hi.filter(Number.isFinite).length;
        if (h) label(env, d, `${(b.level * 100).toFixed(0)}%`, env.xAfter(d.points[0], h) + 4, env.yOf(c.base * Math.exp(b.hi[h - 1])));
      }
    });
    if (d.style.showLabels !== false) label(env, d, `Empirical ${c.cone.horizon}-bar range of past moves (${c.cone.lookback}-bar lookback) · not a directional forecast`, pts[0].x + 6, pts[0].y + 16);
  },
  hit(env, pts, p, d) {
    if (Math.hypot(p.x - pts[0].x, p.y - pts[0].y) <= TOL + 4) return true;
    const c = coneAt(env, d);
    if (!c) return false;
    const outer = c.cone.bands.reduce((m, b) => (b.level > m.level ? b : m));
    const poly2 = bandPolygon(env, d, c.base, outer.lo, outer.hi);
    return nearPoly(p, [...poly2, poly2[0]]);
  },
};

export const FORECAST_TOOLS: Record<string, ToolSpec> = {
  forecast: forecastTool,
  projection: projectionTool,
  "bar-pattern": barPatternTool,
  "scenario-path": scenarioPathTool,
  "volatility-cone": volatilityConeTool,
};
