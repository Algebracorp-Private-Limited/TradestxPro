/**
 * XChart PRO geometric shapes, brushes and arrows (B.13), on the single SDK drawing engine.
 *
 * Scale semantics, as declared in the registry:
 *
 * | Defined in | Tools | Behaviour |
 * |---|---|---|
 * | Bar–price coordinates (`price-time`) | Rotated rectangle (a parallelogram through three anchors), polyline, path, curve (quadratic Bézier), double curve (cubic Bézier), brush and highlighter strokes | The shape keeps its meaning under zoom and log scale |
 * | Screen geometry (`screen-geometry`) | Circle (radius = screen distance between the anchors), arc (circle through three anchors), arrow marker, arrow marks | Anchored at prices and times, but the drawn shape is a screen construction |
 *
 * Methodology: docs/project/XCHART_SHAPES_METHODOLOGY.md.
 */
import { distToSegment, pointInPolygon, type P } from "../../xchart-sdk/drawings/geometry.ts";
import { toolKit, type ToolEnv, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { DrawingData } from "../../xchart-sdk/drawings/types.ts";
import { nearPoly, poly } from "./patterns.ts";

const { stroke, fill, label, TOL } = toolKit;

// ---------------------------------------------------------------- pure geometry
export type BP = { i: number; p: number };
/** Fourth corner of the parallelogram A, B, C, D in bar–price space: D = A + C − B. */
export const parallelogramD = (a: BP, b: BP, c: BP): BP => ({ i: a.i + c.i - b.i, p: a.p + c.p - b.p });
/** Quadratic Bézier at t ∈ [0, 1]. */
export const quad = (a: BP, c: BP, b: BP, t: number): BP => ({ i: (1 - t) ** 2 * a.i + 2 * (1 - t) * t * c.i + t * t * b.i, p: (1 - t) ** 2 * a.p + 2 * (1 - t) * t * c.p + t * t * b.p });
/** Cubic Bézier at t ∈ [0, 1]. */
export function cubic(a: BP, c1: BP, c2: BP, b: BP, t: number): BP {
  const u = 1 - t, w = [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3];
  return { i: w[0] * a.i + w[1] * c1.i + w[2] * c2.i + w[3] * b.i, p: w[0] * a.p + w[1] * c1.p + w[2] * c2.p + w[3] * b.p };
}
/** Circle through three screen points (null when collinear). */
export function circleThrough(a: P, b: P, c: P): { cx: number; cy: number; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) return null;
  const s = (q: P) => q.x * q.x + q.y * q.y;
  const cx = (s(a) * (b.y - c.y) + s(b) * (c.y - a.y) + s(c) * (a.y - b.y)) / d;
  const cy = (s(a) * (c.x - b.x) + s(b) * (a.x - c.x) + s(c) * (b.x - a.x)) / d;
  return { cx, cy, r: Math.hypot(a.x - cx, a.y - cy) };
}
/**
 * Arc from `start` to `end` that passes through `via`, on the circle through all three. Returns the start and end
 * angles and the direction (counter-clockwise in canvas terms when `ccw`).
 */
export function arcThrough(start: P, end: P, via: P) {
  const c = circleThrough(start, via, end);
  if (!c) return null;
  const ang = (q: P) => Math.atan2(q.y - c.cy, q.x - c.cx);
  const a0 = ang(start), a1 = ang(end), av = ang(via);
  const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  // Clockwise sweep (increasing angle on canvas) from a0 reaches av before a1?
  const cw = norm(av - a0) < norm(a1 - a0);
  return { ...c, a0, a1, ccw: !cw };
}

// ---------------------------------------------------------------- helpers
function bpOf(env: ToolEnv, d: DrawingData): BP[] {
  const dx = env.xAt(1) - env.xAt(0) || 1, x0 = env.xAt(0);
  return d.points.map((q) => ({ i: (env.px(q).x - x0) / dx, p: q.price }));
}
const toScreen = (env: ToolEnv, q: BP): P => ({ x: env.xAt(q.i), y: env.yOf(q.p) });
function sampleCurve(env: ToolEnv, f: (t: number) => BP, n = 48): P[] {
  const out: P[] = [];
  for (let k = 0; k <= n; k++) out.push(toScreen(env, f(k / n)));
  return out.filter((q) => Number.isFinite(q.y));
}
function arrowHead(env: ToolEnv, d: DrawingData, a: P, b: P, size = 10) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  stroke(env, { ...d, style: { ...d.style, lineStyle: "solid" } }, () => {
    env.ctx.moveTo(b.x, b.y); env.ctx.lineTo(b.x - size * Math.cos(ang - 0.42), b.y - size * Math.sin(ang - 0.42));
    env.ctx.moveTo(b.x, b.y); env.ctx.lineTo(b.x - size * Math.cos(ang + 0.42), b.y - size * Math.sin(ang + 0.42));
  });
}
const closedPath = (env: ToolEnv, pts: P[]) => { pts.forEach((q, j) => (j ? env.ctx.lineTo(q.x, q.y) : env.ctx.moveTo(q.x, q.y))); env.ctx.closePath(); };
const textAt = (env: ToolEnv, d: DrawingData, x: number, y: number) => { if (d.text) label(env, d, d.text, x, y, "center"); };

