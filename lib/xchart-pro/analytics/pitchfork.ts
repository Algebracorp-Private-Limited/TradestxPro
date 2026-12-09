/**
 * Automatic pitchfork tools and median-line statistics (B.07 pitchfork tools 5–12). Causal: every function reads
 * bars[0..asOf] only. Anchors come from the documented zigzag of confirmed pivots (analytics/fib.ts `zigzag`: pivots
 * confirmed k bars after the extreme, legs ≥ minAtr×ATR), so a fork exists only from its third pivot's confirmation bar.
 * Median-line behaviour is reported from this chart's own history, never as a forecast.
 * Methodology: docs/project/XCHART_PITCHFORK_GANN_METHODOLOGY.md §5–§6.
 */
import { pitchforkModel, type PitchforkModel } from "../../xchart-sdk/drawings/geometry.ts";
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import type { LifecycleEvent } from "../contracts/overlay.ts";
import { ok, unavailable, type Result } from "../contracts/provenance.ts";
import { MODULE_COLORS, SEMANTIC_COLORS } from "../tokens.ts";
import { atrAt, autoLabel, checkAsOf, ev, overlay, type AutoResult, type OBar, type Pivot } from "./core.ts";
import { oiReading, wilson, zigzag, type FibOpts } from "./fib.ts";
import { resample } from "./trend.ts";

const r4 = (x: number) => +x.toFixed(4);
export type Fork = { A: Pivot; B: Pivot; C: Pivot; m: PitchforkModel; from: number; up: boolean };

/** Andrews fork of three consecutive alternating pivots; knowable from C's confirmation bar. */
export function forkOf(A: Pivot, B: Pivot, C: Pivot): Fork | null {
  const m = pitchforkModel("andrews", { i: A.i, p: A.price }, { i: B.i, p: B.price }, { i: C.i, p: C.price });
  return m ? { A, B, C, m, from: Math.max(A.confirmedAt, B.confirmedAt, C.confirmedAt), up: m.slope > 0 } : null;
}
export function lastFork(bars: readonly OBar[], asOf: number, o: FibOpts = {}): Fork | null {
  const zz = zigzag(bars, asOf, o);
  return zz.length >= 3 ? forkOf(zz[zz.length - 3], zz[zz.length - 2], zz[zz.length - 1]) : null;
}
function forkDrawing(bars: readonly OBar[], f: Fork, color: string, text: string, levels?: number[]): DrawingSpec {
  return { type: "pitchfork", points: [f.A, f.B, f.C].map((p) => ({ time: bars[p.i].t, price: p.price })), style: { color, lineStyle: "dashed", ...(levels ? { levels } : {}) }, text };
}
/** A bar meets a line when its range comes within `tol` of it, or its close is on the other side of it from the previous close. */
const touches = (b: OBar, price: number, tol: number, prev?: OBar, prevPrice = price) => (b.l <= price + tol && b.h >= price - tol) || (!!prev && (prev.c - prevPrice) * (b.c - price) < 0);

export type ForkLife = { state: string; events: LifecycleEvent[]; reachedMedianAt: number | null; touchesAt: number[] };
/**
 * Lifecycle from the confirmation bar: TESTED when a bar meets the median (range within ±tol, or the close crosses it; once per approach, at most 8);
 * WEAKENED on a close beyond the median against the fork's direction; INVALIDATED on a close beyond the tine on the
 * far side (lower tine of a rising fork, upper of a falling one); EXPIRED after 3× the fork's A→C span.
 */
