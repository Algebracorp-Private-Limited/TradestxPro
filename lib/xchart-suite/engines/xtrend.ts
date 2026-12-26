/**
 * XTrend (XA.06): multi-timeframe trend from independent evidence groups, on the chart's own bars.
 *
 * Reuses the deterministic multi-timeframe engine (lib/intelligence/xi/mtf.ts: analyzeFrame, groupVote,
 * combineProfile, qualify). That module is pure (no AI, broker, database or network); XTrend calls only its
 * deterministic functions and never the AI layer or any recommendation.
 *
 * Frames: the chart's timeframe is the execution frame; the confirmation and higher frames are built from the same
 * bars by calendar or clock buckets (week and month for daily bars; 15 minutes, 1 hour and the session day for
 * intraday bars). The bucket still in progress is always dropped, so a higher frame only uses periods that have
 * closed. Each group (trend, momentum, volume, structure, alignment of the higher frames) casts one vote; volatility
 * and statistical readings are context and never vote. A direction is reported only when enough groups agree and few
 * oppose; otherwise the outcome is neutral, which is a valid result, not a failure.
 */
import { analyzeFrame, combineProfile, MIN_GROUPS, MIN_SUPPORTING, MAX_OPPOSING, type FrameResult, type Profile, type Timeframe } from "../../intelligence/xi/mtf.ts";
import { day, empty, meta, type Bar, type ModuleInput, type ModuleOutput, type Observation } from "./envelope.ts";

export const XTREND_VERSION = "xtrend-1";
export const XT_DEFAULTS = { history: 20, window: 1000 };
export type XTParams = typeof XT_DEFAULTS;
export const XT_MIN_BARS = 60;
const IST = 19_800;

type Bucket = (t: number) => string;
const ist = (t: number) => new Date((t + IST) * 1000);
const weekKey: Bucket = (t) => { const d = ist(t); const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7))); return mon.toISOString().slice(0, 10); };
const monthKey: Bucket = (t) => ist(t).toISOString().slice(0, 7);
const dayKey: Bucket = (t) => ist(t).toISOString().slice(0, 10);
const minutesKey = (m: number): Bucket => (t) => `${dayKey(t)}|${Math.floor(((t + IST) % 86400) / (m * 60))}`;

/** Consecutive bars with the same bucket key form one higher-frame bar; the last (in-progress) bucket is dropped. */
export function aggregate(bars: readonly Bar[], key: Bucket): (Bar & { v: number })[] {
  const out: (Bar & { v: number })[] = [];
  let k: string | null = null;
  for (const b of bars) {
    const kk = key(b.t);
    const cur = out[out.length - 1];
    if (kk === k && cur) { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v ?? 0; }
    else { out.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? 0 }); k = kk; }
  }
  out.pop();
  return out;
}

type Ladder = { exec: Timeframe; frames: { tf: Timeframe; key: Bucket; role: "confirmation" | "higher" }[] };
/** Confirmation and higher frames for a chart timeframe; null for timeframes without a defined ladder. */
export function ladder(tf: string): Ladder | null {
  const m = /^(\d+)m$/.exec(tf);
  if (m) {
    const n = Number(m[1]);
    if (n <= 5) return { exec: tf as Timeframe, frames: [{ tf: "15m", key: minutesKey(15), role: "confirmation" }, { tf: "1h", key: minutesKey(60), role: "higher" }] };
    if (n <= 30) return { exec: tf as Timeframe, frames: [{ tf: "1h", key: minutesKey(60), role: "confirmation" }, { tf: "1D", key: dayKey, role: "higher" }] };
    return null;
  }
  if (tf === "1h" || tf === "60m") return { exec: "1h", frames: [{ tf: "1D", key: dayKey, role: "confirmation" }, { tf: "1W", key: weekKey, role: "higher" }] };
  if (tf === "1D") return { exec: "1D", frames: [{ tf: "1W", key: weekKey, role: "confirmation" }, { tf: "1M", key: monthKey, role: "higher" }] };
  if (tf === "1W") return { exec: "1W", frames: [{ tf: "1M", key: monthKey, role: "confirmation" }] };
  return null;
}

export type XTState = { at: number; status: string; direction: string | null; supporting: string[]; opposing: string[]; evaluated: number; summary: string };