// ---------------------------------------------------------------- shapes
function rectCorners(env: ToolEnv, d: DrawingData): P[] {
  const [a, b, c] = bpOf(env, d);
  return [a, b, c, parallelogramD(a, b, c)].map((q) => toScreen(env, q));
}
export const rotatedRectangleTool: ToolSpec = {
  anchors: 3,
  render(env, _pts, d) {
    const q = rectCorners(env, d);
    fill(env, d, () => closedPath(env, q), d.style.fillOpacity ?? 0.12);
    stroke(env, d, () => closedPath(env, q));
    textAt(env, d, (q[0].x + q[2].x) / 2, (q[0].y + q[2].y) / 2);
  },
  hit(env, _pts, p, d) {
    const q = rectCorners(env, d);
    return pointInPolygon(p, q) || nearPoly(p, [...q, q[0]]);
  },
};

export const circleTool: ToolSpec = {
  anchors: 2,
  render(env, [c, e], d) {
    const r = Math.hypot(e.x - c.x, e.y - c.y);
    fill(env, d, () => env.ctx.arc(c.x, c.y, r, 0, 2 * Math.PI), d.style.fillOpacity ?? 0.12);
    stroke(env, d, () => env.ctx.arc(c.x, c.y, r, 0, 2 * Math.PI));
    textAt(env, d, c.x, c.y);
  },
  hit: (_env, [c, e], p) => Math.hypot(p.x - c.x, p.y - c.y) <= Math.hypot(e.x - c.x, e.y - c.y) + TOL,
};

function polylineTool(arrow: boolean): ToolSpec {
  return {
    anchors: "multi",
    render(env, pts, d) {
      poly(env, d, pts);
      if (arrow && pts.length >= 2) arrowHead(env, d, pts[pts.length - 2], pts[pts.length - 1]);
    },
    hit: (_env, pts, p) => nearPoly(p, pts),
  };
}
export const polylineShapeTool = polylineTool(false);
export const pathTool = polylineTool(true);

export const arcTool: ToolSpec = {
  anchors: 3,
  render(env, [s, e, v], d) {
    const a = arcThrough(s, e, v);
    if (!a) return void poly(env, d, [s, e]);
    stroke(env, d, () => env.ctx.arc(a.cx, a.cy, a.r, a.a0, a.a1, a.ccw));
  },
  hit(_env, [s, e, v], p) {
    const a = arcThrough(s, e, v);
    if (!a) return distToSegment(p, s, e) <= TOL;
    if (Math.abs(Math.hypot(p.x - a.cx, p.y - a.cy) - a.r) > TOL) return false;
    const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const t = Math.atan2(p.y - a.cy, p.x - a.cx);
    return a.ccw ? norm(a.a0 - t) <= norm(a.a0 - a.a1) : norm(t - a.a0) <= norm(a.a1 - a.a0);
  },
};

/** Curve: anchors start, end, control (quadratic Bézier in bar–price space). */
const curvePts = (env: ToolEnv, d: DrawingData) => { const [a, b, c] = bpOf(env, d); return sampleCurve(env, (t) => quad(a, c, b, t)); };
export const curveTool: ToolSpec = {
  anchors: 3,
  render(env, pts, d) {
    poly(env, d, curvePts(env, d));
    stroke(env, { ...d, style: { ...d.style, lineStyle: "dotted", lineWidth: 1 } }, () => { env.ctx.moveTo(pts[0].x, pts[0].y); env.ctx.lineTo(pts[2].x, pts[2].y); env.ctx.lineTo(pts[1].x, pts[1].y); }, 0.5);
  },
  hit: (env, _pts, p, d) => nearPoly(p, curvePts(env, d)),
};
/** Double curve: anchors start, control 1, control 2, end (cubic Bézier in bar–price space; an S-curve when the controls are on opposite sides). */
const dcurvePts = (env: ToolEnv, d: DrawingData) => { const [a, c1, c2, b] = bpOf(env, d); return sampleCurve(env, (t) => cubic(a, c1, c2, b, t), 64); };
export const doubleCurveTool: ToolSpec = {
  anchors: 4,
  render: (env, _pts, d) => poly(env, d, dcurvePts(env, d)),
  hit: (env, _pts, p, d) => nearPoly(p, dcurvePts(env, d)),
};