export function forkLifecycle(bars: readonly OBar[], f: Fork, asOf: number, tol: number): ForkLife {
  const events: LifecycleEvent[] = [ev(bars, "CONFIRMED", f.from, "third pivot confirmed")];
  const span = Math.max(1, f.C.i - f.A.i), dir = f.up ? 1 : -1;
  let state = "confirmed", inTouch = false, tests = 0, reached: number | null = null;
  const at: number[] = [];
  for (let i = f.from + 1; i <= asOf; i++) {
    const b = bars[i], med = f.m.priceAt(0, i), far = f.m.priceAt(-dir * Math.sign(f.m.width || 1), i);
    if (i - f.C.i > 3 * span) { events.push(ev(bars, "EXPIRED", i, "older than 3× the fork's construction span")); state = "expired"; break; }
    if ((b.c - far) * dir < -tol) { events.push(ev(bars, "INVALIDATED", i, "close beyond the far tine")); state = "invalidated"; break; }
    const t = touches(b, med, tol, bars[i - 1], f.m.priceAt(0, i - 1));
    if (t) { at.push(i); if (reached === null) reached = i; }
    if (t && !inTouch && tests < 8) { events.push(ev(bars, "TESTED", i, "range touched the median line")); state = "tested"; tests++; }
    else if (!t && (b.c - med) * dir < -tol && state !== "weakened") { events.push(ev(bars, "WEAKENED", i, "close beyond the median against the fork")); state = "weakened"; }
    inTouch = t;
  }
  return { state, events, reachedMedianAt: reached, touchesAt: at };
}
const forkEvidence = (bars: readonly OBar[], f: Fork) => [
  { label: "A", value: f.A.price, time: bars[f.A.i].t }, { label: "B", value: f.B.price, time: bars[f.B.i].t }, { label: "C", value: f.C.price, time: bars[f.C.i].t },
  { label: "median slope (price/bar)", value: r4(f.m.slope) }, { label: "tine offset (price)", value: r4(Math.abs(f.m.width)) },
];
const SWING_RULE = (o: FibOpts) => `Anchors: the last three alternating confirmed pivots (pivots confirmed ${o.k ?? 3} bars later; legs ≥ ${o.minAtr ?? 2}×ATR(14)).`;
const none = () => unavailable(["pattern"], "none", "Need three alternating confirmed swing pivots");

// ---------------------------------------------------------------- 5. automatic pitchfork
export function autoPitchfork(bars: readonly OBar[], asOf: number, o: FibOpts = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const f = lastFork(bars, asOf, o);
  if (!f) return none();
  const life = forkLifecycle(bars, f, asOf, 0.1 * atrAt(bars, asOf));
  const d = forkDrawing(bars, f, MODULE_COLORS.XDraw, `Auto pitchfork · ${life.state}`);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `fork-${bars[f.A.i].t}-${bars[f.C.i].t}`, module: "XDraw", bars, asOf, formation: f.C.i, confirmation: f.from, drawings: [d],
      methodology: `${SWING_RULE(o)} Andrews median from A through the midpoint of B–C, tines through B and C. Lifecycle per methodology §5.`,
      evidence: [...forkEvidence(bars, f), { label: "median touches", value: life.touchesAt.length }],
      invalidation: { rule: "close beyond the far tine" }, lifecycle: life.events,
    }),
    stats: { direction: f.up ? "rising" : "falling", slope: r4(f.m.slope), state: life.state, reachedMedian: life.reachedMedianAt !== null },
  });
}

// ---------------------------------------------------------------- 6. multi-level pitchfork (two swing degrees)
export const MULTI_LEVELS = [-2, -1, -0.5, 0, 0.5, 1, 2];
/**
 * Forks of two swing degrees: minor (legs ≥ 2×ATR) and major (legs ≥ 4×ATR), the major one with internal (±0.5) and
 * warning (±2) lines. Reports where the last close sits in the major fork in tine units and whether the minor fork's
 * median runs in the same direction.
 */