/** The qualification at the last bar of `bars` (all completed). */
export function trendAt(all: readonly Bar[], tf: string, window = XT_DEFAULTS.window) {
  // The evidence engine expects a volume on every bar; a missing volume is 0 (its volume readings then say so).
  const bars = (all.length > window ? all.slice(all.length - window) : all).map((b) => ({ ...b, v: b.v ?? 0 }));
  const L = ladder(tf);
  const exec = L?.exec ?? (tf as Timeframe);
  const frames: FrameResult[] = [];
  const a = analyzeFrame(bars, exec);
  frames.push({ tf: exec, role: "execution", source: "chart", analysis: "insufficient" in a ? null : a, unavailable: "insufficient" in a ? a.insufficient : null });
  for (const f of L?.frames ?? []) {
    const hb = aggregate(bars, f.key);
    const r = hb.length ? analyzeFrame(hb, f.tf) : { tf: f.tf, insufficient: "no completed periods" };
    frames.push({ tf: f.tf, role: f.role, source: "chart bars, aggregated", analysis: "insufficient" in r ? null : r, unavailable: "insufficient" in r ? r.insufficient : null });
  }
  const profile: Profile = { horizon: "swing", label: `Chart ${tf}`, frames: frames.map((f) => ({ tf: f.tf, role: f.role })), fundamentals: false, note: "Frames built from the chart's bars." };
  return combineProfile(profile, frames, []);
}

const LIMITATIONS = [
  "A count of agreeing independent groups, not a probability or a forecast; a neutral outcome means the evidence does not agree.",
  "Higher frames are built from the chart's own bars, so a short history leaves them with too few periods to read.",
  "Derivatives, breadth and pattern groups need data this chart does not carry, so they are not evaluated here.",
  "Readings use completed bars only; the period still in progress on a higher frame is excluded.",
  "Each reading uses at most the most recent 1,000 completed bars of the chart (the window parameter), so very long averages warm up inside that window.",
];

export function runXTrend(input: ModuleInput, params: Partial<XTParams> = {}): ModuleOutput {
  const o = { ...XT_DEFAULTS, ...params };
  const bars = input.bars, n = bars.length;
  const method = `Independent evidence groups on the execution frame plus the alignment of higher frames (lib/intelligence/xi/mtf.ts); qualified when at least ${MIN_GROUPS} groups are evaluated, ${MIN_SUPPORTING} agree and at most ${MAX_OPPOSING} opposes.`;
  if (n < XT_MIN_BARS) return empty(meta(input, "XTrend", XTREND_VERSION, method, o, "insufficient", LIMITATIONS), "insufficient", `${n} completed bars; XTrend needs at least ${XT_MIN_BARS}.`);
  const r = trendAt(bars, input.timeframe, o.window);
  const q = r.qualification;
  const m = meta(input, "XTrend", XTREND_VERSION, method, o, "historical-only", ladder(input.timeframe) ? LIMITATIONS : [...LIMITATIONS, `No higher-frame ladder is defined for ${input.timeframe}; only the execution frame is read.`]);
  const outcome = q.status === "qualified" ? q.direction! : q.status === "insufficient" ? "insufficient evidence" : "neutral";
  const headline = q.status === "qualified" ? q.summary : q.status === "insufficient" ? q.summary : `Neutral: ${q.unmet[0] ?? "the groups do not agree"}`;
  const metrics = [
    { label: "Outcome", value: outcome },
    { label: "Groups evaluated", value: String(q.evaluated), note: `at least ${MIN_GROUPS} are needed` },
    ...(["bullish", "bearish", "neutral"] as const).map((lean) => ({ label: `${lean[0].toUpperCase()}${lean.slice(1)} groups`, value: r.votes.filter((v) => v.directional && v.lean === lean).map((v) => v.label).join(", ") || "—" })),
  ];
  const tables = [
    {
      title: "Evidence groups (one vote each)", head: ["Group", "Frame", "Lean", "Why"],
      rows: r.votes.map((v) => [v.label, v.tf ?? "higher frames", v.lean ?? "—", `${v.note}${v.supporting.length ? ` For: ${v.supporting.slice(0, 3).join("; ")}.` : ""}${v.contradicting.length ? ` Against: ${v.contradicting.slice(0, 3).join("; ")}.` : ""}`]),
      note: "Volatility and statistical groups are context and never vote.",
    },
    {
      title: "Frames", head: ["Frame", "Role", "Completed bars", "Status"],
      rows: r.frames.map((f) => [f.tf, f.role, f.analysis ? String(f.analysis.bars) : "—", f.analysis ? `read at the period starting ${day(f.analysis.asOf)}` : f.unavailable ?? "unavailable"]),
    },
  ];
  // History: the outcome at each of the last `history` bars, recorded when it changes (each uses bars up to that bar).
  const observations: Observation[] = [];
  let prev = "";
  for (let i = Math.max(XT_MIN_BARS, n - o.history); i <= n; i++) {
    const qi = i === n ? q : trendAt(bars.slice(0, i), input.timeframe, o.window).qualification;
    const out = qi.status === "qualified" ? qi.direction! : qi.status === "insufficient" ? "insufficient" : "neutral";
    if (out !== prev) observations.push({ t: bars[i - 1].t, state: out, text: qi.summary });
    prev = out;
  }
  return { meta: m, status: "ok", headline, metrics, tables, observations, drawings: [] };
}