// ---------------------------------------------------------------- brushes
/** Smoothed stroke through the freehand points: quadratic segments between successive midpoints. */
function smoothStroke(env: ToolEnv, pts: P[]) {
  const ctx = env.ctx;
  ctx.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 2) return void ctx.lineTo(pts[1].x, pts[1].y);
  for (let k = 1; k < pts.length - 1; k++) {
    const m = { x: (pts[k].x + pts[k + 1].x) / 2, y: (pts[k].y + pts[k + 1].y) / 2 };
    ctx.quadraticCurveTo(pts[k].x, pts[k].y, m.x, m.y);
  }
  const l = pts[pts.length - 1];
  ctx.lineTo(l.x, l.y);
}
export const HIGHLIGHTER_ALPHA = 0.35;
export const highlighterWidth = (d: DrawingData) => Math.max(10, (d.style.lineWidth ?? 1.5) * 6);
function brushTool(highlighter: boolean): ToolSpec {
  return {
    anchors: "freehand",
    render(env, pts, d) {
      if (pts.length < 2) return;
      const ctx = env.ctx;
      const prev = { cap: ctx.lineCap, join: ctx.lineJoin, alpha: ctx.globalAlpha };
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (highlighter) ctx.globalAlpha = HIGHLIGHTER_ALPHA;
      stroke(env, { ...d, style: { ...d.style, lineStyle: "solid" } }, () => smoothStroke(env, pts), highlighter ? highlighterWidth(d) : undefined);
      ctx.lineCap = prev.cap;
      ctx.lineJoin = prev.join;
      ctx.globalAlpha = prev.alpha;
    },
    hit: (_env, pts, p, d) => pts.some((q, j) => j > 0 && distToSegment(p, pts[j - 1], q) <= (highlighter ? highlighterWidth(d) / 2 : 0) + TOL),
  };
}
export const brushShapeTool = brushTool(false);
export const highlighterTool = brushTool(true);

// ---------------------------------------------------------------- arrows
/** Filled arrow polygon from tail a to head b (screen geometry); shaft and head scale with the line width. */
export function arrowPolygon(a: P, b: P, lineWidth = 1.5): P[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, nx = -uy, ny = ux;
  const shaft = Math.max(2, lineWidth * 1.5), head = Math.min(len * 0.6, Math.max(10, lineWidth * 7)), hw = head * 0.55;
  const hb = { x: b.x - ux * head, y: b.y - uy * head };
  return [
    { x: a.x + nx * shaft, y: a.y + ny * shaft }, { x: hb.x + nx * shaft, y: hb.y + ny * shaft }, { x: hb.x + nx * hw, y: hb.y + ny * hw }, b,
    { x: hb.x - nx * hw, y: hb.y - ny * hw }, { x: hb.x - nx * shaft, y: hb.y - ny * shaft }, { x: a.x - nx * shaft, y: a.y - ny * shaft },
  ];
}
export const arrowMarkerTool: ToolSpec = {
  anchors: 2,
  render(env, [a, b], d) {
    const pg = arrowPolygon(a, b, d.style.lineWidth);
    fill(env, d, () => closedPath(env, pg), Math.max(0.6, d.style.fillOpacity ?? 0.85));
    if (d.text) label(env, d, d.text, a.x, a.y + (a.y >= b.y ? 14 : -14), "center");
  },
  hit: (_env, [a, b], p, d) => { const pg = arrowPolygon(a, b, d.style.lineWidth); return pointInPolygon(p, pg) || nearPoly(p, [...pg, pg[0]]); },
};
/** Arrow mark: the tip touches the anchor price, the body sits below (up) or above (down). */
export function arrowMark(tip: P, up: boolean, size = 14): P[] {
  const s = up ? 1 : -1, w = size * 0.45, sh = size * 0.2;
  return [tip, { x: tip.x + w, y: tip.y + s * size * 0.55 }, { x: tip.x + sh, y: tip.y + s * size * 0.55 }, { x: tip.x + sh, y: tip.y + s * size * 1.3 }, { x: tip.x - sh, y: tip.y + s * size * 1.3 }, { x: tip.x - sh, y: tip.y + s * size * 0.55 }, { x: tip.x - w, y: tip.y + s * size * 0.55 }];
}
const markSize = (d: DrawingData) => Math.max(10, (d.style.fontSize ?? 12) * 1.2);
function arrowMarkTool(up: boolean): ToolSpec {
  return {
    anchors: 1,
    render(env, [tip], d) {
      const pg = arrowMark(tip, up, markSize(d));
      fill(env, d, () => closedPath(env, pg), 0.9, d.style.color ?? (up ? "#16a34a" : "#dc2626"));
      if (d.text) label(env, d, d.text, tip.x, tip.y + (up ? 1 : -1) * markSize(d) * 1.3 + (up ? 12 : -12), "center");
    },
    hit: (_env, [tip], p, d) => pointInPolygon(p, arrowMark(tip, up, markSize(d))) || Math.hypot(p.x - tip.x, p.y - tip.y) <= TOL,
  };
}
export const arrowUpTool = arrowMarkTool(true);
export const arrowDownTool = arrowMarkTool(false);

export const SHAPE_TOOLS: Record<string, ToolSpec> = {
  "rotated-rectangle": rotatedRectangleTool,
  circle: circleTool,
  polyline: polylineShapeTool,
  path: pathTool,
  arc: arcTool,
  curve: curveTool,
  "double-curve": doubleCurveTool,
  brush: brushShapeTool,
  highlighter: highlighterTool,
  "arrow-marker": arrowMarkerTool,
  "arrow-up": arrowUpTool,
  "arrow-down": arrowDownTool,
};
