/**
 * XRotation (XA.06c): relative strength and momentum of compared instruments against the main one, with trails.
 *
 * Uses the shared rotation maths (lib/ta/rotation.ts, original formulas): strength is the instrument's return minus
 * the benchmark's over the long window; momentum is the short-window excess return minus the long-window excess
 * scaled to the short window. Each instrument's trail is its point at each of the last `trail` completed common bars,
 * computed only from closes up to that bar. Data must be aligned and fresh, as in XMatrix. A reading of the past, not
 * a forecast.
 */
import { ROTATION_STATES, rotationPoint, rotationState, type RotationState } from "../../ta/rotation.ts";
import { alignSeries, alignedCloses } from "./align.ts";
import { day, empty, meta, num, type ModuleInput, type ModuleOutput, type Observation } from "./envelope.ts";

export const XROTATION_VERSION = "xrotation-1";
export const XR_DEFAULTS = { long: 60, short: 20, trail: 10 };
export type XRParams = typeof XR_DEFAULTS;

const LIMITATIONS = [
  "Strength and momentum describe the past windows against the main instrument; a state can change at the next bar and is not a forecast.",
  "Formulas are this platform's own (excess return and its change of pace), documented in the method; they are not a third-party rotation chart.",
  "Only bar times present in every series are used; nothing is computed when a series is stale.",
];

export function runXRotation(input: ModuleInput, params: Partial<XRParams> = {}): ModuleOutput {
  const o = { ...XR_DEFAULTS, ...params };
  const long = Math.max(10, Math.round(o.long)), short = Math.max(2, Math.min(Math.round(o.short), long - 1)), trail = Math.max(1, Math.min(Math.round(o.trail), 60));
  const p = { long, short, trail };
  const method = `Against ${input.instrument} (the benchmark): strength = the instrument's ${long}-bar return minus the benchmark's, in points; momentum = the ${short}-bar excess return minus the ${long}-bar excess × ${short}/${long}. States: strength above 0 and momentum above 0 = Strong, gaining; strength above 0, momentum below = Strong, fading; strength below 0, momentum above = Weak, gaining; both below = Weak, fading. Trails: the point at each of the last ${trail} common bars, each from closes up to that bar only.`;
  const base = (v: "insufficient" | "unavailable", extra: string[] = []) => meta(input, "XRotation", XROTATION_VERSION, method, p, v, [...LIMITATIONS, ...extra]);
  if (input.bars.length < long + trail + 1) return empty(base("insufficient"), "insufficient", `${input.bars.length} completed bars; this needs at least ${long + trail + 1}.`);
  if (input.timeframe !== "1D") return empty(base("unavailable", ["XRotation uses daily bars."]), "unavailable", "XRotation uses daily bars: switch the timeframe to 1D.");
  const others = (input.compare ?? []).filter((c) => c.symbol !== input.instrument);
  if (!others.length) return empty(base("unavailable", ["No compared instrument."]), "unavailable", "Add the instruments to rotate (for example sector indices) in Comparison.");
  const series = [{ symbol: input.instrument, bars: input.bars }, ...others.map((c) => ({ symbol: c.symbol, bars: c.bars }))];
  const al = alignSeries(series, long + trail + 1);
  if (!al.ok) return empty(base("insufficient", al.reasons), "insufficient", `No rotation is shown: ${al.reasons.join("; ")}.`);
  const { times, closes } = alignedCloses(series);
  const last = times.length - 1;
  const label = (s: string) => s.replace(/^(NSE|NSEIDX|BSE|BSEIDX|NFO|DELTA):/, "");
  const rows: { sym: string; pt: { strength: number; momentum: number }; state: RotationState; trail: { t: number; x: number; y: number }[]; prev: RotationState | null }[] = [];
  const observations: Observation[] = [];
  others.forEach((c, k) => {
    const a = closes[k + 1], b = closes[0];
    const tr: { t: number; x: number; y: number }[] = [];
    let prevState: RotationState | null = null;
    for (let i = last - trail + 1; i <= last; i++) {
      const pt = rotationPoint(a, b, i, long, short);
      if (!pt) continue;
      tr.push({ t: times[i], x: pt.strength, y: pt.momentum });
      const st = rotationState(pt.strength, pt.momentum);
      if (st && prevState && st !== prevState) observations.push({ t: times[i], state: st, text: `${label(c.symbol)} moved from ${prevState} to ${st} (strength ${num(pt.strength, 1)}, momentum ${num(pt.momentum, 1)}).` });
      prevState = st;
    }
    const pt = rotationPoint(a, b, last, long, short);
    const st = pt ? rotationState(pt.strength, pt.momentum) : null;
    if (pt && st) rows.push({ sym: c.symbol, pt, state: st, trail: tr, prev: tr.length > 1 ? rotationState(tr[0].x, tr[0].y) : null });
  });
  observations.sort((x, y) => x.t - y.t);
  const m = meta(input, "XRotation", XROTATION_VERSION, method, p, "historical-only", LIMITATIONS);
  const by = (s: RotationState) => rows.filter((r) => r.state === s).map((r) => label(r.sym));
  const headline = rows.length
    ? `Against ${label(input.instrument)} at ${day(times[last])}: ${ROTATION_STATES.map((s) => (by(s).length ? `${s}: ${by(s).join(", ")}` : null)).filter(Boolean).join("; ")}.`
    : "No compared instrument had enough aligned history for a reading.";
  return {
    meta: m, status: rows.length ? "ok" : "insufficient", headline,
    metrics: ROTATION_STATES.map((s) => ({ label: s, value: String(by(s).length), note: by(s).join(", ") || undefined })),
    tables: [{
      title: `Rotation against ${label(input.instrument)}`,
      head: ["Instrument", "State", `Strength (${long})`, `Momentum (${short})`, `${trail} bars ago`, "Trail (strength, momentum)"],
      rows: [...rows].sort((x, y) => y.pt.strength - x.pt.strength).map((r) => [label(r.sym), r.state, num(r.pt.strength, 2), num(r.pt.momentum, 2), r.prev ?? "—", r.trail.map((q) => `${num(q.x, 1)},${num(q.y, 1)}`).join(" → ")]),
      note: "Points: percentage points against the benchmark. The trail runs oldest to newest.",
    }],
    chart: {
      kind: "scatter", title: `Strength vs momentum against ${label(input.instrument)}`, xLabel: `Strength (${long}-bar excess return, points)`, yLabel: `Momentum (${short}-bar change of pace, points)`,
      series: rows.map((r) => ({ label: label(r.sym), points: r.trail })),
    },
    observations, drawings: [],
  };
}
