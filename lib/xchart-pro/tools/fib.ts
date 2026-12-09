/**
 * XChart PRO Fibonacci tool pack (B.06 standard tools 6–11), registered on the single SDK drawing engine.
 *
 * Anchor semantics (see docs/project/XCHART_FIBONACCI_METHODOLOGY.md §2):
 *  - Time projections (trend-based time) count **bars** (trading bars; session gaps are skipped, not counted).
 *  - Circles, arcs, spiral and wedge are defined in **bar–price coordinates** normalised by the anchors' bar and
 *    price distances. Their meaning (which bars and prices a level passes through) is therefore unchanged by zoom,
 *    pan, resize or price-scale changes; only their on-screen shape changes. Points are mapped through the engine's
 *    price scale, so they are exact on log scales too.
 *  - Pitchfan rays are straight lines in bar–price space from the pivot through Fibonacci divisions of the
 *    reaction segment.
 */
import { FIB_EXTENSION, FIB_EXTENSION_COMMON, FIB_FAN, FIB_RETRACEMENT, FIB_RETRACEMENT_COMMON, distToSegment, type P } from "../../xchart-sdk/drawings/geometry.ts";
import { toolKit, type ToolEnv, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { DrawingData } from "../../xchart-sdk/drawings/types.ts";

const { line, label, stroke, levelStyle, TOL } = toolKit;

export const FIB_TREND_TIME = [0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.618, 3.618, 4.236];
export const FIB_CIRCLES = [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618];
export const FIB_ARCS = [0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const FIB_WEDGE = [0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const FIB_PITCHFAN = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const PHI = (1 + Math.sqrt(5)) / 2;

/** Bar–price frame of two anchors: unit lengths are the anchors' bar distance and price distance. */
type Frame = { ux: number; uy: number; dxPx: number; zero: boolean };
function frame(env: ToolEnv, d: DrawingData, i = 0, j = 1): Frame {
  const ux = Math.abs(env.bars(d.points[i], d.points[j])), uy = Math.abs(d.points[j].price - d.points[i].price);
  return { ux, uy, dxPx: env.xAt(1) - env.xAt(0), zero: !(ux > 1e-9) || !(uy > 0) };
}
/** Screen point of (u, v) in units of the frame, relative to anchor k. */
const at = (env: ToolEnv, d: DrawingData, f: Frame, k: number, u: number, v: number): P => ({
  x: env.px(d.points[k]).x + u * f.ux * f.dxPx,
  y: env.yOf(d.points[k].price + v * f.uy),
});
function poly(env: ToolEnv, d: DrawingData, pts: P[]) {
  stroke(env, d, () => pts.forEach((q, j) => (j ? env.ctx.lineTo(q.x, q.y) : env.ctx.moveTo(q.x, q.y))));
}
const nearPoly = (p: P, pts: P[]) => pts.some((q, j) => j > 0 && distToSegment(p, pts[j - 1], q) <= TOL);
const zeroLabel = (env: ToolEnv, d: DrawingData, a: P) => label(env, d, "Zero-length anchors: no levels", a.x + 4, a.y - 6);

/** Elliptical arc in frame units: centre anchor k, radius r (units), angles t0..t1 (radians, counter-clockwise, v up). */
function arc(env: ToolEnv, d: DrawingData, f: Frame, k: number, r: number, t0: number, t1: number, n = 72): P[] {
  const out: P[] = [];
  for (let s = 0; s <= n; s++) {
    const t = t0 + ((t1 - t0) * s) / n;
    out.push(at(env, d, f, k, r * Math.cos(t), r * Math.sin(t)));
  }
  return out;
}
const levelsOf = (d: DrawingData, def: number[]) => d.style.levels ?? def;

// ---------------------------------------------------------------- 6. trend-based Fibonacci time
/** Vertical lines at C + r·|bars(A, B)| for each ratio r (bar-index convention). */
export const fibTrendTime: ToolSpec = {
  anchors: 3,
  render(env, [a, b, c], d) {
    line(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, a, b);
    line(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, b, c);
    const unit = Math.abs(env.bars(d.points[0], d.points[1]));
    levelsOf(d, FIB_TREND_TIME).forEach((r, i) => {
      const ds = levelStyle(d, r, i);
      if (!ds) return;
      const x = env.xAfter(d.points[2], r * unit);
      if (x < -1 || x > env.width + 1) return;
      line(env, ds, { x, y: env.top }, { x, y: env.top + env.height });
      if (d.style.showLabels !== false) label(env, ds, `${r} · ${Math.round(r * unit)} bars`, x + 3, env.top + 10);
    });
  },
  hit(env, [a, b, c], p, d) {
    const unit = Math.abs(env.bars(d.points[0], d.points[1]));
    return distToSegment(p, a, b) <= TOL || distToSegment(p, b, c) <= TOL || levelsOf(d, FIB_TREND_TIME).some((r) => Math.abs(env.xAfter(d.points[2], r * unit) - p.x) <= TOL);
  },
};

// ---------------------------------------------------------------- 7. circles
/** Ellipses centred on anchor 1 in bar–price units; level 1 passes through anchor 2 (radius √2 units). */
function circlePaths(env: ToolEnv, d: DrawingData) {
  const f = frame(env, d);
  return { f, rings: levelsOf(d, FIB_CIRCLES).map((r, i) => ({ r, i, pts: f.zero ? [] : arc(env, d, f, 0, r * Math.SQRT2, 0, Math.PI * 2, 96) })) };
}
export const fibCircles: ToolSpec = {
  anchors: 2,
  render(env, [a, b], d) {
    const { f, rings } = circlePaths(env, d);
    line(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, a, b);
    if (f.zero) return zeroLabel(env, d, a);
    for (const { r, i, pts } of rings) {
      const ds = levelStyle(d, r, i);
      if (!ds) continue;
      poly(env, ds, pts);
      if (d.style.showLabels !== false) label(env, ds, String(r), pts[0].x + 3, pts[0].y - 3);
    }
  },
  hit: (env, [a, b], p, d) => distToSegment(p, a, b) <= TOL || circlePaths(env, d).rings.some((g) => nearPoly(p, g.pts)),
};

// ---------------------------------------------------------------- 9. speed resistance arcs
/** Half-ellipses centred on anchor 2 (the trend end), forward in time, radius r·√2 units (level 1 reaches anchor 1's price). */
function arcPaths(env: ToolEnv, d: DrawingData) {
  const f = frame(env, d);
  return { f, arcs: levelsOf(d, FIB_ARCS).map((r, i) => ({ r, i, pts: f.zero ? [] : arc(env, d, f, 1, r * Math.SQRT2, -Math.PI / 2, Math.PI / 2) })) };
}
export const fibArcs: ToolSpec = {
  anchors: 2,
  render(env, [a, b], d) {
    const { f, arcs } = arcPaths(env, d);
    line(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, a, b);
    if (f.zero) return zeroLabel(env, d, a);
    const down = d.points[0].price < d.points[1].price; // label on the retracement side
    for (const { r, i, pts } of arcs) {
      const ds = levelStyle(d, r, i);
      if (!ds) continue;
      poly(env, ds, pts);
      const q = down ? pts[0] : pts[pts.length - 1];
      if (d.style.showLabels !== false) label(env, ds, String(r), q.x + 3, q.y);
    }
  },
  hit: (env, [a, b], p, d) => distToSegment(p, a, b) <= TOL || arcPaths(env, d).arcs.some((g) => nearPoly(p, g.pts)),
};

// ---------------------------------------------------------------- 8. spiral
/**
 * Golden (logarithmic) spiral centred on anchor 1 in bar–price units, ρ(θ) = ρ₀·φ^(2θ/π) (growing by φ every quarter
 * turn), passing through anchor 2. Counter-clockwise by default; `reverse` turns it clockwise.
 */
function spiralPath(env: ToolEnv, d: DrawingData) {
  const f = frame(env, d);
  if (f.zero) return { f, pts: [] as P[] };
  const sx = Math.sign(env.bars(d.points[0], d.points[1])) || 1, sy = Math.sign(d.points[1].price - d.points[0].price) || 1;
  const dir = d.style.reverse ? -1 : 1, tb = Math.atan2(sy, sx), rb = Math.SQRT2;
  const pts: P[] = [];
  for (let s = -360; s <= 240; s++) {
    const dt = (s / 120) * Math.PI; // from 3 turns inside to 2 turns outside anchor 2
    const rho = rb * Math.pow(PHI, (2 * dt) / Math.PI), t = tb + dir * dt;
    pts.push(at(env, d, f, 0, rho * Math.cos(t), rho * Math.sin(t)));
  }
  return { f, pts };
}
export const fibSpiral: ToolSpec = {
  anchors: 2,
  render(env, [a, b], d) {
    const { f, pts } = spiralPath(env, d);
    line(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, a, b);
    if (f.zero) return zeroLabel(env, d, a);
    poly(env, d, pts);
  },
  hit: (env, [a, b], p, d) => distToSegment(p, a, b) <= TOL || nearPoly(p, spiralPath(env, d).pts),
};

// ---------------------------------------------------------------- 10. wedge
/** Apex anchor 1; edges through anchors 2 and 3; level arcs at r·|apex→anchor 2| (bar–price units of that edge). */
function wedgePaths(env: ToolEnv, d: DrawingData) {
  const f = frame(env, d);
  if (f.zero) return { f, edges: [] as P[][], arcs: [] as { r: number; i: number; pts: P[] }[] };
  const u2 = env.bars(d.points[0], d.points[1]) / f.ux, v2 = (d.points[1].price - d.points[0].price) / f.uy;
  const u3 = env.bars(d.points[0], d.points[2]) / f.ux, v3 = (d.points[2].price - d.points[0].price) / f.uy;
  const t2 = Math.atan2(v2, u2);
  let t3 = Math.atan2(v3, u3);
  if (t3 - t2 > Math.PI) t3 -= 2 * Math.PI;
  if (t2 - t3 > Math.PI) t3 += 2 * Math.PI;
  const base = Math.hypot(u2, v2), lv = levelsOf(d, FIB_WEDGE), rmax = Math.max(1, ...lv) * base;
  const edge = (t: number) => [at(env, d, f, 0, 0, 0), at(env, d, f, 0, rmax * Math.cos(t), rmax * Math.sin(t))];
  return { f, edges: [edge(t2), edge(t3)], arcs: lv.map((r, i) => ({ r, i, pts: arc(env, d, f, 0, r * base, t2, t3, 48) })) };
}
export const fibWedge: ToolSpec = {
  anchors: 3,
  render(env, [a], d) {
    const { f, edges, arcs } = wedgePaths(env, d);
    if (f.zero) return zeroLabel(env, d, a);
    for (const e of edges) poly(env, d, e);
    for (const { r, i, pts } of arcs) {
      const ds = levelStyle(d, r, i);
      if (!ds) continue;
      poly(env, ds, pts);
      if (d.style.showLabels !== false) label(env, ds, String(r), pts[pts.length - 1].x + 3, pts[pts.length - 1].y);
    }
  },
  hit: (env, _pts, p, d) => {
    const w = wedgePaths(env, d);
    return w.edges.some((e) => nearPoly(p, e)) || w.arcs.some((g) => nearPoly(p, g.pts));
  },
};

// ---------------------------------------------------------------- 11. pitchfan
/** Rays from the pivot (anchor 1) through B + r·(C − B) in bar–price space; r = 0.5 is the median line. */
function pitchfanRays(env: ToolEnv, d: DrawingData) {
  const [A, B, C] = d.points;
  const nb = env.bars(A, B), nc = env.bars(A, C);
  const x0 = env.px(A).x, dxPx = env.xAt(1) - env.xAt(0);
  return levelsOf(d, FIB_PITCHFAN).map((r, i) => {
    const n = nb + r * (nc - nb), p = B.price + r * (C.price - B.price);
    const pts: P[] = [];
    if (Math.abs(n) < 1e-9) return { r, i, pts };
    // Forward rays run to the right edge of the plot; a ray pointing back in time stops at its division point.
    const kmax = n > 0 ? Math.max(1, (env.width - x0) / (n * dxPx)) : 1;
    for (let s = 0; s <= 32; s++) {
      const k = (kmax * s) / 32;
      pts.push({ x: x0 + k * n * dxPx, y: env.yOf(A.price + k * (p - A.price)) });
    }
    return { r, i, pts };
  });
}
export const fibPitchfan: ToolSpec = {
  anchors: 3,
  render(env, [, b, c], d) {
    line(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, b, c);
    for (const { r, i, pts } of pitchfanRays(env, d)) {
      const ds = levelStyle(d, r, i);
      if (!ds || pts.length < 2) continue;
      poly(env, ds, pts);
      if (d.style.showLabels !== false) {
        const q = { x: b.x + r * (c.x - b.x), y: env.yOf(d.points[1].price + r * (d.points[2].price - d.points[1].price)) };
        label(env, ds, `${(r * 100).toFixed(1)}%`, q.x + 4, q.y);
      }
    }
  },
  hit: (env, [, b, c], p, d) => distToSegment(p, b, c) <= TOL || pitchfanRays(env, d).some((g) => nearPoly(p, g.pts)),
};

export const FIB_TOOLS: Readonly<Record<string, ToolSpec>> = {
  "fib-trend-time": fibTrendTime,
  "fib-circles": fibCircles,
  "fib-spiral": fibSpiral,
  "fib-arcs": fibArcs,
  "fib-wedge": fibWedge,
  "fib-pitchfan": fibPitchfan,
};

// ---------------------------------------------------------------- level defaults and presets (properties panel)
const FIB_CHANNEL_DEFAULT = [0, 0.382, 0.618, 1, 1.618];
/** The ratios each Fibonacci tool draws when the drawing has no `levels` of its own. */
export const FIB_DEFAULT_LEVELS: Readonly<Record<string, readonly number[]>> = {
  "fib-retracement": FIB_RETRACEMENT,
  "fib-extension": FIB_EXTENSION,
  "fib-fan": FIB_FAN,
  "fib-channel": FIB_CHANNEL_DEFAULT,
  "fib-trend-time": FIB_TREND_TIME,
  "fib-circles": FIB_CIRCLES,
  "fib-arcs": FIB_ARCS,
  "fib-wedge": FIB_WEDGE,
  "fib-pitchfan": FIB_PITCHFAN,
};
/** Built-in ratio presets (users can also save their own style templates). */
export const FIB_PRESETS: readonly { id: string; label: string; levels: readonly number[] }[] = [
  { id: "retracement-standard", label: "Retracement · standard", levels: FIB_RETRACEMENT },
  { id: "retracement-common", label: "Retracement · common (incl. 0.65, 0.705, 0.886)", levels: FIB_RETRACEMENT_COMMON },
  { id: "extension-common", label: "Extension · common (1.272 – 4.236)", levels: [0, 0.618, 1, ...FIB_EXTENSION_COMMON] },
  { id: "retracement-negative", label: "Retracement with negative extensions", levels: [-0.618, -0.272, 0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618] },
];