export function multiLevelPitchfork(bars: readonly OBar[], asOf: number, o: { k?: number; minor?: number; major?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const minor = lastFork(bars, asOf, { k: o.k, minAtr: o.minor ?? 2 }), major = lastFork(bars, asOf, { k: o.k, minAtr: o.major ?? 4 });
  if (!major || !minor) return unavailable(["pattern"], "none", "Need three confirmed pivots at both swing degrees");
  const pos = (bars[asOf].c - major.m.priceAt(0, asOf)) / Math.abs(major.m.width || 1);
  const dM = forkDrawing(bars, major, MODULE_COLORS.XDraw, `Major fork · close at ${pos.toFixed(2)} tine units`, MULTI_LEVELS);
  const dm = forkDrawing(bars, minor, MODULE_COLORS.XFrame, "Minor fork");
  const aligned = Math.sign(major.m.slope) === Math.sign(minor.m.slope), conf = Math.max(major.from, minor.from);
  return ok({
    drawings: [dM, dm],
    overlay: overlay({
      id: `fork-multi-${bars[major.C.i].t}-${bars[minor.C.i].t}`, module: "XDraw", bars, asOf, formation: major.C.i, confirmation: conf, drawings: [dM, dm],
      methodology: "Two swing degrees from the same zigzag rule (minor legs ≥ 2×ATR, major ≥ 4×ATR). The major fork carries internal (±0.5) and warning (±2) lines; position = (close − median) / tine offset.",
      evidence: [...forkEvidence(bars, major), { label: "close position (tine units)", value: r4(pos) }, { label: "minor median slope", value: r4(minor.m.slope) }],
      invalidation: { rule: "close beyond the major fork's far warning line" },
      // Both degrees are known from the later confirmation; the major fork's events after that bar follow.
      lifecycle: [ev(bars, "CONFIRMED", conf, "both swing degrees confirmed"), ...forkLifecycle(bars, major, asOf, 0.1 * atrAt(bars, asOf)).events.slice(1).filter((e) => e.time > bars[conf].t)],
    }),
    stats: { position: r4(pos), aligned, insideTines: Math.abs(pos) <= 1, beyondWarning: Math.abs(pos) > 2 },
  });
}

// ---------------------------------------------------------------- 7. volume-confirmed pitchfork
export function volumeConfirmedPitchfork(bars: readonly OBar[], asOf: number, o: FibOpts & { ratio?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const f = lastFork(bars, asOf, o);
  if (!f) return none();
  const win = bars.slice(f.A.i, asOf + 1);
  if (win.filter((b) => (b.v ?? 0) > 0).length < 0.8 * win.length) return unavailable(["volume"], "data", "Volume is missing on more than 20% of the fork's bars");
  const tol = 0.1 * atrAt(bars, asOf), vols = win.map((b) => b.v ?? 0).sort((a, b) => a - b), med = vols[vols.length >> 1] || 1;
  const touchBars: number[] = [];
  for (let i = f.from + 1; i <= asOf; i++) if ([0, 1, -1].some((r) => touches(bars[i], f.m.priceAt(r, i), tol, bars[i - 1], f.m.priceAt(r, i - 1)))) touchBars.push(i);
  const ratio = touchBars.length ? touchBars.reduce((s, i) => s + (bars[i].v ?? 0), 0) / touchBars.length / med : 0, need = o.ratio ?? 1.2;
  const confirmed = touchBars.length >= 2 && ratio >= need;
  const d = forkDrawing(bars, f, confirmed ? MODULE_COLORS.XVolume : SEMANTIC_COLORS.unavailable, `Volume ${confirmed ? "confirmed" : "not confirmed"} · touch volume ${ratio.toFixed(2)}× median · ${touchBars.length} touches`);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `fork-vol-${bars[f.C.i].t}`, module: "XVolume", bars, asOf, formation: f.C.i, confirmation: Math.max(f.from, asOf), drawings: [d],
      methodology: `${SWING_RULE(o)} Bars after confirmation whose range touches the median or a tine (±0.1×ATR); confirmed when ≥ 2 touches average ≥ ${need}× the median bar volume since A. Bar volume only; not traded volume at the line.`,
      evidence: [...forkEvidence(bars, f), { label: "touch bars", value: touchBars.length }, { label: "touch volume / median", value: r4(ratio) }],
      invalidation: { rule: "recomputed on every new bar" }, lifecycle: [ev(bars, "CONFIRMED", Math.max(f.from, asOf), "fork confirmed; volume to the last bar")],
    }),
    stats: { touches: touchBars.length, volumeRatio: r4(ratio), confirmed },
  });
}

// ---------------------------------------------------------------- 8. OI-confirmed pitchfork
export function oiConfirmedPitchfork(bars: readonly OBar[], asOf: number, o: FibOpts & { minOiChangePct?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  if (bars.slice(0, asOf + 1).filter((b) => (b.oi ?? 0) > 0).length < 0.8 * (asOf + 1)) return unavailable(["oi"], "data", "Open Interest is not available on this series (cash equities and indices have none; use a futures or options contract)");
  const f = lastFork(bars, asOf, o);
  if (!f) return none();
  const min = o.minOiChangePct ?? 2, dir = f.up ? 1 : -1, oi = (i: number) => bars[i].oi!;
  const dOi = ((oi(asOf) - oi(f.C.i)) / oi(f.C.i)) * 100, rd = asOf > f.C.i ? oiReading(Math.sign(bars[asOf].c - f.C.price) || dir, dOi, min) : "no bars since C";
  const confirmed = /build-up/.test(rd) && Math.sign(bars[asOf].c - f.C.price) === dir;
  const d = forkDrawing(bars, f, confirmed ? MODULE_COLORS.XInterest : SEMANTIC_COLORS.unavailable, `OI since C: ${rd} (${dOi.toFixed(1)}%)`);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `fork-oi-${bars[f.C.i].t}`, module: "XInterest", bars, asOf, formation: f.C.i, confirmation: Math.max(f.from, asOf), drawings: [d],
      methodology: `${SWING_RULE(o)} OI change from C to the last bar read with the price change (build-up / covering / unwinding, threshold ${min}%); confirmed when OI builds up while price moves in the fork's direction. Aggregate OI; no participant or dealer positioning is implied.`,
      evidence: [...forkEvidence(bars, f), { label: "OI change since C (%)", value: r4(dOi) }, { label: "reading", value: rd }],
      invalidation: { rule: "recomputed on every new bar" }, lifecycle: [ev(bars, "CONFIRMED", Math.max(f.from, asOf), "fork confirmed; OI to the last bar")],
    }),
    stats: { oiChangePct: r4(dOi), reading: rd, confirmed },
  });
}

