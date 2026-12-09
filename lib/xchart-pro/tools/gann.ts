/**
 * XChart PRO Gann tool pack (B.07 Gann tools 1–7 and the Square of Nine overlay), on the single SDK drawing engine.
 *
 * Every Gann construction is defined in bar–price coordinates and rendered by sampling through the pane's price scale:
 *  - Angles use a price-to-time ratio in price units per bar. It is stored on the drawing (`pricePerBar`), or derived
 *    from the anchors (|ΔP| / |Δbars|) when unset. Both are properties of the drawing, never of the current zoom, so an
 *    angle passes through the same bars and prices after any zoom, pan, resize or linear/log switch.
 *  - Time counts trading bars (session gaps are not counted), consistent with the Fibonacci time tools.
 * Gann tools are geometric analytical techniques; nothing here forecasts or guarantees a market outcome.
 * Methodology: docs/project/XCHART_PITCHFORK_GANN_METHODOLOGY.md §3–§4.
 */
import { distToSegment, type P } from "../../xchart-sdk/drawings/geometry.ts";
import { toolKit, type ToolEnv, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { DrawingData } from "../../xchart-sdk/drawings/types.ts";

const { stroke, fill, label, levelStyle, TOL } = toolKit;

// ---------------------------------------------------------------- pure maths
/** Gann angles as price units per time unit, relative to the 1×1 (= pricePerBar per bar). */
export const GANN_ANGLES = [1 / 8, 1 / 4, 1 / 3, 1 / 2, 1, 2, 3, 4, 8];
/** "price×time": 2 → "2×1" (two price units per bar unit), 0.5 → "1×2". */
export function gannAngleLabel(a: number): string {
  if (a >= 1) return `${+a.toFixed(3)}×1`;
  const inv = 1 / a;
  return Math.abs(inv - Math.round(inv)) < 1e-9 ? `1×${Math.round(inv)}` : `${+a.toFixed(3)}×1`;
}
export const GANN_BOX_LEVELS = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1];
export const GANN_EIGHTHS = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
export const GANN_TIME_LEVELS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
export const GANN_PRICE_LEVELS = [...GANN_EIGHTHS, 1.25, 1.5, 2];
export const SQ9_DEGREES = [45, 90, 135, 180, 225, 270, 315, 360];

/**
 * Square of Nine: the price reached by rotating `deg` degrees from `price` on the square-root spiral,
 * (√price + deg/180)². One full turn (360°) adds 2 to the square root. Null for non-positive results.
 */
export function squareOfNine(price: number, deg: number): number | null {
  if (!(price > 0) || !Number.isFinite(deg)) return null;
  const r = Math.sqrt(price) + deg / 180;
  return r > 0 ? r * r : null;
}
/** Square of Nine table (calculator): levels above and below `price` for each rotation. */
export function squareOfNineTable(price: number, degrees: readonly number[] = SQ9_DEGREES) {
  return degrees.map((deg) => ({ deg, up: squareOfNine(price, deg), down: squareOfNine(price, -deg) }));
}
/** Angle in degrees on the Square of Nine of `price` (position of √price on its ring, mod 360). */
export function squareOfNineAngle(price: number): number | null {
  if (!(price > 0)) return null;
  return (((Math.sqrt(price) * 180) % 360) + 360) % 360;
}

/** Price-to-time ratio of a drawing: stored `pricePerBar`, else |ΔP| / |Δbars| of anchors 1 and 2 (null if undefined). */
export function gannRatio(d: DrawingData, bars: number): { ppb: number; stored: boolean } | null {
  if (d.style.pricePerBar && d.style.pricePerBar > 0) return { ppb: d.style.pricePerBar, stored: true };
  const dp = Math.abs(d.points[1].price - d.points[0].price);
  return Math.abs(bars) > 1e-9 && dp > 0 ? { ppb: dp / Math.abs(bars), stored: false } : null;
}

