/**
 * XChart PRO Elliott wave and cycle drawing tools (B.09), on the single SDK drawing engine.
 *
 * Elliott tools draw the user's wave count and check it. Impulse: the three standard rules. Correction: B's
 * retracement and C's extent with documented thresholds. Triangle: the boundaries and wave contraction.
 * Combinations: connecting-wave ratios. A passing count is still the user's interpretation, never a detection or
 * forecast.
 *
 * Cycle tools project the time spacing chosen by the user: cyclic lines, time cycles, and a price-space sine line.
 * The dominant cycle *detector* (analytics/cycle.ts) is the only automatic tool here. It is reported only when
 * significant against red noise.
 *
 * Methodology: docs/project/XCHART_ELLIOTT_CYCLES_METHODOLOGY.md.
 */
import { distToSegment, type P } from "../../xchart-sdk/drawings/geometry.ts";
import { toolKit, type ToolEnv, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { DrawingData, ElliottDegree } from "../../xchart-sdk/drawings/types.ts";
import { alternates, bp, frame, lineAt, midLabel, nearPoly, poly, statusBox, trianglePattern, type BP } from "./patterns.ts";

const { stroke, label, TOL } = toolKit;
const r2 = (x: number | null) => (x === null || !Number.isFinite(x) ? "—" : x.toFixed(2));
const len = (a: BP, b: BP) => Math.abs(b.p - a.p);
const ratio = (num: number, den: number) => (den > 0 ? num / den : null);

// ---------------------------------------------------------------- degrees
/** Wave degrees, largest first (conventional names). The label notation is this application's own. */
export const ELLIOTT_DEGREES: readonly ElliottDegree[] = ["supercycle", "cycle", "primary", "intermediate", "minor", "minute", "minuette"];
const CIRCLED_DIGITS = ["①", "②", "③", "④", "⑤"];
const CIRCLED_LETTERS: Record<string, string> = { A: "Ⓐ", B: "Ⓑ", C: "Ⓒ", D: "Ⓓ", E: "Ⓔ", W: "Ⓦ", X: "Ⓧ", Y: "Ⓨ", Z: "Ⓩ" };
const ROMAN = ["I", "II", "III", "IV", "V"];
/** Label of a wave mark at a degree. `mark` is "1"–"5" or a letter (A–E, W, X, Y, Z). */
export function degreeLabel(mark: string, degree: ElliottDegree = "minor"): string {
  const n = Number(mark), digit = Number.isInteger(n) && n >= 1 && n <= 5;
  switch (degree) {
    case "supercycle": return `(${digit ? ROMAN[n - 1] : mark})`;
    case "cycle": return digit ? ROMAN[n - 1] : mark;
    case "primary": return digit ? CIRCLED_DIGITS[n - 1] : CIRCLED_LETTERS[mark] ?? mark;
    case "intermediate": return `(${mark})`;
    case "minor": return mark;
    case "minute": return digit ? ROMAN[n - 1].toLowerCase() : mark.toLowerCase();
    case "minuette": return `(${digit ? ROMAN[n - 1].toLowerCase() : mark.toLowerCase()})`;
  }
}

// ---------------------------------------------------------------- pure maths
export type Rule = { id: string; text: string; pass: boolean };
export type ImpulseCheck = {
  direction: "up" | "down"; alternating: boolean; rules: Rule[]; valid: boolean;
  /** Price lengths of waves 1–5 and their bar counts. */
  lengths: number[]; bars: number[];
  wave2Retrace: number | null; wave4Retrace: number | null; wave3to1: number | null; wave5to1: number | null;
  /** Longest of waves 1, 3, 5 (the conventional "extended" wave when it is at least 1.618× the next longest). */
  extended: 1 | 3 | 5 | null;
};

/**
 * The three standard impulse rules, mirrored for a downward impulse:
 *  1. wave 2 never retraces more than 100% of wave 1 (P2 stays beyond P0);
 *  2. wave 3 is never the shortest of waves 1, 3 and 5 (price length);
 *  3. wave 4 does not enter wave 1's price territory (P4 stays beyond P1). Overlap is allowed only in diagonals,
 *     which are reported as such rather than as a valid impulse.
 * Wave 3 must also travel beyond the end of wave 1.
 */
export function impulseCheck(pts: readonly BP[]): ImpulseCheck {
  const [p0, p1, p2, p3, p4, p5] = pts;
  const up = p1.p > p0.p, s = up ? 1 : -1;
  const L = [len(p0, p1), len(p1, p2), len(p2, p3), len(p3, p4), len(p4, p5)];
  const bars = pts.slice(1).map((q, k) => Math.abs(q.i - pts[k].i));
  const alt = alternates(pts);
  const rules: Rule[] = [
    { id: "wave2", text: "Wave 2 does not retrace beyond the start of wave 1", pass: s * (p2.p - p0.p) > 0 },
    { id: "wave3-shortest", text: "Wave 3 is not the shortest of waves 1, 3 and 5", pass: !(L[2] < L[0] && L[2] < L[4]) },
    { id: "wave3-beyond", text: "Wave 3 travels beyond the end of wave 1", pass: s * (p3.p - p1.p) > 0 },
    { id: "wave4-overlap", text: "Wave 4 does not enter wave 1's price territory", pass: s * (p4.p - p1.p) > 0 },
  ];
  const impulses: [1 | 3 | 5, number][] = [[1, L[0]], [3, L[2]], [5, L[4]]];
  impulses.sort((a, b) => b[1] - a[1]);
  return {
    direction: up ? "up" : "down", alternating: alt, rules, valid: alt && rules.every((r) => r.pass), lengths: L, bars,
    wave2Retrace: ratio(L[1], L[0]), wave4Retrace: ratio(L[3], L[2]), wave3to1: ratio(L[2], L[0]), wave5to1: ratio(L[4], L[0]),
    extended: impulses[0][1] >= 1.618 * impulses[1][1] ? impulses[0][0] : null,
  };
}

export type CorrectionKind = "zigzag" | "regular flat" | "expanded flat" | "running flat" | "between zigzag and flat" | "C does not pass A";
export type CorrectionCheck = { alternating: boolean; bRetrace: number | null; cToA: number | null; cBeyondA: boolean; kind: CorrectionKind | null };
/**
 * Three-wave correction 0–A–B–C. Thresholds are conventional, applied to B's retracement b of wave A:
 *  - zigzag: b ≤ 0.786 and C ends beyond A;
 *  - regular flat: 0.9 ≤ b ≤ 1.05;
 *  - expanded flat: b > 1.05 and C ends beyond A;
 *  - running flat: b > 1.05 and C does not reach beyond A;
 *  - 0.786 < b < 0.9 is reported as between the thresholds.
 */
export function correctionCheck(pts: readonly BP[]): CorrectionCheck {
  const [p0, a, b, c] = pts;
  const s = a.p > p0.p ? 1 : -1, alt = alternates(pts);
  const bRetrace = ratio(len(a, b), len(p0, a)), cToA = ratio(len(b, c), len(p0, a)), cBeyondA = s * (c.p - a.p) > 0;
  let kind: CorrectionKind | null = null;
  if (alt && bRetrace !== null) {
    if (bRetrace > 1.05) kind = cBeyondA ? "expanded flat" : "running flat";
    else if (bRetrace >= 0.9) kind = "regular flat";
    else if (bRetrace > 0.786) kind = "between zigzag and flat";
    else kind = cBeyondA ? "zigzag" : "C does not pass A";
  }
  return { alternating: alt, bRetrace, cToA, cBeyondA, kind };
}

export type ElliottTriangleCheck = {
  alternating: boolean; kind: "contracting" | "expanding" | "barrier" | "other"; boundaryKind: string;
  /** Each wave shorter (contracting) or longer (expanding) than the wave two before it: c vs a, d vs b, e vs c. */
  progression: boolean; eInside: boolean; lengths: number[]; apex: number | null;
};
/**
 * Triangle 0–A–B–C–D–E. The boundaries are A–C and B–D, as in the B.08 triangle pattern.
 * - Barrier: one boundary is flat (ascending or descending).
 * - Contracting or expanding: decided by whether the boundaries converge or diverge.
 * - E check: E must end inside the A–C boundary (for an expanding triangle, inside its extension).
 */
export function elliottTriangleCheck(pts: readonly BP[]): ElliottTriangleCheck {
  const [p0, a, b, c, d, e] = pts;
  const t = trianglePattern([a, b, c, d]);
  const L = [len(p0, a), len(a, b), len(b, c), len(c, d), len(d, e)];
  const kind: ElliottTriangleCheck["kind"] = t.kind === "expanding" ? "expanding" : t.kind === "ascending" || t.kind === "descending" ? "barrier" : t.kind === "symmetrical" ? "contracting" : "other";
  const shrink = L[2] < L[0] && L[3] < L[1] && L[4] < L[2], grow = L[2] > L[0] && L[3] > L[1] && L[4] > L[2];
  const acAtE = lineAt(a, c, e.i), up = a.p > p0.p;
  // E is a move in A's direction; it must stop short of the A–C line (strictly inside the triangle).
  const eInside = Number.isFinite(acAtE) && (up ? e.p < acAtE : e.p > acAtE);
  return { alternating: alternates(pts), kind, boundaryKind: t.kind, progression: kind === "expanding" ? grow : shrink, eInside, lengths: L, apex: t.apex };
}

export type ComboCheck = { alternating: boolean; marks: string[]; xRetrace: (number | null)[]; legRatios: (number | null)[]; netProgress: boolean };
/**
 * Double (0–W–X–Y) and triple (0–W–X–Y–X–Z) combinations. Measured:
 * - each X wave's retracement of the preceding leg;
 * - each actionary leg's ratio to W;
 * - whether the combination makes net progress in W's direction.
 * There is no hard rule beyond alternation, so the tool reports measurements only.
 */
export function comboCheck(pts: readonly BP[]): ComboCheck {
  const marks = pts.length === 4 ? ["W", "X", "Y"] : ["W", "X", "Y", "X", "Z"];
  const L = pts.slice(1).map((q, k) => len(pts[k], q));
  const xRetrace = marks.map((m, k) => (m === "X" ? ratio(L[k], L[k - 1]) : null)).filter((_, k) => marks[k] === "X");
  const legRatios = marks.map((m, k) => (m !== "X" && k > 0 ? ratio(L[k], L[0]) : null)).filter((_, k) => marks[k] !== "X" && k > 0);
  const s = pts[1].p > pts[0].p ? 1 : -1;
  return { alternating: alternates(pts), marks, xRetrace, legRatios, netProgress: s * (pts[pts.length - 1].p - pts[1].p) > 0 };
}

// ---------------------------------------------------------------- Elliott tools
const degreeOf = (d: DrawingData) => d.style.degree ?? "minor";
function waveLabels(env: ToolEnv, d: DrawingData, pts: P[], marks: string[]) {
  if (d.style.showLabels === false) return;
  const ps = d.points.map((q) => q.price), deg = degreeOf(d), size = d.style.fontSize ?? 12;
  pts.forEach((q, k) => {
    if (k === 0) return;
    const prev = ps[k - 1], next = ps[k + 1] ?? ps[k - 1];
    const high = ps[k] >= Math.max(prev, next);
    label(env, { ...d, style: { ...d.style, fontSize: size } }, degreeLabel(marks[k - 1], deg), q.x, q.y + (high ? -12 : 12), "center");
  });
}
const statusAt = (pts: P[]) => ({ x: pts.reduce((s, q) => s + q.x, 0) / pts.length, y: Math.min(...pts.map((q) => q.y)) - 28 });
const failed = (rules: Rule[]) => rules.filter((r) => !r.pass).map((r) => r.text.toLowerCase());

export const elliottImpulseTool: ToolSpec = {
  anchors: 6,
  render(env, pts, d) {
    const c = impulseCheck(bp(env, d));
    poly(env, d, pts);
    waveLabels(env, d, pts, ["1", "2", "3", "4", "5"]);
    if (d.style.showLabels !== false) {
      midLabel(env, d, pts[1], pts[2], `${r2(c.wave2Retrace)} of 1`);
      midLabel(env, d, pts[2], pts[3], `${r2(c.wave3to1)}× 1`);
      midLabel(env, d, pts[3], pts[4], `${r2(c.wave4Retrace)} of 3`);
      midLabel(env, d, pts[4], pts[5], `${r2(c.wave5to1)}× 1`);
    }
    const f = failed(c.rules);
    const text = !c.alternating ? "Impulse · waves do not alternate"
      : c.valid ? `Impulse (${c.direction}) · all impulse rules hold${c.extended ? ` · wave ${c.extended} extended` : ""}`
      : `Impulse (${c.direction}) · rule broken: ${f.join("; ")}${f.length === 1 && c.rules[3].pass === false ? " (overlap is allowed only in a diagonal)" : ""}`;
    statusBox(env, d, statusAt(pts), text);
  },
  hit: (env, pts, p) => nearPoly(p, pts),
};

export const elliottCorrectionTool: ToolSpec = {
  anchors: 4,
  render(env, pts, d) {
    const c = correctionCheck(bp(env, d));
    poly(env, d, pts);
    waveLabels(env, d, pts, ["A", "B", "C"]);
    if (d.style.showLabels !== false) {
      midLabel(env, d, pts[1], pts[2], `${r2(c.bRetrace)} of A`);
      midLabel(env, d, pts[2], pts[3], `${r2(c.cToA)}× A`);
    }
    statusBox(env, d, statusAt(pts), c.alternating ? `Correction · ${c.kind}` : "Correction · waves do not alternate");
  },
  hit: (env, pts, p) => nearPoly(p, pts),
};

export const elliottTriangleTool: ToolSpec = {
  anchors: 6,
  render(env, pts, d) {
    const a = bp(env, d), c = elliottTriangleCheck(a), f = frame(env, d);
    poly(env, d, pts);
    const dash = { ...d, style: { ...d.style, lineStyle: "dashed" as const } };
    for (const [u, v] of [[1, 3], [2, 4]] as const) {
      const p = f.at(a[u].i, a[u].p), q = f.at(a[5].i, lineAt(a[u], a[v], a[5].i));
      if (Number.isFinite(q.y)) stroke(env, dash, () => { env.ctx.moveTo(p.x, p.y); env.ctx.lineTo(q.x, q.y); });
    }
    waveLabels(env, d, pts, ["A", "B", "C", "D", "E"]);
    const text = !c.alternating ? "Triangle · waves do not alternate"
      : `${c.kind === "other" ? `Triangle (boundaries: ${c.boundaryKind})` : `${c.kind[0].toUpperCase()}${c.kind.slice(1)} triangle`} · ${c.progression ? "waves progress consistently" : "wave lengths do not progress consistently"} · ${c.eInside ? "E inside A–C" : "E beyond A–C"}`;
    statusBox(env, d, statusAt(pts), text);
  },
  hit: (env, pts, p) => nearPoly(p, pts),
};

function comboTool(anchors: 4 | 6): ToolSpec {
  return {
    anchors,
    render(env, pts, d) {
      const c = comboCheck(bp(env, d));
      poly(env, d, pts);
      waveLabels(env, d, pts, c.marks);
      if (d.style.showLabels !== false) {
        let xi = 0;
        c.marks.forEach((m, k) => { if (m === "X") midLabel(env, d, pts[k], pts[k + 1], `${r2(c.xRetrace[xi++])} of prior`); });
      }
      const name = anchors === 4 ? "Double combination (W–X–Y)" : "Triple combination (W–X–Y–X–Z)";
      statusBox(env, d, statusAt(pts), c.alternating ? `${name} · ${c.marks.filter((m) => m !== "X").slice(1).map((m, k) => `${m}/W ${r2(c.legRatios[k])}`).join(" · ")} · ${c.netProgress ? "net progress" : "no net progress"}` : `${name} · waves do not alternate`);
    },
    hit: (env, pts, p) => nearPoly(p, pts),
  };
}
export const elliottDoubleComboTool = comboTool(4);
export const elliottTripleComboTool = comboTool(6);

// ---------------------------------------------------------------- cycle maths
/** Period in bars between two anchors (rounded to whole bars, at least 1). */
export const cyclePeriod = (bars: number) => Math.max(1, Math.round(Math.abs(bars)));
/** Bar offsets k·period (relative to anchor 1) inside [lo, hi]. Capped at 400 lines. */
export function cycleOffsets(period: number, lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let k = Math.ceil(lo / period); k * period <= hi && out.length < 400; k++) out.push(k * period);
  return out;
}
/**
 * Price-space sine through two extremes:
 *   p(i) = mid + amp·cos(π·i / h),
 * where i is the bar offset from A, h = bars A→B (half period), mid = (pA + pB) / 2 and amp = (pA − pB) / 2.
 * It passes through A at i = 0 and through B at i = h.
 */
