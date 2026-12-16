/**
 * XGamma Prime (B.63): the modelled gamma levels of one expiry with their uncertainty, daily level snapshots, and a
 * causal out-of-sample study of how price interacted with recorded levels, against matched control levels.
 *
 * Levels come from B.44 `gammaLevels` (walls, flip, regime). This module adds no exposure formula:
 *   - Uncertainty grid: the flip under every signed scenario × IV scales (default 0.85, 1, 1.15), and the call and put
 *     walls under the same IV scales (each contract's gamma re-priced from its IV × scale by the existing pricer).
 *     A level that moves across the grid is not robust; the spread is shown.
 *   - Snapshot: one record per chain date and expiry of the levels as they were known at that date's close.
 *   - Study: for each snapshot dated d, only bars strictly after d are used (no look-ahead). Over the next `horizon`
 *     sessions it records, per level, whether price traded through the level's price ("touched"), and if so whether
 *     the touching session closed back on the side price came from ("held") or beyond it ("crossed"). The same
 *     measures are taken for CONTROL levels: the same signed distance from spot, applied on the snapshot dated
 *     `controlShift` records earlier/later (so the distance distribution is identical but the link to that date's
 *     chain is broken). Next-session range (high − low) / close is grouped by the snapshot's modelled regime.
 *   - Split: the first `isShare` of snapshots by date are in-sample; the rest out-of-sample. A difference is reported
 *     only when the out-of-sample sample has at least `minOos` touches per arm and the 95% Wilson intervals of level and
 *     control do not overlap. Otherwise the verdict says no claim is made.
 * Everything is a historical association in the recorded sample, never a forecast, and never a statement about any
 * participant's positions or behaviour. Positive or negative modelled gamma is not described as bullish or bearish.
 */
import type { Result } from "../contracts/provenance.ts";
import { ok, unavailable } from "../contracts/provenance.ts";
import { wilson } from "../analytics/forecast.ts";
import { yearsToExpiryAt } from "../../options/conventions.ts";
import { gammaExposure, SIGN_SCENARIOS, type GammaChain, type GexSign } from "./exposure.ts";
import { gammaLevels, type GammaLevelsResult, type Regime } from "./levels.ts";
import { contractGreeks } from "./chain.ts";

export const XGAMMA_PRIME_VERSION = "xgamma-prime-1";
export const IV_SCALES = [0.85, 1, 1.15];

export type PrimeUncertainty = {
  ivScales: number[];
  /** flips[scenarioId][k] = primary flip with every IV × ivScales[k]; null when no sign change in range. */
  flips: { id: string; label: string; values: (number | null)[] }[];
  walls: { ivScale: number; call: number | null; put: number | null }[];
  flipRange: [number, number] | null;
  wallsStable: { call: boolean; put: boolean };
};
export type PrimeLevels = { version: typeof XGAMMA_PRIME_VERSION; levels: GammaLevelsResult; uncertainty: PrimeUncertainty; label: string };

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** The chain with every contract's gamma re-priced from IV × scale (contracts without IV keep no gamma). */
function scaledGammaChain(c: GammaChain, scale: number): GammaChain {
  const T = yearsToExpiryAt(c.expiry, new Date(c.valuationTime * 1000));
  const S = c.spot ?? 0;
  const leg = (l: GammaChain["rows"][number]["ce"], K: number, right: "CE" | "PE") => {
    if (!l) return l;
    const g = finite(l.iv) && l.iv > 0 && T > 0 ? contractGreeks({ iv: l.iv * scale }, K, right, S, T) : null;
    return { ...l, gamma: g ? g.gamma : null, greeksSource: "model" as const };
  };
  return { ...c, rows: c.rows.map((r) => ({ strike: r.strike, ce: leg(r.ce, r.strike, "CE"), pe: leg(r.pe, r.strike, "PE") })) };
}

/** The chain with every contract's IV multiplied by `scale` (gamma re-priced from it). */
function scaledIvChain(c: GammaChain, scale: number): GammaChain {
  const g = scaledGammaChain(c, scale);
  return { ...g, rows: g.rows.map((r) => ({ strike: r.strike, ce: r.ce && { ...r.ce, iv: finite(r.ce.iv) ? r.ce.iv * scale : r.ce.iv }, pe: r.pe && { ...r.pe, iv: finite(r.pe.iv) ? r.pe.iv * scale : r.pe.iv } })) };
}