// ---------------------------------------------------------------- bar–price frame helpers
/** Frame relative to anchor 1 (bar 0). */
function frame(env: ToolEnv, d: DrawingData) {
  const x0 = env.px(d.points[0]).x, dx = env.xAt(1) - env.xAt(0) || 1;
  const xOf = (i: number) => x0 + i * dx, iOf = (x: number) => (x - x0) / dx;
  const nb = d.points.length > 1 ? env.bars(d.points[0], d.points[1]) : 0;
  return { xOf, iOf, nb, at: (i: number, p: number): P => ({ x: xOf(i), y: env.yOf(p) }) };
}
type Frame = ReturnType<typeof frame>;
/** Samples a straight bar–price segment (exact on log scales, straight on linear). */
function seg(f: Frame, i0: number, p0: number, i1: number, p1: number, n = 16): P[] {
  const out: P[] = [];
  for (let s = 0; s <= n; s++) out.push(f.at(i0 + ((i1 - i0) * s) / n, p0 + ((p1 - p0) * s) / n));
  return out;
}
function poly(env: ToolEnv, d: DrawingData, pts: P[]) {
  if (pts.length > 1) stroke(env, d, () => pts.forEach((q, j) => (j ? env.ctx.lineTo(q.x, q.y) : env.ctx.moveTo(q.x, q.y))));
}
const nearPoly = (p: P, pts: P[]) => pts.some((q, j) => j > 0 && distToSegment(p, pts[j - 1], q) <= TOL);
const dashed = (d: DrawingData): DrawingData => ({ ...d, style: { ...d.style, lineStyle: "dashed" } });
const zero = (env: ToolEnv, d: DrawingData, a: P, why = "Zero-length anchors: nothing to draw") => label(env, d, why, a.x + 4, a.y - 6);
const lv = (d: DrawingData, def: readonly number[]) => d.style.levels ?? [...def];
const fmtBars = (n: number) => `${+n.toFixed(1)} bars`;

/** Paths of one tool for rendering and hit-testing: each path has its own style (level colour / hidden). */
type Path = { pts: P[]; d: DrawingData; text?: string; at?: P };
/** Approximate label box (11px UI font) used to skip a label that would overprint one already drawn. */
const LABEL_W = 6.2, LABEL_H = 12;
function draw(env: ToolEnv, paths: Path[]) {
  const placed: { x: number; y: number; w: number }[] = [];
  for (const p of paths) {
    poly(env, p.d, p.pts);
    if (!p.text || !p.at) continue;
    const x = p.at.x + 3, y = p.at.y - 3, w = p.text.length * LABEL_W;
    // Lines are always drawn; only a colliding label is dropped (its value stays in the properties panel).
    if (placed.some((q) => x < q.x + q.w && q.x < x + w && Math.abs(y - q.y) < LABEL_H)) continue;
    placed.push({ x, y, w });
    label(env, p.d, p.text, x, y);
  }
}

// ---------------------------------------------------------------- 1. Gann box
/** Box between anchors 1 and 2 with time divisions (vertical) and price divisions (horizontal) at the same ratios, plus both diagonals. */
function boxPaths(env: ToolEnv, d: DrawingData): Path[] | null {
  const f = frame(env, d), [A, B] = d.points;
  if (Math.abs(f.nb) < 1e-9 || A.price === B.price) return null;
  const out: Path[] = [{ pts: seg(f, 0, A.price, f.nb, B.price), d: dashed(d) }, { pts: seg(f, 0, B.price, f.nb, A.price), d: dashed(d) }];
  lv(d, GANN_BOX_LEVELS).forEach((r, idx) => {
    const ds = levelStyle(d, r, idx);
    if (!ds) return;
    const p = A.price + r * (B.price - A.price), i = r * f.nb;
    out.push({ pts: seg(f, 0, p, f.nb, p, 1), d: ds, text: d.style.showLabels === false ? undefined : `${r}${d.style.priceLabels === false ? "" : `  ${env.fmt(p)}`}`, at: f.at(Math.max(0, f.nb), p) });
    out.push({ pts: seg(f, i, A.price, i, B.price, 1), d: ds, text: d.style.timeLabels === false || d.style.showLabels === false ? undefined : `${r} · ${fmtBars(Math.abs(i))}`, at: f.at(i, Math.min(A.price, B.price)) });
  });
  return out;
}
export const gannBox: ToolSpec = {
  anchors: 2,
  render(env, [a, b], d) {
    const ps = boxPaths(env, d);
    if (!ps) return zero(env, d, a);
    if (d.style.fillOpacity) fill(env, d, () => env.ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)), d.style.fillOpacity);
    draw(env, ps);
  },
  hit: (env, _p, p, d) => !!boxPaths(env, d)?.some((q) => nearPoly(p, q.pts)),
};