// ---------------------------------------------------------------- 9. multi-timeframe pitchfork
export function mtfPitchfork(bars: readonly OBar[], asOf: number, o: { factor?: number; minAtr?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const factor = o.factor ?? 5;
  const { bars: htf, map } = resample(bars, asOf, factor);
  if (htf.length < 10) return unavailable(["history"], "none", "Not enough completed higher-timeframe bars");
  const hz = zigzag(htf, htf.length - 1, { k: 2, minAtr: o.minAtr ?? 2 });
  if (hz.length < 3) return unavailable(["pattern"], "none", "Need three confirmed higher-timeframe pivots");
  // Map each higher-timeframe pivot to the base bar holding its extreme; knowable when its confirming group closes.
  const toBase = (p: Pivot): Pivot => {
    const g = map[p.i], i = p.kind === "high" ? g.hiIdx : g.loIdx;
    return { i, price: p.kind === "high" ? bars[i].h : bars[i].l, kind: p.kind, confirmedAt: map[p.confirmedAt].end };
  };
  const [A, B, C] = hz.slice(-3).map(toBase);
  const f = forkOf(A, B, C);
  if (!f) return none();
  const base = lastFork(bars, asOf);
  const aligned = base ? Math.sign(base.m.slope) === Math.sign(f.m.slope) : null;
  const life = forkLifecycle(bars, f, asOf, 0.1 * atrAt(bars, asOf));
  const d = forkDrawing(bars, f, MODULE_COLORS.XFrame, `${factor}× pitchfork · ${life.state}${aligned === null ? "" : aligned ? " · chart fork aligned" : " · chart fork opposed"}`);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `fork-mtf-${bars[f.C.i].t}`, module: "XFrame", bars, asOf, formation: f.C.i, confirmation: f.from, drawings: [d], timeframe: `${factor}× chart`,
      methodology: `Andrews fork of the last three pivots on completed ${factor}-bar groups (pivot k = 2), drawn at the base bars holding each extreme; confirmed at the close of the group that confirmed C. Forming groups are excluded.`,
      evidence: [...forkEvidence(bars, f), { label: "chart fork aligned", value: aligned === null ? "n/a" : String(aligned) }],
      invalidation: { rule: "close beyond the far tine" }, lifecycle: life.events,
    }),
    stats: { factor, state: life.state, aligned },
  });
}

// ---------------------------------------------------------------- 10. volatility-adjusted pitchfork
/**
 * Median of the automatic fork with parallels at ±k·σ, σ = standard deviation of closes about the median from C to the
 * last bar (≥ 10 bars), else k·ATR(14). Drawn as levels ±kσ/|tine offset| on the same fork.
 */
export function volatilityAdjustedPitchfork(bars: readonly OBar[], asOf: number, o: FibOpts & { k?: number; mult?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const f = lastFork(bars, asOf, o);
  if (!f) return none();
  const mult = o.mult ?? 2, res: number[] = [];
  for (let i = f.C.i; i <= asOf; i++) res.push(bars[i].c - f.m.priceAt(0, i));
  const useSigma = res.length >= 10;
  const mean = res.reduce((s, x) => s + x, 0) / (res.length || 1);
  const sigma = useSigma ? Math.sqrt(res.reduce((s, x) => s + (x - mean) ** 2, 0) / res.length) : atrAt(bars, asOf);
  const w = Math.abs(f.m.width) || 1, r = r4((mult * sigma) / w);
  const d = forkDrawing(bars, f, MODULE_COLORS.XDraw, `Volatility fork ±${mult}${useSigma ? "σ" : "×ATR"} = ${(mult * sigma).toFixed(2)}`, [-r, 0, r]);
  const outside = res.filter((x) => Math.abs(x) > mult * sigma).length;
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `fork-vol-adj-${bars[f.C.i].t}`, module: "XDraw", bars, asOf, formation: f.C.i, confirmation: Math.max(f.from, asOf), drawings: [d],
      methodology: `${SWING_RULE(o)} Parallels at ±${mult}σ of closes about the Andrews median from C to the last bar (population σ; ATR(14) when fewer than 10 bars). Refits on every bar; the share outside is historical, not a probability.`,
      evidence: [...forkEvidence(bars, f), { label: useSigma ? "σ about median" : "ATR(14)", value: r4(sigma) }, { label: "closes outside", value: outside }, { label: "bars", value: res.length }],
      invalidation: { rule: "recomputed on every new bar" }, lifecycle: [ev(bars, "CONFIRMED", Math.max(f.from, asOf), "fork confirmed; width to the last bar")],
    }),
    stats: { sigma: r4(sigma), level: r, outside, bars: res.length },
  });
}