export function sineAt(a: BP, b: BP, i: number): number {
  const h = b.i - a.i;
  if (h === 0) return NaN;
  return (a.p + b.p) / 2 + ((a.p - b.p) / 2) * Math.cos((Math.PI * (i - a.i)) / h);
}

// ---------------------------------------------------------------- cycle tools
/** Visible bar range relative to anchor 1, clipped by the extension flags. */
function visibleSpan(env: ToolEnv, d: DrawingData, rightDefault: boolean): [number, number] {
  const f = frame(env, d);
  return [d.style.extendLeft ? Math.floor(f.iOf(0)) : 0, d.style.extendRight === false && !rightDefault ? 0 : Math.ceil(f.iOf(env.width))];
}

export const cyclicLinesTool: ToolSpec = {
  anchors: 2,
  render(env, pts, d) {
    const period = cyclePeriod(env.bars(d.points[0], d.points[1]));
    const [lo, hi] = visibleSpan(env, d, true);
    const offs = cycleOffsets(period, lo, d.style.extendRight === false ? period : hi);
    stroke(env, d, () => {
      for (const k of offs) {
        const x = env.xAfter(d.points[0], k);
        env.ctx.moveTo(x, env.top);
        env.ctx.lineTo(x, env.top + env.height);
      }
    });
    if (d.style.showLabels !== false) label(env, d, `Cycle ${period} bars`, pts[0].x + 4, env.top + 14);
  },
  hit(env, pts, p, d) {
    const period = cyclePeriod(env.bars(d.points[0], d.points[1]));
    const [lo, hi] = visibleSpan(env, d, true);
    return cycleOffsets(period, lo, d.style.extendRight === false ? period : hi).some((k) => Math.abs(p.x - env.xAfter(d.points[0], k)) <= TOL);
  },
};