// ---------------------------------------------------------------- 3. Gann square (anchor-defined ratio)
/**
 * Square between anchors 1 and 2 whose own ratio defines the 1×1 (its diagonal): angles fan from anchor 1 and are
 * clipped to the square; quarter lines at 0.25/0.5/0.75 in both axes.
 */
function squarePaths(env: ToolEnv, d: DrawingData): Path[] | null {
  const f = frame(env, d), [A, B] = d.points, dp = B.price - A.price;
  if (Math.abs(f.nb) < 1e-9 || dp === 0) return null;
  const out: Path[] = [];
  for (const q of [0, 0.25, 0.5, 0.75, 1]) {
    const p = A.price + q * dp, i = q * f.nb;
    out.push({ pts: seg(f, 0, p, f.nb, p, 1), d: q === 0 || q === 1 ? d : dashed(d) }, { pts: seg(f, i, A.price, i, B.price, 1), d: q === 0 || q === 1 ? d : dashed(d) });
  }
  out.push({ pts: seg(f, 0, B.price, f.nb, A.price), d: dashed(d) });
  lv(d, GANN_ANGLES).forEach((a, idx) => {
    const ds = levelStyle(d, a, idx);
    if (!ds || !(a > 0)) return;
    // Ray from A: price = A + a·dp·(i/nb); leaves the square at i = nb (a ≤ 1) or at price B (a > 1).
    const t = Math.min(1, 1 / a), i1 = t * f.nb, p1 = A.price + a * dp * t;
    out.push({ pts: seg(f, 0, A.price, i1, p1), d: ds, text: d.style.showLabels === false ? undefined : gannAngleLabel(a), at: f.at(i1, p1) });
  });
  return out;
}
export const gannSquare: ToolSpec = {
  anchors: 2,
  render(env, [a, b], d) {
    const ps = squarePaths(env, d);
    if (!ps) return zero(env, d, a);
    if (d.style.fillOpacity) fill(env, d, () => env.ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)), d.style.fillOpacity);
    draw(env, ps);
  },
  hit: (env, _p, p, d) => !!squarePaths(env, d)?.some((q) => nearPoly(p, q.pts)),
};

// ---------------------------------------------------------------- 2. Gann square fixed (stored ratio)
/**
 * Square of n bars × n·pricePerBar from anchor 1 (n = |bars to anchor 2|, rounded, ≥ 1). Anchor 2 sets only the size
 * and direction; the price side comes from the stored ratio, so the 1×1 diagonal is the true 1×1 angle. Divided in
 * eighths (or `levels`), with both diagonals.
 */