/** B.44 levels plus their sensitivity to IV and to the sign scenario. */
export function primeLevels(c: GammaChain, o: { sign?: GexSign; ivScales?: number[] } = {}): Result<PrimeLevels> {
  const sign = o.sign ?? SIGN_SCENARIOS[1].sign, scales = o.ivScales ?? IV_SCALES;
  const lv = gammaLevels(c, { sign });
  if (lv.status !== "ok") return unavailable(lv.missing, "B.63", lv.reason);
  const flips = SIGN_SCENARIOS.filter((s) => s.id !== "unsigned").map((s) => ({
    id: s.id, label: s.label,
    // The flip is re-priced from IV (B.44), so the IV-scaled chain gives the flip at that IV.
    values: scales.map((k) => {
      const r = gammaLevels(k === 1 ? c : scaledIvChain(c, k), { sign: s.sign });
      return r.status === "ok" ? r.value.flip.value : null;
    }),
  }));
  const walls = scales.map((k) => {
    const g = gammaExposure(k === 1 ? c : scaledIvChain(c, k));
    if (g.status !== "ok") return { ivScale: k, call: null, put: null };
    const top = (xs: { strike: number; value: number }[]) => xs.reduce<{ strike: number; value: number } | null>((b, x) => (x.value > 0 && (!b || x.value > b.value) ? x : b), null)?.strike ?? null;
    return { ivScale: k, call: k === 1 ? lv.value.walls.call?.strike ?? null : top(g.value.call), put: k === 1 ? lv.value.walls.put?.strike ?? null : top(g.value.put) };
  });
  const allFlips = flips.flatMap((f) => f.values).filter(finite);
  const same = (xs: (number | null)[]) => xs.every((x) => x !== null && x === xs[0]);
  return ok({
    version: XGAMMA_PRIME_VERSION, levels: lv.value,
    uncertainty: {
      ivScales: scales, flips, walls,
      flipRange: allFlips.length ? [Math.min(...allFlips), Math.max(...allFlips)] : null,
      wallsStable: { call: same(walls.map((w) => w.call)), put: same(walls.map((w) => w.put)) },
    },
    label: "Modelled from public open interest and IV; walls and flip are model levels, not anyone's positions or orders.",
  });
}

// ---------------------------------------------------------------- snapshots
export type LevelSnapshot = {
  v: 1; underlying: string; expiry: string;
  /** Chain date (exchange date, YYYY-MM-DD): levels are known at that session's close. */
  date: string; spot: number;
  callWall: number | null; putWall: number | null; flip: number | null; regime: Regime; scenario: string;
};
export const MAX_SNAPSHOTS = 2000;

export function snapshotOf(p: PrimeLevels, c: GammaChain, date: string, scenario: string): LevelSnapshot {
  const l = p.levels;
  return { v: 1, underlying: c.underlying, expiry: c.expiry, date, spot: l.spot, callWall: l.walls.call?.strike ?? null, putWall: l.walls.put?.strike ?? null, flip: l.flip.value, regime: l.regime.state, scenario };
}

/** Strict validation of imported snapshots (unknown keys, bad types or dates are rejected). */
export function checkSnapshots(x: unknown): { ok: true; list: LevelSnapshot[] } | { ok: false; error: string } {
  if (!Array.isArray(x)) return { ok: false, error: "Expected a JSON array of snapshots." };
  if (x.length > MAX_SNAPSHOTS) return { ok: false, error: `At most ${MAX_SNAPSHOTS} snapshots.` };
  const keys = ["v", "underlying", "expiry", "date", "spot", "callWall", "putWall", "flip", "regime", "scenario"];
  const day = /^\d{4}-\d{2}-\d{2}$/, num = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v) && v > 0);
  for (const [i, s] of x.entries()) {
    if (!s || typeof s !== "object" || Array.isArray(s)) return { ok: false, error: `Item ${i + 1} is not an object.` };
    const o = s as Record<string, unknown>;
    if (Object.keys(o).some((k) => !keys.includes(k))) return { ok: false, error: `Item ${i + 1} has unknown fields.` };
    if (o.v !== 1 || typeof o.underlying !== "string" || o.underlying.length > 40 || typeof o.expiry !== "string" || !day.test(o.expiry) || typeof o.date !== "string" || !day.test(o.date)) return { ok: false, error: `Item ${i + 1} has a bad version, name or date.` };
    if (!(typeof o.spot === "number" && o.spot > 0) || !num(o.callWall) || !num(o.putWall) || !num(o.flip)) return { ok: false, error: `Item ${i + 1} has a bad price.` };
    if (!["positive", "negative", "near-flip", "undefined"].includes(o.regime as string) || typeof o.scenario !== "string" || o.scenario.length > 60) return { ok: false, error: `Item ${i + 1} has a bad regime or scenario.` };
  }
  return { ok: true, list: x as LevelSnapshot[] };
}

