/**
 * XChart PRO manual pattern drawing tools (B.08), on the single SDK drawing engine: XABCD, Cypher, ABCD, three
 * drives, head and shoulders, triangle pattern.
 *
 * Each tool draws the user's anchors and measures them: leg ratios (price and time), direction alternation, and a
 * comparison with conventional ratio definitions (harmonic patterns, AB=CD, three drives). A "match" means the
 * measured ratios fall inside the published ranges within the drawing's tolerance. It is a geometric classification of
 * the user's anchors, not a detection, a signal or a probability. The head-and-shoulders measured move is the
 * conventional "height projected from the neckline", labelled as a convention, never as a target that will be reached.
 *
 * The neckline and triangle boundaries are defined in bar–price coordinates and sampled through the pane's scale,
 * so their meaning is fixed under zoom and log scale and the alerts (alerts.ts) evaluate exactly what is drawn.
 * Methodology: docs/project/XCHART_PATTERN_DRAWING_METHODOLOGY.md.
 */
import { distToSegment, type P } from "../../xchart-sdk/drawings/geometry.ts";
import { toolKit, type ToolEnv, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { DrawingData } from "../../xchart-sdk/drawings/types.ts";

const { stroke, fill, label, TOL } = toolKit;

// ---------------------------------------------------------------- pure maths
export type BP = { i: number; p: number };
export type Range = readonly [number, number];
/** Ratio |b−a| / |d−c| (null when the denominator leg has zero length). */
export const legRatio = (a: number, b: number, c: number, d: number): number | null => (d === c ? null : Math.abs(b - a) / Math.abs(d - c));
/** True when consecutive legs alternate in direction (each turning point is a swing high or low). */
export function alternates(pts: readonly BP[]): boolean {
  for (let k = 2; k < pts.length; k++) {
    const d1 = pts[k - 1].p - pts[k - 2].p, d2 = pts[k].p - pts[k - 1].p;
    if (!(d1 * d2 < 0)) return false;
  }
  return pts.length >= 2 && pts.every((q, k) => k === 0 || q.p !== pts[k - 1].p);
}
/** Range test with relative tolerance; a 1e-9 floor keeps point ratios (lo = hi) robust to floating-point rounding. */
const inRange = (x: number | null, [lo, hi]: Range, tol: number) => x !== null && x >= lo * (1 - tol - 1e-9) && x <= hi * (1 + tol + 1e-9);

/**
 * Conventional harmonic definitions (ratio ranges as published in the harmonic-pattern literature; a single value is a
 * point ratio). AB/XA = B's retracement of XA, BC/AB = C's retracement of AB, CD/BC = CD's extension of BC, AD/XA = D
 * relative to XA (retracement < 1, extension > 1).
 */
export const HARMONIC_DEFINITIONS: Record<string, { ab: Range; bc: Range; cd: Range; ad: Range }> = {
  Gartley: { ab: [0.618, 0.618], bc: [0.382, 0.886], cd: [1.13, 1.618], ad: [0.786, 0.786] },
  Bat: { ab: [0.382, 0.5], bc: [0.382, 0.886], cd: [1.618, 2.618], ad: [0.886, 0.886] },
  Butterfly: { ab: [0.786, 0.786], bc: [0.382, 0.886], cd: [1.618, 2.24], ad: [1.27, 1.618] },
  Crab: { ab: [0.382, 0.618], bc: [0.382, 0.886], cd: [2.24, 3.618], ad: [1.618, 1.618] },
  "Deep Crab": { ab: [0.886, 0.886], bc: [0.382, 0.886], cd: [2.0, 3.618], ad: [1.618, 1.618] },
};
export const DEFAULT_TOLERANCE = 0.05;

export type XabcdRatios = { ab: number | null; bc: number | null; cd: number | null; ad: number | null; alternating: boolean; bullish: boolean };
/** Ratios of an XABCD drawing. Bullish when D completes below A after X→A rose (D is a low). */
export function xabcdRatios([X, A, B, C, D]: readonly BP[]): XabcdRatios {
  return {
    ab: legRatio(A.p, B.p, X.p, A.p), bc: legRatio(B.p, C.p, A.p, B.p), cd: legRatio(C.p, D.p, B.p, C.p), ad: legRatio(A.p, D.p, X.p, A.p),
    alternating: alternates([X, A, B, C, D]), bullish: A.p > X.p,
  };
}
/** Harmonic definitions whose every ratio range contains the measured ratio (relative tolerance `tol`). */
export function harmonicMatches(r: XabcdRatios, tol = DEFAULT_TOLERANCE): string[] {
  if (!r.alternating) return [];
  return Object.entries(HARMONIC_DEFINITIONS).filter(([, h]) => inRange(r.ab, h.ab, tol) && inRange(r.bc, h.bc, tol) && inRange(r.cd, h.cd, tol) && inRange(r.ad, h.ad, tol)).map(([n]) => n);
}

/** Cypher: B retraces 0.382–0.618 of XA; C extends 1.272–1.414 of XA (beyond A); D retraces 0.786 of XC. */
export const CYPHER_DEFINITION = { ab: [0.382, 0.618] as Range, xc: [1.272, 1.414] as Range, dxc: [0.786, 0.786] as Range };
export function cypherRatios([X, A, B, C, D]: readonly BP[]) {
  const ab = legRatio(A.p, B.p, X.p, A.p), xc = legRatio(X.p, C.p, X.p, A.p), dxc = legRatio(C.p, D.p, X.p, C.p);
  // C must lie beyond A on the X→A side: X→A and X→C point the same way and |XC| > |XA|.
  const beyond = (C.p - X.p) * (A.p - X.p) > 0 && Math.abs(C.p - X.p) > Math.abs(A.p - X.p);
  return { ab, xc, dxc, alternating: alternates([X, A, B, C]) && (D.p - C.p) * (C.p - B.p) < 0, beyond, bullish: A.p > X.p };
}
export function cypherMatch(r: ReturnType<typeof cypherRatios>, tol = DEFAULT_TOLERANCE): boolean {
  return r.alternating && r.beyond && inRange(r.ab, CYPHER_DEFINITION.ab, tol) && inRange(r.xc, CYPHER_DEFINITION.xc, tol) && inRange(r.dxc, CYPHER_DEFINITION.dxc, tol);
}

/** ABCD: price and time of CD relative to AB, and C's retracement of AB. "AB=CD" when CD/AB ≈ 1 (also 1.272 / 1.618 alternates). */
export const ABCD_DEFINITION = { bc: [0.382, 0.886] as Range, cd: [1.13, 2.618] as Range, equality: [1, 1.272, 1.618] };
export function abcdRatios([A, B, C, D]: readonly BP[]) {
  const tAB = B.i - A.i, tCD = D.i - C.i;
  return { bc: legRatio(B.p, C.p, A.p, B.p), cd: legRatio(C.p, D.p, B.p, C.p), cdAb: legRatio(C.p, D.p, A.p, B.p), timeCdAb: tAB !== 0 ? tCD / tAB : null, alternating: alternates([A, B, C, D]), bullish: D.p < C.p };
}
export function abcdMatch(r: ReturnType<typeof abcdRatios>, tol = DEFAULT_TOLERANCE): { match: boolean; equality: number | null } {
  const eq = ABCD_DEFINITION.equality.find((e) => r.cdAb !== null && Math.abs(r.cdAb - e) <= e * tol) ?? null;
  return { match: r.alternating && inRange(r.bc, ABCD_DEFINITION.bc, tol) && inRange(r.cd, ABCD_DEFINITION.cd, tol), equality: eq };
}

/** Three drives (X, drive 1, A, drive 2, B, drive 3): corrections A and B retrace 0.618 of the prior drive; drives 2 and 3 extend 1.272 of the prior correction. */
export const THREE_DRIVES_DEFINITION = { correction: [0.618, 0.786] as Range, drive: [1.272, 1.618] as Range };
export function threeDrivesRatios([X, D1, A, D2, B, D3]: readonly BP[]) {
  const t1 = D1.i - X.i, t2 = D2.i - A.i, t3 = D3.i - B.i;
  return {
    corrA: legRatio(D1.p, A.p, X.p, D1.p), drive2: legRatio(A.p, D2.p, D1.p, A.p), corrB: legRatio(D2.p, B.p, A.p, D2.p), drive3: legRatio(B.p, D3.p, D2.p, B.p),
    // Each drive must make a new extreme in the pattern's direction.
    progressive: (D2.p - D1.p) * (D1.p - X.p) > 0 && (D3.p - D2.p) * (D1.p - X.p) > 0,
    timeSymmetry: t1 > 0 && t2 > 0 && t3 > 0 ? Math.max(t1, t2, t3) / Math.min(t1, t2, t3) : null,
    alternating: alternates([X, D1, A, D2, B, D3]),
  };
}
export function threeDrivesMatch(r: ReturnType<typeof threeDrivesRatios>, tol = DEFAULT_TOLERANCE): boolean {
  const T = THREE_DRIVES_DEFINITION;
  return r.alternating && r.progressive && inRange(r.corrA, T.correction, tol) && inRange(r.corrB, T.correction, tol) && inRange(r.drive2, T.drive, tol) && inRange(r.drive3, T.drive, tol);
}

/** Straight bar–price line through two points, evaluated at bar i. */
export const lineAt = (a: BP, b: BP, i: number) => (b.i === a.i ? NaN : a.p + ((b.p - a.p) * (i - a.i)) / (b.i - a.i));

/**
 * Head and shoulders (0 start, 1 left shoulder, 2 left neckline point, 3 head, 4 right neckline point, 5 right
 * shoulder, 6 end). A top has the head above both shoulders and the neckline points below them; an inverse pattern
 * mirrors it. Height = head's distance from the neckline at the head's bar; the conventional measured move projects
 * that height from the neckline at the end anchor.
 */
export function headShoulders(pts: readonly BP[]) {
  const [, LS, N1, H, N2, RS, E] = pts;
  const top = H.p > LS.p && H.p > RS.p && LS.p > Math.max(N1.p, N2.p) && RS.p > Math.max(N1.p, N2.p);
  const inverse = H.p < LS.p && H.p < RS.p && LS.p < Math.min(N1.p, N2.p) && RS.p < Math.min(N1.p, N2.p);
  const neckAtHead = lineAt(N1, N2, H.i);
  const height = Math.abs(H.p - neckAtHead);
  const neckAtEnd = lineAt(N1, N2, E.i);
  const sign = top ? -1 : inverse ? 1 : 0;
  return {
    kind: top ? ("top" as const) : inverse ? ("inverse" as const) : ("invalid" as const),
    height, neckAtEnd,
    measuredMove: sign ? neckAtEnd + sign * height : null,
    // 0 = shoulders at equal distance from the neckline; reported, not judged.
    shoulderAsymmetry: height > 0 ? Math.abs(Math.abs(LS.p - lineAt(N1, N2, LS.i)) - Math.abs(RS.p - lineAt(N1, N2, RS.i))) / height : null,
    timeSymmetry: H.i - LS.i > 0 && RS.i - H.i > 0 ? (RS.i - H.i) / (H.i - LS.i) : null,
    neckSlope: N2.i !== N1.i ? (N2.p - N1.p) / (N2.i - N1.i) : null,
  };
}

export type TriangleKind = "ascending" | "descending" | "symmetrical" | "rising wedge" | "falling wedge" | "expanding" | "parallel";
/**
 * Triangle pattern from four alternating anchors: the upper boundary joins the two higher-sequence anchors, the lower
 * boundary the other two. A side is "flat" when its slope moves less than `flatTol` of the pattern's initial height over
 * its span. Apex: where the boundaries meet (converging only).
 */
export function trianglePattern(pts: readonly BP[], flatTol = 0.1) {
  const [A, B, C, D] = pts;
  const aHigh = (A.p + C.p) / 2 >= (B.p + D.p) / 2;
  const [u1, u2] = aHigh ? [A, C] : [B, D], [l1, l2] = aHigh ? [B, D] : [A, C];
  const su = u2.i !== u1.i ? (u2.p - u1.p) / (u2.i - u1.i) : NaN, sl = l2.i !== l1.i ? (l2.p - l1.p) / (l2.i - l1.i) : NaN;
  const i0 = Math.min(A.i, B.i), span = Math.max(C.i, D.i) - i0;
  const h0 = lineAt(u1, u2, i0) - lineAt(l1, l2, i0);
  const flat = (s: number) => Math.abs(s * span) <= flatTol * Math.abs(h0);
  let kind: TriangleKind;
  const h1 = lineAt(u1, u2, i0 + span) - lineAt(l1, l2, i0 + span);
  if (!(Number.isFinite(su) && Number.isFinite(sl))) kind = "parallel";
  else if (Math.abs(su - sl) * span <= 1e-9 * Math.max(1, Math.abs(h0))) kind = "parallel";
  else if (Math.abs(h1) > Math.abs(h0)) kind = "expanding";
  else if (flat(su) && !flat(sl)) kind = "ascending";
  else if (flat(sl) && !flat(su)) kind = "descending";
  else if (su > 0 && sl > 0) kind = "rising wedge";
  else if (su < 0 && sl < 0) kind = "falling wedge";
  else kind = "symmetrical";
  const apex = Number.isFinite(su) && Number.isFinite(sl) && su !== sl && kind !== "expanding" ? (l1.p - u1.p + su * u1.i - sl * l1.i) / (su - sl) : null;
  return { upper: [u1, u2] as const, lower: [l1, l2] as const, kind, apex, height: h0, alternating: alternates([A, B, C, D]) };
}

// ---------------------------------------------------------------- rendering helpers
/** Anchors as bar–price, relative to the first anchor (bar 0). */
export function bp(env: ToolEnv, d: DrawingData): BP[] {
  return d.points.map((q) => ({ i: env.bars(d.points[0], q), p: q.price }));
}
export function frame(env: ToolEnv, d: DrawingData) {
  const x0 = env.px(d.points[0]).x, dx = env.xAt(1) - env.xAt(0) || 1;
  return { at: (i: number, p: number): P => ({ x: x0 + i * dx, y: env.yOf(p) }), iOf: (x: number) => (x - x0) / dx };
}
export function poly(env: ToolEnv, d: DrawingData, pts: P[]) {
  if (pts.length > 1) stroke(env, d, () => pts.forEach((q, j) => (j ? env.ctx.lineTo(q.x, q.y) : env.ctx.moveTo(q.x, q.y))));
}
/** Samples a bar–price straight line between bars i0 and i1. */
export function sampled(env: ToolEnv, d: DrawingData, a: BP, b: BP, i0: number, i1: number, n = 16): P[] {
  const f = frame(env, d), out: P[] = [];
  for (let s = 0; s <= n; s++) {
    const i = i0 + ((i1 - i0) * s) / n;
    out.push(f.at(i, lineAt(a, b, i)));
  }
  return out;
}
export const nearPoly = (p: P, pts: P[]) => pts.some((q, j) => j > 0 && distToSegment(p, pts[j - 1], q) <= TOL);
const r3 = (x: number | null) => (x === null || !Number.isFinite(x) ? "—" : x.toFixed(3));
const tolOf = (d: DrawingData) => d.style.tolerance ?? DEFAULT_TOLERANCE;
/** Letter at a turning point, above a swing high and below a swing low. */
export function pointLabels(env: ToolEnv, d: DrawingData, pts: P[], names: readonly string[]) {
  const ps = d.points.map((q) => q.price);
  pts.forEach((q, k) => {
    const prev = ps[k - 1] ?? ps[k + 1], next = ps[k + 1] ?? ps[k - 1];
    const high = ps[k] >= Math.max(prev, next);
    label(env, d, names[k], q.x, q.y + (high ? -10 : 10), "center");
  });
}
/** Ratio label at the midpoint of the segment between two screen points. */
export const midLabel = (env: ToolEnv, d: DrawingData, a: P, b: P, text: string) => label(env, d, text, (a.x + b.x) / 2 + 4, (a.y + b.y) / 2, "left");
export const statusBox = (env: ToolEnv, d: DrawingData, at: P, text: string) => label(env, { ...d, style: { ...d.style, fontSize: d.style.fontSize ?? 11 } }, text, at.x, at.y, "center", true);
const legs = (pts: P[]) => pts.slice(1).map((q, k) => [pts[k], q] as const);

/** Generic leg-pattern tool: polyline through every anchor, optional filled triangles, labels and a status line. */
function legPattern(anchors: number, names: readonly string[], opts: { triangles?: number[][]; annotate(env: ToolEnv, d: DrawingData, pts: P[], a: BP[]): string; ratioLabels?(a: BP[]): (string | null)[] }): ToolSpec {
  return {
    anchors,
    render(env, pts, d) {
      const a = bp(env, d);
      for (const tri of opts.triangles ?? []) fill(env, d, () => tri.forEach((k, j) => (j ? env.ctx.lineTo(pts[k].x, pts[k].y) : env.ctx.moveTo(pts[k].x, pts[k].y))), d.style.fillOpacity ?? 0.1);
      poly(env, d, pts);
      if (d.style.showLabels !== false) {
        pointLabels(env, d, pts, names);
        const rl = opts.ratioLabels?.(a) ?? [];
        legs(pts).forEach(([p, q], k) => rl[k] && midLabel(env, d, p, q, rl[k]!));
      }
      const status = opts.annotate(env, d, pts, a);
      const top = Math.min(...pts.map((q) => q.y)), cx = pts.reduce((s, q) => s + q.x, 0) / pts.length;
      if (status) statusBox(env, d, { x: cx, y: top - 26 }, status);
    },
    hit: (env, pts, p) => nearPoly(p, pts),
  };
}

// ---------------------------------------------------------------- tools
const r2 = (x: number | null) => (x === null || !Number.isFinite(x) ? "—" : x.toFixed(2));

export const xabcdTool = legPattern(5, ["X", "A", "B", "C", "D"], {
  triangles: [[0, 1, 2], [2, 3, 4]],
  ratioLabels: (a) => {
    const r = xabcdRatios(a);
    return [null, `AB/XA ${r3(r.ab)}`, `BC/AB ${r3(r.bc)}`, `CD/BC ${r3(r.cd)}`];
  },
  annotate: (env, d, _pts, a) => {
    const r = xabcdRatios(a), m = harmonicMatches(r, tolOf(d));
    const dir = r.bullish ? "Bullish" : "Bearish";
    if (!r.alternating) return "XABCD · legs do not alternate";
    return `${dir} XABCD · AD/XA ${r3(r.ad)} · ${m.length ? `ratios within ${m.join(" / ")} definition` : "no harmonic definition matched"}`;
  },
});

export const cypherTool = legPattern(5, ["X", "A", "B", "C", "D"], {
  triangles: [[0, 1, 2], [2, 3, 4]],
  ratioLabels: (a) => {
    const r = cypherRatios(a);
    return [null, `AB/XA ${r3(r.ab)}`, `XC/XA ${r3(r.xc)}`, `D/XC ${r3(r.dxc)}`];
  },
  annotate: (_env, d, _pts, a) => {
    const r = cypherRatios(a);
    if (!r.alternating) return "Cypher · legs do not alternate";
    if (!r.beyond) return "Cypher · C does not extend beyond A";
    return `${r.bullish ? "Bullish" : "Bearish"} Cypher · ${cypherMatch(r, tolOf(d)) ? "ratios within the Cypher definition" : "ratios outside the Cypher definition"}`;
  },
});

export const abcdTool = legPattern(4, ["A", "B", "C", "D"], {
  ratioLabels: (a) => {
    const r = abcdRatios(a);
    return [null, `BC/AB ${r3(r.bc)}`, `CD/BC ${r3(r.cd)}`];
  },
  annotate: (_env, d, _pts, a) => {
    const r = abcdRatios(a);
    if (!r.alternating) return "ABCD · legs do not alternate";
    const m = abcdMatch(r, tolOf(d));
    return `${r.bullish ? "Bullish" : "Bearish"} ABCD · CD/AB ${r3(r.cdAb)} (time ${r2(r.timeCdAb)}) · ${m.equality !== null ? `CD ≈ ${m.equality}×AB` : "no AB=CD equality"}${m.match ? " · BC and CD within definition" : ""}`;
  },
});

export const threeDrivesTool = legPattern(6, ["X", "1", "A", "2", "B", "3"], {
  ratioLabels: (a) => {
    const r = threeDrivesRatios(a);
    return [null, `${r3(r.corrA)}`, `${r3(r.drive2)}`, `${r3(r.corrB)}`, `${r3(r.drive3)}`];
  },
  annotate: (_env, d, _pts, a) => {
    const r = threeDrivesRatios(a);
    if (!r.alternating) return "Three drives · legs do not alternate";
    if (!r.progressive) return "Three drives · drives do not make successive extremes";
    return `Three drives · time ratio ${r2(r.timeSymmetry)} · ${threeDrivesMatch(r, tolOf(d)) ? "ratios within definition" : "ratios outside definition"}`;
  },
});

/** Neckline span: from the start anchor to the end anchor, or to the right edge when extended. */
function necklineSpan(env: ToolEnv, d: DrawingData, a: BP[]): [number, number] {
  const f = frame(env, d);
  return [d.style.extendLeft ? f.iOf(0) : a[0].i, d.style.extendRight ? f.iOf(env.width) : a[6].i];
}
export const headShouldersTool: ToolSpec = {
  anchors: 7,
  render(env, pts, d) {
    const a = bp(env, d), hs = headShoulders(a), f = frame(env, d);
    fill(env, d, () => [0, 1, 2, 3, 4, 5, 6].forEach((k, j) => (j ? env.ctx.lineTo(pts[k].x, pts[k].y) : env.ctx.moveTo(pts[k].x, pts[k].y))), d.style.fillOpacity ?? 0.08);
    poly(env, d, pts);
    const [i0, i1] = necklineSpan(env, d, a);
    const neck = sampled(env, d, a[2], a[4], i0, i1);
    poly(env, { ...d, style: { ...d.style, lineStyle: "dashed" } }, neck);
    if (d.style.showLabels !== false) pointLabels(env, d, pts, ["", "LS", "", "H", "", "RS", ""]);
    if (hs.measuredMove !== null) {
      const e = f.at(a[6].i, hs.neckAtEnd), m = f.at(a[6].i, hs.measuredMove);
      stroke(env, { ...d, style: { ...d.style, lineStyle: "dotted" } }, () => { env.ctx.moveTo(e.x, e.y); env.ctx.lineTo(m.x, m.y); });
      label(env, d, `Measured move (convention) ${env.fmt(hs.measuredMove)}`, m.x + 4, m.y);
    }
    const title = hs.kind === "invalid" ? "Head and shoulders · head is not the extreme or neckline crosses a shoulder"
      : `${hs.kind === "top" ? "Head and shoulders top" : "Inverse head and shoulders"} · height ${env.fmt(hs.height)} · shoulder asymmetry ${r2(hs.shoulderAsymmetry)} · time ${r2(hs.timeSymmetry)}`;
    statusBox(env, d, { x: pts[3].x, y: Math.min(...pts.map((q) => q.y)) - 26 }, title);
  },
  hit(env, pts, p, d) {
    const a = bp(env, d), [i0, i1] = necklineSpan(env, d, a);
    return nearPoly(p, pts) || nearPoly(p, sampled(env, d, a[2], a[4], i0, i1));
  },
};

/** Boundary span of a triangle drawing: first to last anchor, extended to the apex (converging) or the right edge. */
function triangleSpan(env: ToolEnv, d: DrawingData, a: BP[], apex: number | null): [number, number] {
  const f = frame(env, d), last = Math.max(...a.map((q) => q.i)), first = Math.min(...a.map((q) => q.i));
  const right = d.style.extendRight ? (apex !== null && apex > last ? apex : f.iOf(env.width)) : last;
  return [d.style.extendLeft ? f.iOf(0) : first, right];
}
export const trianglePatternTool: ToolSpec = {
  anchors: 4,
  render(env, pts, d) {
    const a = bp(env, d), t = trianglePattern(a);
    const [i0, i1] = triangleSpan(env, d, a, t.apex);
    const up = sampled(env, d, t.upper[0], t.upper[1], i0, i1), lo = sampled(env, d, t.lower[0], t.lower[1], i0, i1);
    fill(env, d, () => { up.forEach((q, j) => (j ? env.ctx.lineTo(q.x, q.y) : env.ctx.moveTo(q.x, q.y))); [...lo].reverse().forEach((q) => env.ctx.lineTo(q.x, q.y)); env.ctx.closePath(); }, d.style.fillOpacity ?? 0.08);
    poly(env, d, up);
    poly(env, d, lo);
    poly(env, { ...d, style: { ...d.style, lineStyle: "dotted" } }, pts);
    if (d.style.showLabels !== false) pointLabels(env, d, pts, ["A", "B", "C", "D"]);
    const apexText = t.apex !== null && Number.isFinite(t.apex) ? ` · apex ${r2(t.apex - Math.max(...a.map((q) => q.i)))} bars after D` : "";
    statusBox(env, d, { x: (pts[0].x + pts[3].x) / 2, y: Math.min(...pts.map((q) => q.y)) - 26 }, t.alternating ? `Triangle · ${t.kind}${apexText}` : "Triangle · anchors do not alternate");
  },
  hit(env, pts, p, d) {
    const a = bp(env, d), t = trianglePattern(a), [i0, i1] = triangleSpan(env, d, a, t.apex);
    return nearPoly(p, sampled(env, d, t.upper[0], t.upper[1], i0, i1)) || nearPoly(p, sampled(env, d, t.lower[0], t.lower[1], i0, i1));
  },
};

export const PATTERN_TOOLS: Record<string, ToolSpec> = {
  xabcd: xabcdTool,
  cypher: cypherTool,
  abcd: abcdTool,
  "three-drives": threeDrivesTool,
  "head-shoulders": headShouldersTool,
  "triangle-pattern": trianglePatternTool,
};

/** Neckline (head and shoulders) or boundaries (triangle) at bar `i` of the chart, for alerts. Same geometry as drawn. */
export function patternLinesAt(d: DrawingData, i: number, indexOfTime: (t: number) => number): { neckline?: number; upper?: number; lower?: number } | null {
  const a = d.points.map((q) => ({ i: indexOfTime(q.time), p: q.price }));
  if (d.type === "head-shoulders" && a.length === 7) {
    const lo = d.style.extendLeft ? -Infinity : a[0].i, hi = d.style.extendRight ? Infinity : a[6].i;
    if (i < lo || i > hi || a[2].i === a[4].i) return null;
    return { neckline: lineAt(a[2], a[4], i) };
  }
  if (d.type === "triangle-pattern" && a.length === 4) {
    const t = trianglePattern(a);
    const first = Math.min(...a.map((q) => q.i)), last = Math.max(...a.map((q) => q.i));
    const lo = d.style.extendLeft ? -Infinity : first, hi = d.style.extendRight ? (t.apex !== null && t.apex > last ? t.apex : Infinity) : last;
    if (i < lo || i > hi) return null;
    const u = lineAt(t.upper[0], t.upper[1], i), l = lineAt(t.lower[0], t.lower[1], i);
    return Number.isFinite(u) && Number.isFinite(l) ? { upper: Math.max(u, l), lower: Math.min(u, l) } : null;
  }
  return null;
}
