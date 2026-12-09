/** Pure geometry for drawing tools (screen space; unit-tested, no DOM). */
export type P = { x: number; y: number };

export function distToSegment(p: P, a: P, b: P): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Clips the infinite line through a→b (or the ray from a, or the segment) to x ∈ [x0, x1]. */
export function extendLine(a: P, b: P, x0: number, x1: number, mode: "segment" | "ray" | "line"): [P, P] {
  if (mode === "segment") return [a, b];
  if (a.x === b.x) {
    // Vertical: extend to a generous vertical span.
    const big = 1e5;
    return mode === "line" ? [{ x: a.x, y: -big }, { x: a.x, y: big }] : [a, { x: a.x, y: b.y > a.y ? big : -big }];
  }
  const k = (b.y - a.y) / (b.x - a.x);
  const at = (x: number): P => ({ x, y: a.y + k * (x - a.x) });
  if (mode === "line") return [at(x0), at(x1)];
  return [a, at(b.x > a.x ? x1 : x0)];
}

export function pointInPolygon(p: P, poly: P[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || 1e-12) + a.x) inside = !inside;
  }
  return inside;
}

/** Distance from p to the ellipse outline inscribed in the box a–b (approximate, screen space). */
export function distToEllipse(p: P, a: P, b: P): number {
  const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
  const rx = Math.abs(b.x - a.x) / 2 || 1, ry = Math.abs(b.y - a.y) / 2 || 1;
  const nx = (p.x - cx) / rx, ny = (p.y - cy) / ry;
  const r = Math.hypot(nx, ny);
  return Math.abs(r - 1) * Math.min(rx, ry);
}

export const FIB_RETRACEMENT = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const FIB_EXTENSION = [0, 0.618, 1, 1.618, 2.618];
export const FIB_TIME = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89];
export const FIB_FAN = [0.236, 0.382, 0.5, 0.618, 0.786];

/** Retracement level prices between a (0%) … b (100%) measured from b back to a, i.e. price = b − (b − a)·level. */
export function fibRetracement(a: number, b: number, levels = FIB_RETRACEMENT): { level: number; price: number }[] {
  return levels.map((level) => ({ level, price: b - (b - a) * level }));
}

/** Extension of move A→B projected from C: price = C + (B − A)·level. */
export function fibExtension(a: number, b: number, c: number, levels = FIB_EXTENSION): { level: number; price: number }[] {
  return levels.map((level) => ({ level, price: c + (b - a) * level }));
}

/** Common ratio sets (presets); custom positive and negative ratios are also allowed. */
export const FIB_RETRACEMENT_COMMON = [0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.705, 0.786, 0.886, 1];
export const FIB_EXTENSION_COMMON = [1.272, 1.414, 1.618, 2, 2.272, 2.618, 3.618, 4.236];
export type FibOptions = { log?: boolean; reverse?: boolean };

/**
 * Retracement levels with options. Linear: price = b − (b − a)·r. Logarithmic (positive prices only):
 * price = exp(ln b − (ln b − ln a)·r), i.e. equal ratios are equal percentage moves. Reverse measures from a instead
 * of b (0% at a). Returns null for log with a non-positive price. Zero-length anchors give every level the same price.
 */
export function fibRetracementLevels(a: number, b: number, levels: readonly number[], o: FibOptions = {}): { level: number; price: number }[] | null {
  const [from, to] = o.reverse ? [b, a] : [a, b];
  if (o.log) {
    if (!(from > 0 && to > 0)) return null;
    const la = Math.log(from), lb = Math.log(to);
    return levels.map((level) => ({ level, price: Math.exp(lb - (lb - la) * level) }));
  }
  return levels.map((level) => ({ level, price: to - (to - from) * level }));
}

/** Extension of A→B from C. Linear: C + (B − A)·r. Logarithmic: C·(B/A)^r (positive prices only, else null). */
export function fibExtensionLevels(a: number, b: number, c: number, levels: readonly number[], o: FibOptions = {}): { level: number; price: number }[] | null {
  if (o.log) {
    if (!(a > 0 && b > 0 && c > 0)) return null;
    return levels.map((level) => ({ level, price: c * Math.pow(b / a, level) }));
  }
  return levels.map((level) => ({ level, price: c + (b - a) * level }));
}

/** Least-squares line through (x_i, y_i) and the standard deviation of residuals. */
export function linearRegression(xs: number[], ys: number[]): { slope: number; intercept: number; sd: number } | null {
  const n = xs.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
    sxx += xs[i] * xs[i];
    sxy += xs[i] * ys[i];
  }
  const den = n * sxx - sx * sx;
  if (den === 0) return null;
  const slope = (n * sxy - sx * sy) / den;
  const intercept = (sy - slope * sx) / n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (ys[i] - (intercept + slope * xs[i])) ** 2;
  return { slope, intercept, sd: Math.sqrt(ss / n) };
}