/** Adds or replaces the snapshot for (underlying, expiry, date); keeps the list sorted by date. */
export function upsertSnapshot(list: LevelSnapshot[], s: LevelSnapshot): LevelSnapshot[] {
  const rest = list.filter((x) => !(x.underlying === s.underlying && x.expiry === s.expiry && x.date === s.date));
  return [...rest, s].sort((a, b) => a.date.localeCompare(b.date) || a.expiry.localeCompare(b.expiry)).slice(-MAX_SNAPSHOTS);
}

// ---------------------------------------------------------------- study
export type DayBar = { t: number; o: number; h: number; l: number; c: number };
export type StudyOptions = { horizon?: number; isShare?: number; minOos?: number; controlShift?: number };
export const STUDY_DEFAULTS: Required<StudyOptions> = { horizon: 3, isShare: 0.6, minOos: 15, controlShift: 5 };
type LevelKind = "callWall" | "putWall" | "flip";
export const LEVEL_LABEL: Record<LevelKind, string> = { callWall: "Call wall", putWall: "Put wall", flip: "Gamma flip (scenario)" };
type Outcome = { touched: boolean; held: boolean | null };
export type Arm = { n: number; touched: number; touchShare: number | null; held: number; holdShare: number | null; holdCi: [number, number] | null };
export type LevelRow = { level: LevelKind; inSample: { level: Arm; control: Arm }; outOfSample: { level: Arm; control: Arm } };
export type Verdict = "insufficient history" | "no difference from control" | "difference out of sample";
export type LevelStudy = {
  version: typeof XGAMMA_PRIME_VERSION;
  snapshots: number; used: number; pending: number; split: string | null;
  rows: LevelRow[];
  regimeRange: { regime: Regime; n: number; medianRangePct: number | null }[];
  verdict: Verdict; verdictText: string; options: Required<StudyOptions>; label: string;
};

const dayOf = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(0, 10); // IST date of a bar

/** Touch and hold of one level over the bars after the snapshot (bars already restricted to the window). */
function outcome(level: number, spot: number, win: DayBar[]): Outcome {
  const from = level >= spot ? "below" : "above";
  for (const b of win) {
    if (b.h >= level && b.l <= level) {
      const held = from === "below" ? b.c < level : b.c > level;
      return { touched: true, held };
    }
  }
  return { touched: false, held: null };
}
function arm(xs: Outcome[]): Arm {
  const t = xs.filter((x) => x.touched), h = t.filter((x) => x.held).length;
  return { n: xs.length, touched: t.length, touchShare: xs.length ? t.length / xs.length : null, held: h, holdShare: t.length ? h / t.length : null, holdCi: t.length ? wilson(h, t.length) : null };
}