function squareFixedPaths(env: ToolEnv, d: DrawingData): { paths: Path[]; n: number; side: number; stored: boolean } | null {
  const f = frame(env, d), [A, B] = d.points, n = Math.max(1, Math.round(Math.abs(f.nb)));
  const g = gannRatio(d, f.nb);
  if (!g || Math.abs(f.nb) < 1e-9) return null;
  const sx = Math.sign(f.nb) || 1, sy = Math.sign(B.price - A.price) || 1, side = n * g.ppb, i1 = sx * n, p1 = A.price + sy * side;
  const paths: Path[] = [{ pts: seg(f, 0, A.price, i1, p1), d }, { pts: seg(f, 0, p1, i1, A.price), d: dashed(d) }];
  lv(d, GANN_EIGHTHS).forEach((r, idx) => {
    const ds = levelStyle(d, r, idx);
    if (!ds) return;
    const p = A.price + r * (p1 - A.price), i = r * i1, edge = r === 0 || r === 1;
    paths.push({ pts: seg(f, 0, p, i1, p, 1), d: edge ? ds : dashed(ds), text: d.style.priceLabels === false || d.style.showLabels === false ? undefined : env.fmt(p), at: f.at(Math.max(0, i1), p) });
    paths.push({ pts: seg(f, i, A.price, i, p1, 1), d: edge ? ds : dashed(ds) });
  });
  return { paths, n, side, stored: g.stored };
}
export const gannSquareFixed: ToolSpec = {
  anchors: 2,
  render(env, [a], d) {
    const s = squareFixedPaths(env, d);
    if (!s) return zero(env, d, a);
    draw(env, s.paths);
    if (d.style.showLabels !== false) label(env, d, `${s.n} bars × ${env.fmt(s.side)} · 1×1 = ${env.fmt(s.side / s.n)}/bar${s.stored ? "" : " (from anchors)"}`, a.x + 4, a.y + 12);
  },
  hit: (env, _p, p, d) => !!squareFixedPaths(env, d)?.paths.some((q) => nearPoly(p, q.pts)),
};

// ---------------------------------------------------------------- 4. Gann fan
/** Rays from anchor 1 at a·pricePerBar per bar (a in `levels`, default 1×8 … 8×1), towards anchor 2's side in time and price. */
function fanPaths(env: ToolEnv, d: DrawingData): Path[] | null {
  const f = frame(env, d), [A, B] = d.points, g = gannRatio(d, f.nb);
  if (!g || Math.abs(f.nb) < 1e-9) return null;
  const sx = Math.sign(f.nb), sy = Math.sign(B.price - A.price) || 1;
  const iEdge = sx > 0 ? f.iOf(env.width) : f.iOf(0), iFar = d.style.extendRight === false ? f.nb : iEdge;
  if ((iFar - 0) * sx <= 0) return [];
  return lv(d, GANN_ANGLES).flatMap((a, idx) => {
    const ds = levelStyle(d, a, idx);
    if (!ds || !(a > 0)) return [];
    const p1 = A.price + sy * a * g.ppb * Math.abs(iFar);
    const mid = Math.abs(iFar) * Math.min(1, 0.6 / Math.sqrt(a));
    return [{ pts: seg(f, 0, A.price, iFar, p1, 24), d: a === 1 ? ds : { ...ds, style: { ...ds.style, lineWidth: Math.max(0.75, (ds.style.lineWidth ?? 1.5) - 0.5) } }, text: d.style.showLabels === false ? undefined : gannAngleLabel(a), at: f.at(sx * mid, A.price + sy * a * g.ppb * mid) }];
  });
}
export const gannFan: ToolSpec = {
  anchors: 2,
  render(env, [a], d) {
    const ps = fanPaths(env, d);
    if (!ps) return zero(env, d, a);
    draw(env, ps);
    const g = gannRatio(d, frame(env, d).nb);
    if (g && d.style.priceLabels) label(env, d, `1×1 = ${env.fmt(g.ppb)}/bar${g.stored ? "" : " (from anchors)"}`, a.x + 4, a.y + 12);
  },
  hit: (env, _p, p, d) => !!fanPaths(env, d)?.some((q) => nearPoly(p, q.pts)),
};