/** Arcs between successive cycle times, standing on anchor 1's price. Arc height is visual (screen geometry). */
export const timeCyclesTool: ToolSpec = {
  anchors: 2,
  render(env, pts, d) {
    const period = cyclePeriod(env.bars(d.points[0], d.points[1]));
    const [lo, hi] = visibleSpan(env, d, true);
    const offs = cycleOffsets(period, lo, d.style.extendRight === false ? period : hi);
    const base = pts[0].y, hgt = Math.max(12, Math.abs(pts[1].y - pts[0].y));
    stroke(env, d, () => {
      for (const k of offs) {
        const x0 = env.xAfter(d.points[0], k), x1 = env.xAfter(d.points[0], k + period), rx = (x1 - x0) / 2;
        if (rx <= 0) continue;
        env.ctx.moveTo(x1, base);
        env.ctx.ellipse(x0 + rx, base, rx, hgt, 0, 0, Math.PI, true);
      }
    });
    if (d.style.showLabels !== false) label(env, d, `Time cycle ${period} bars`, pts[0].x + 4, base - hgt - 8);
  },
  hit(env, pts, p, d) {
    const period = cyclePeriod(env.bars(d.points[0], d.points[1]));
    const base = pts[0].y, hgt = Math.max(12, Math.abs(pts[1].y - pts[0].y));
    const [lo, hi] = visibleSpan(env, d, true);
    return cycleOffsets(period, lo, d.style.extendRight === false ? period : hi).some((k) => {
      const x0 = env.xAfter(d.points[0], k), x1 = env.xAfter(d.points[0], k + period), rx = (x1 - x0) / 2;
      if (rx <= 0 || p.x < x0 - TOL || p.x > x1 + TOL) return false;
      const u = (p.x - x0 - rx) / rx, y = base - hgt * Math.sqrt(Math.max(0, 1 - u * u));
      return Math.abs(p.y - y) <= TOL || (Math.abs(p.y - base) <= TOL && Math.abs(Math.abs(u) - 1) * rx <= TOL);
    });
  },
};