/** Risk/reward of a position illustration (prices only; never an order). */
export function riskReward(side: "long" | "short", entry: number, stop: number, target: number) {
  const risk = side === "long" ? entry - stop : stop - entry;
  const reward = side === "long" ? target - entry : entry - target;
  return {
    risk,
    reward,
    ratio: risk > 0 ? reward / risk : NaN,
    riskPct: entry !== 0 ? (risk / entry) * 100 : NaN,
    rewardPct: entry !== 0 ? (reward / entry) * 100 : NaN,
    valid: risk > 0 && reward > 0,
  };
}

/** Andrews pitchfork: median line from p1 through the midpoint of p2–p3. */
export function pitchfork(p1: P, p2: P, p3: P): { median: [P, P]; mid: P } {
  const mid = { x: (p2.x + p3.x) / 2, y: (p2.y + p3.y) / 2 };
  return { median: [p1, mid], mid };
}

/** Pitchfork variants (B.07). See docs/project/XCHART_PITCHFORK_GANN_METHODOLOGY.md §2. */
export const PITCHFORK_VARIANTS = ["andrews", "schiff", "modified-schiff", "inside"] as const;
export type PitchforkVariant = (typeof PITCHFORK_VARIANTS)[number];
/** A point in bar–price coordinates (bar index, price). */
export type BarPrice = { i: number; p: number };
export type PitchforkModel = {
  variant: PitchforkVariant;
  origin: BarPrice;
  /** Median-line slope in price per bar. */
  slope: number;
  /** Price offset of the upper/lower tine (level ±1) from the median at any bar. */
  width: number;
  /** Midpoint of the handle B–C. */
  mid: BarPrice;
  /** Price of level r (0 = median, ±1 = tines, other values = internal/warning lines) at bar i. */
  priceAt(r: number, i: number): number;
  /** First bar of level r: the origin for the median, otherwise the handle B–C (interpolated / extrapolated by r). */
  startBar(r: number): number;
};
/**
 * Pitchfork geometry in bar–price coordinates (scale independent: the same bars and prices on any zoom or price scale).
 * Andrews: median from A through the midpoint M of B–C. Schiff: origin halfway from A to B in price (A's bar).
 * Modified Schiff: origin at the midpoint of A–B in bar and price. In all three the tines are parallels through B and C.
 * Inside: the Andrews fork (same slope and width) translated so its median starts at the midpoint of A–B.
 * Returns null when the median would be vertical (origin and M on the same bar).
 */
export function pitchforkModel(variant: PitchforkVariant, A: BarPrice, B: BarPrice, C: BarPrice): PitchforkModel | null {
  const mid = { i: (B.i + C.i) / 2, p: (B.p + C.p) / 2 };
  if (!(Math.abs(mid.i - A.i) > 1e-9)) return null;
  const andrewsSlope = (mid.p - A.p) / (mid.i - A.i);
  const andrewsWidth = C.p - (A.p + andrewsSlope * (C.i - A.i));
  let origin: BarPrice = A, slope = andrewsSlope, width = andrewsWidth;
  if (variant === "schiff" || variant === "modified-schiff") {
    origin = variant === "schiff" ? { i: A.i, p: (A.p + B.p) / 2 } : { i: (A.i + B.i) / 2, p: (A.p + B.p) / 2 };
    if (!(Math.abs(mid.i - origin.i) > 1e-9)) return null;
    slope = (mid.p - origin.p) / (mid.i - origin.i);
    width = C.p - (origin.p + slope * (C.i - origin.i));
  } else if (variant === "inside") origin = { i: (A.i + B.i) / 2, p: (A.p + B.p) / 2 };
  return {
    variant, origin, slope, width, mid,
    priceAt: (r, i) => origin.p + slope * (i - origin.i) + r * width,
    startBar: (r) => (r === 0 ? origin.i : mid.i + r * (C.i - mid.i)),
  };
}

/** Snaps a price to the nearest of a bar's OHLC values when within `maxPx` on screen. */
export function snapToOhlc(price: number, y: number, ohlc: number[], yOf: (p: number) => number, maxPx = 12): number {
  let best = price, bestD = maxPx;
  for (const v of ohlc) {
    if (!Number.isFinite(v)) continue;
    const d = Math.abs(yOf(v) - y);
    if (d <= bestD) {
      best = v;
      bestD = d;
    }
  }
  return best;
}

/**
 * Ramer–Douglas–Peucker simplification of a screen polyline (freehand brushes): keeps the end points and every
 * vertex farther than `eps` px from the simplified segment. Returns the kept indices, in order.
 */
export function simplifyPath(pts: readonly P[], eps: number): number[] {
  const n = pts.length;
  if (n <= 2) return pts.map((_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1, dmax = eps;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment(pts[i], pts[a], pts[b]);
      if (d > dmax) { dmax = d; far = i; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  const out: number[] = [];
  keep.forEach((k, i) => { if (k) out.push(i); });
  return out;
}