// ---------------------------------------------------------------- 5. Gann grid
/** Lattice of rising and falling 1×1 lines (slope ±pricePerBar) through anchor 1's price every n bars (n = `period` or |bars to anchor 2|). */
function gridPaths(env: ToolEnv, d: DrawingData): Path[] | null {
  const f = frame(env, d), A = d.points[0], g = gannRatio(d, f.nb);
  const n = d.style.period ?? Math.round(Math.abs(f.nb));
  if (!g || !(n >= 1)) return null;
  const i0 = f.iOf(0), i1 = f.iOf(env.width), out: Path[] = [];
  // Lines through (j·n, A) for every j whose line can cross the view; capped for safety.
  const span = i1 - i0, jLo = Math.floor((i0 - span) / n), jHi = Math.ceil((i1 + span) / n);
  for (let j = Math.max(jLo, -200); j <= Math.min(jHi, jLo + 120); j++) for (const s of [1, -1]) {
    const c = j * n;
    out.push({ pts: seg(f, i0, A.price + s * g.ppb * (i0 - c), i1, A.price + s * g.ppb * (i1 - c), 8), d: j === 0 ? d : dashed(d) });
  }
  return out;
}
export const gannGrid: ToolSpec = {
  anchors: 2,
  render(env, [a], d) {
    const ps = gridPaths(env, d);
    if (!ps) return zero(env, d, a);
    draw(env, ps);
  },
  hit: (env, _p, p, d) => !!gridPaths(env, d)?.some((q) => nearPoly(p, q.pts)),
};

// ---------------------------------------------------------------- 6. Gann time projection
/**
 * Vertical lines at B + k·n bars (n = |bars A→B|, k in `levels`), and — when a ratio is stored — the bar at which
 * time "squares" the price range: A + |ΔP| / pricePerBar bars.
 */
export function timeProjectionBars(d: DrawingData, nb: number): { k: number; bar: number; label: string }[] {
  const n = Math.abs(nb), sx = Math.sign(nb) || 1, out = lv(d, GANN_TIME_LEVELS).map((k) => ({ k, bar: nb + sx * k * n, label: `${k}× · ${fmtBars(k * n)}` }));
  if (d.style.pricePerBar) out.push({ k: NaN, bar: sx * (Math.abs(d.points[1].price - d.points[0].price) / d.style.pricePerBar), label: "price range squared in time" });
  return out;
}
function timePaths(env: ToolEnv, d: DrawingData): Path[] | null {
  const f = frame(env, d), [A, B] = d.points;
  if (Math.abs(f.nb) < 1e-9) return null;
  const out: Path[] = [{ pts: seg(f, 0, A.price, f.nb, B.price, 1), d: dashed(d) }];
  timeProjectionBars(d, f.nb).forEach((t, idx) => {
    const ds = Number.isNaN(t.k) ? { ...d, style: { ...d.style, lineStyle: "dotted" as const } } : levelStyle(d, t.k, idx);
    if (!ds) return;
    const x = f.xOf(t.bar);
    out.push({ pts: [{ x, y: env.top }, { x, y: env.top + env.height }], d: ds, text: d.style.showLabels === false ? undefined : t.label, at: { x, y: env.top + 12 + (idx % 3) * 12 } }); // staggered so adjacent labels do not collide
  });
  return out;
}
export const gannTimeProjection: ToolSpec = {
  anchors: 2,
  render(env, [a], d) {
    const ps = timePaths(env, d);
    if (!ps) return zero(env, d, a);
    draw(env, ps);
  },
  hit: (env, _p, p, d) => !!timePaths(env, d)?.some((q) => nearPoly(p, q.pts)),
};

// ---------------------------------------------------------------- 7. Gann price projection
/**
 * Horizontal levels A + k·(B − A) (k in `levels`, default eighths plus 1.25/1.5/2 projections) from anchor 2 forward,
 * and — when a ratio is stored — the price that "squares" the elapsed time: A ± |bars A→B|·pricePerBar.
 */