// ---------------------------------------------------------------- 11. liquidity-confirmed pitchfork
export const liquidityPitchfork = (): Result<AutoResult> => unavailable(["depth"], "B.40", "Needs verified historical order-book depth; displayed book quantity is not executed volume");

// ---------------------------------------------------------------- 12. statistical median-line analysis
export type MedianOutcome = { from: number; horizon: number; outcome: "reached" | "failed" | "neither"; control: "reached" | "failed" | "neither" };
/**
 * For every fork of three consecutive confirmed pivots whose horizon (2× its A→C span after confirmation) has
 * elapsed by `asOf`: did a bar's range reach the median line before a close beyond the far tine? The control repeats
 * the test with a flat line at the median's price on the confirmation bar (same starting distance, no slope).
 */
export function medianLineOutcomes(bars: readonly OBar[], asOf: number, o: FibOpts = {}): MedianOutcome[] {
  const zz = zigzag(bars, asOf, o), out: MedianOutcome[] = [];
  for (let j = 0; j + 2 < zz.length; j++) {
    const f = forkOf(zz[j], zz[j + 1], zz[j + 2]);
    if (!f) continue;
    const H = 2 * Math.max(1, f.C.i - f.A.i), end = f.from + H;
    const dir = f.up ? 1 : -1, tol = 0.1 * atrAt(bars, f.from), flat = f.m.priceAt(0, f.from);
    const test = (line: (i: number) => number) => {
      for (let i = f.from + 1; i <= Math.min(end, asOf); i++) {
        const far = f.m.priceAt(-dir * Math.sign(f.m.width || 1), i);
        if (touches(bars[i], line(i), tol, bars[i - 1], line(i - 1))) return "reached" as const;
        if ((bars[i].c - far) * dir < -tol) return "failed" as const;
      }
      return end <= asOf ? ("neither" as const) : null;
    };
    const a = test((i) => f.m.priceAt(0, i)), c = test(() => flat);
    if (a && c) out.push({ from: f.from, horizon: H, outcome: a, control: c });
  }
  return out;
}
export function medianLineAnalysis(bars: readonly OBar[], asOf: number, o: FibOpts & { minForks?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const rows = medianLineOutcomes(bars, asOf, o), n = rows.length, need = o.minForks ?? 20;
  if (n < need) return unavailable(["history"], "none", `Need at least ${need} resolved pitchforks on this chart; found ${n}`);
  const k = rows.filter((r) => r.outcome === "reached").length, kc = rows.filter((r) => r.control === "reached").length;
  const ci = wilson(k, n), cc = wilson(kc, n), overlap = ci[0] <= cc[1] && cc[0] <= ci[1];
  const pc = (x: number) => `${(x * 100).toFixed(0)}%`;
  const d = autoLabel(bars, asOf, bars[asOf].c, MODULE_COLORS.XDraw, `Median reached ${pc(k / n)} (${pc(ci[0])}–${pc(ci[1])}) vs flat control ${pc(kc / n)} (${pc(cc[0])}–${pc(cc[1])}) · n=${n} forks${overlap ? " · no detectable difference" : ""}`);
  return ok({
    drawings: [d],
    overlay: overlay({
      id: `fork-stats-${bars[asOf].t}`, module: "XDraw", bars, asOf, formation: asOf, confirmation: asOf, drawings: [d],
      methodology: "Historical frequencies on this chart only: for every resolved Andrews fork of three consecutive confirmed pivots, whether price reached the median line within 2× the fork's span before closing beyond the far tine, against a flat control line at the median's starting price. Wilson 95% intervals describe past frequencies; not a forecast.",
      evidence: [{ label: "resolved forks", value: n }, { label: "median reached", value: k }, { label: "failed first", value: rows.filter((r) => r.outcome === "failed").length }, { label: "control reached", value: kc }],
      invalidation: { rule: "recomputed on every new bar" }, lifecycle: [ev(bars, "CONFIRMED", asOf, "resolved forks up to the last bar")],
    }),
    stats: { forks: n, medianShare: r4(k / n), controlShare: r4(kc / n), detectableDifference: !overlap },
  });
}