/** Sine sampled through the price scale, a few points per bar, over the visible span. */
function sinePoints(env: ToolEnv, d: DrawingData): P[] {
  const a = bp(env, d), f = frame(env, d);
  if (a[1].i === a[0].i) return [];
  const [lo, hi] = visibleSpan(env, d, true), out: P[] = [];
  const end = d.style.extendRight === false ? a[1].i : hi, step = Math.max(0.25, (end - lo) / 600);
  for (let i = lo; i <= end + 1e-9; i += step) out.push(f.at(i, sineAt(a[0], a[1], i)));
  return out.filter((q) => Number.isFinite(q.y));
}
export const sineLineTool: ToolSpec = {
  anchors: 2,
  render(env, pts, d) {
    const s = sinePoints(env, d);
    poly(env, d, s);
    if (d.style.showLabels !== false) {
      const h = Math.abs(env.bars(d.points[0], d.points[1]));
      label(env, d, `Sine · period ${r2(2 * h)} bars`, pts[0].x + 4, pts[0].y - 10);
    }
  },
  hit: (env, _pts, p, d) => sinePoints(env, d).some((q, j, s) => j > 0 && distToSegment(p, s[j - 1], q) <= TOL),
};

export const ELLIOTT_TOOLS: Record<string, ToolSpec> = {
  "elliott-impulse": elliottImpulseTool,
  "elliott-correction": elliottCorrectionTool,
  "elliott-triangle": elliottTriangleTool,
  "elliott-double-combo": elliottDoubleComboTool,
  "elliott-triple-combo": elliottTripleComboTool,
  "cyclic-lines": cyclicLinesTool,
  "time-cycles": timeCyclesTool,
  "sine-line": sineLineTool,
};