export function priceProjectionLevels(d: DrawingData, nb: number): { k: number; price: number; label: string }[] {
  const [A, B] = d.points, R = B.price - A.price;
  const out = lv(d, GANN_PRICE_LEVELS).map((k) => ({ k, price: A.price + k * R, label: `${+(k * 100).toFixed(1)}%` }));
  if (d.style.pricePerBar) out.push({ k: NaN, price: A.price + (Math.sign(R) || 1) * Math.abs(nb) * d.style.pricePerBar, label: "time squared in price" });
  return out;
}
function pricePaths(env: ToolEnv, d: DrawingData): Path[] | null {
  const f = frame(env, d), [A, B] = d.points;
  if (A.price === B.price) return null;
  const iEnd = d.style.extendRight === false ? f.nb + Math.abs(f.nb) : f.iOf(env.width);
  const out: Path[] = [{ pts: seg(f, 0, A.price, f.nb, B.price, 1), d: dashed(d) }];
  priceProjectionLevels(d, f.nb).forEach((l, idx) => {
    const ds = Number.isNaN(l.k) ? { ...d, style: { ...d.style, lineStyle: "dotted" as const } } : levelStyle(d, l.k, idx);
    if (!ds) return;
    out.push({ pts: seg(f, f.nb, l.price, iEnd, l.price, 1), d: ds, text: d.style.showLabels === false ? undefined : `${l.label}${d.style.priceLabels === false ? "" : `  ${env.fmt(l.price)}`}`, at: f.at(f.nb, l.price) });
  });
  return out;
}
export const gannPriceProjection: ToolSpec = {
  anchors: 2,
  render(env, [a], d) {
    const ps = pricePaths(env, d);
    if (!ps) return zero(env, d, a);
    draw(env, ps);
  },
  hit: (env, _p, p, d) => !!pricePaths(env, d)?.some((q) => nearPoly(p, q.pts)),
};

// ---------------------------------------------------------------- 10. Square of Nine overlay
/** Horizontal rays from the anchor at Square-of-Nine rotations (`levels` in degrees) above and below the anchor price. */
function sq9Paths(env: ToolEnv, d: DrawingData): Path[] | null {
  const f = frame(env, d), A = d.points[0];
  if (!(A.price > 0)) return null;
  const iEnd = f.iOf(env.width), out: Path[] = [];
  lv(d, SQ9_DEGREES).forEach((deg, idx) => {
    const ds = levelStyle(d, deg, idx);
    if (!ds) return;
    for (const s of [1, -1]) {
      const p = squareOfNine(A.price, s * deg);
      if (p === null) continue;
      out.push({ pts: seg(f, 0, p, Math.max(iEnd, 1), p, 1), d: deg % 360 === 0 ? ds : dashed(ds), text: d.style.showLabels === false ? undefined : `${s > 0 ? "+" : "−"}${deg}°${d.style.priceLabels === false ? "" : `  ${env.fmt(p)}`}`, at: f.at(0, p) });
    }
  });
  return out;
}
export const gannSquareOfNine: ToolSpec = {
  anchors: 1,
  render(env, [a], d) {
    const ps = sq9Paths(env, d);
    if (!ps) return zero(env, d, a, "Square of Nine needs a positive price");
    stroke(env, d, () => { env.ctx.moveTo(a.x - 6, a.y); env.ctx.lineTo(a.x + 6, a.y); });
    draw(env, ps);
  },
  hit: (env, [a], p, d) => Math.hypot(p.x - a.x, p.y - a.y) <= TOL || !!sq9Paths(env, d)?.some((q) => nearPoly(p, q.pts)),
};

export const GANN_TOOLS: Readonly<Record<string, ToolSpec>> = {
  "gann-box": gannBox,
  "gann-square-fixed": gannSquareFixed,
  "gann-square": gannSquare,
  "gann-fan": gannFan,
  "gann-grid": gannGrid,
  "gann-time-projection": gannTimeProjection,
  "gann-price-projection": gannPriceProjection,
  "gann-square-of-nine": gannSquareOfNine,
};

/** Default levels per Gann tool for the properties panel (and its Reset). */
export const GANN_DEFAULT_LEVELS: Readonly<Record<string, readonly number[]>> = {
  "gann-box": GANN_BOX_LEVELS,
  "gann-square-fixed": GANN_EIGHTHS,
  "gann-square": GANN_ANGLES,
  "gann-fan": GANN_ANGLES,
  "gann-time-projection": GANN_TIME_LEVELS,
  "gann-price-projection": GANN_PRICE_LEVELS,
  "gann-square-of-nine": SQ9_DEGREES,
};