/** Causal study of recorded snapshots against later daily bars. */
export function levelStudy(snapshots: readonly LevelSnapshot[], bars: readonly DayBar[], options: StudyOptions = {}): LevelStudy {
  const o = { ...STUDY_DEFAULTS, ...options };
  if (!(Number.isInteger(o.horizon) && o.horizon >= 1 && o.horizon <= 20)) throw new Error("levelStudy: horizon must be 1…20");
  if (!(o.isShare >= 0.3 && o.isShare <= 0.9)) throw new Error("levelStudy: isShare must be within 0.3…0.9");
  if (!(Number.isInteger(o.minOos) && o.minOos >= 5)) throw new Error("levelStudy: minOos must be an integer ≥ 5");
  if (!(Number.isInteger(o.controlShift) && o.controlShift >= 1)) throw new Error("levelStudy: controlShift must be an integer ≥ 1");
  // One snapshot per date (the nearest expiry recorded that day), oldest first.
  const byDate = new Map<string, LevelSnapshot>();
  for (const s of [...snapshots].sort((a, b) => a.date.localeCompare(b.date) || a.expiry.localeCompare(b.expiry))) if (!byDate.has(s.date)) byDate.set(s.date, s);
  const snaps = [...byDate.values()];
  const days = bars.map((b) => ({ ...b, d: dayOf(b.t) }));
  type Ev = { s: LevelSnapshot; win: DayBar[]; i: number };
  const evs: Ev[] = [];
  let pending = 0;
  for (const [i, s] of snaps.entries()) {
    const k = days.findIndex((b) => b.d > s.date); // strictly after the snapshot's session
    if (k < 0 || k + o.horizon > days.length) { pending++; continue; }
    evs.push({ s, win: days.slice(k, k + o.horizon), i });
  }
  const splitAt = Math.floor(evs.length * o.isShare);
  const rows: LevelRow[] = (["callWall", "putWall", "flip"] as const).map((kind) => {
    const part = (from: number, to: number) => {
      const lv: Outcome[] = [], ct: Outcome[] = [];
      for (let j = from; j < to; j++) {
        const e = evs[j], L = e.s[kind];
        if (L === null) continue;
        lv.push(outcome(L, e.s.spot, e.win));
        // Control: the same signed distance from spot on another snapshot's window (shifted, wrapping within the part).
        const span = to - from;
        if (span < 2) continue;
        const c = evs[from + ((j - from + o.controlShift) % span)];
        ct.push(outcome(c.s.spot * (L / e.s.spot), c.s.spot, c.win));
      }
      return { level: arm(lv), control: arm(ct) };
    };
    return { level: kind, inSample: part(0, splitAt), outOfSample: part(splitAt, evs.length) };
  });
  const regimeRange = (["positive", "negative", "near-flip", "undefined"] as const).map((regime) => {
    const xs = evs.filter((e) => e.s.regime === regime).map((e) => ((e.win[0].h - e.win[0].l) / e.win[0].c) * 100).sort((a, b) => a - b);
    return { regime, n: xs.length, medianRangePct: xs.length ? (xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2) : null };
  });
  const enough = rows.some((r) => r.outOfSample.level.touched >= o.minOos && r.outOfSample.control.touched >= o.minOos);
  const differs = rows.filter((r) => {
    const a = r.outOfSample.level, b = r.outOfSample.control;
    return a.touched >= o.minOos && b.touched >= o.minOos && a.holdCi && b.holdCi && (a.holdCi[0] > b.holdCi[1] || b.holdCi[0] > a.holdCi[1]);
  });
  const verdict: Verdict = !enough ? "insufficient history" : differs.length ? "difference out of sample" : "no difference from control";
  const verdictText = verdict === "insufficient history"
    ? `Not enough recorded history: each level needs at least ${o.minOos} out-of-sample touches for it and for its control. No claim about level interaction is made.`
    : verdict === "no difference from control"
      ? "Out of sample, the hold rate at the modelled levels is not distinguishable from matched control levels. No claim about level interaction is made."
      : `Out of sample, the hold rate at ${differs.map((r) => LEVEL_LABEL[r.level].toLowerCase()).join(" and ")} differs from matched controls (95% intervals do not overlap). A historical association in this sample, not a forecast.`;
  return {
    version: XGAMMA_PRIME_VERSION, snapshots: snaps.length, used: evs.length, pending,
    split: evs.length ? `In-sample ${evs[0].s.date}…${evs[Math.max(0, splitAt - 1)].s.date}; out-of-sample ${evs[Math.min(evs.length - 1, splitAt)].s.date}…${evs[evs.length - 1].s.date}` : null,
    rows, regimeRange, verdict, verdictText, options: o,
    label: "Historical study of recorded model levels against later daily bars; not a forecast and not a statement about anyone's positions.",
  };
}
