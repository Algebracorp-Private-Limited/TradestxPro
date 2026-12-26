/**
 * XWave (XA.06): rule-based wave counts on confirmed swings, with a forming / confirmed / invalidated lifecycle.
 *
 * Swings: the causal pivots of lib/xchart-pro/analytics/core.ts (a pivot at bar i is known at bar i + k), reduced to
 * an alternating zigzag; an opposite swing smaller than `minSwing`·ATR is ignored as noise. The engine walks the bars
 * once, in time order, and only ever reads bars up to the one it is processing, so a count never uses a future bar
 * and nothing already recorded is rewritten: an invalidated count stays in the history with the bar that broke it.
 *
 * Counts, each anchored on the latest swing (the same three hard rules as the Python engine's impulse candidate,
 * services/quant-engine/app/patterns/chart_ext.py):
 *   waves 1–3   four swings: wave 2 stays within wave 1, wave 3 goes beyond wave 1 — wave 4 is forming;
 *               invalidated if price enters wave 1's territory (the wave-1 end) before the next swing;
 *   waves 1–4   five swings, as above and wave 4 has not entered wave 1's territory — wave 5 is forming;
 *               invalidated by the same overlap, or, when wave 3 is shorter than wave 1, by wave 5 growing longer
 *               than wave 3 (wave 3 would become the shortest);
 *   impulse     six swings satisfying all rules (2 within 1, 3 not the shortest, 4 not overlapping 1, new extremes):
 *               confirmed when the sixth swing is confirmed;
 *   A-B-C       three swings after a confirmed impulse, against it: B does not pass the impulse end, C passes A.
 * Alternatives are ranked by how many classic guidelines they meet (wave 2 retracing 38.2–78.6% of wave 1, wave 3 at
 * least 1.618 × wave 1, wave 4 retracing 23.6–50% of wave 3, alternation of the two corrections, wave 5 between
 * 0.618 and 1.618 × wave 1). The rank is a count of guidelines, not a probability; several counts can be valid.
 */
import { atrAt, autoLabel, autoLine, pivots, type Pivot } from "../../xchart-pro/analytics/core.ts";
import { wilson } from "../../xchart-pro/analytics/forecast.ts";
import { FINANCIAL_COLORS } from "../../xchart-pro/tokens.ts";
import { ci, day, empty, meta, num, pct, type ModuleInput, type ModuleOutput, type Observation } from "./envelope.ts";

export const XWAVE_VERSION = "xwave-1";
export const XW_DEFAULTS = { pivot: 3, atr: 14, minSwing: 1.5 };
export type XWParams = typeof XW_DEFAULTS;
export const XW_MIN_BARS = 60;

export type CountKind = "waves-1-3" | "waves-1-4" | "impulse" | "abc";
export const COUNT_LABEL: Record<CountKind, string> = { "waves-1-3": "Waves 1–3, wave 4 forming", "waves-1-4": "Waves 1–4, wave 5 forming", impulse: "Five-wave impulse", abc: "A-B-C correction" };
export type CountState = "forming" | "confirmed" | "invalidated" | "superseded";
export type WaveCount = {
  id: string; kind: CountKind; bull: boolean; swings: Pivot[]; knownAt: number;
  state: CountState; endedAt: number | null; reason: string;
  /** Price that invalidates a forming count (null when the count is complete). */
  invalidation: number | null; maxWave5: number | null;
  guidelines: { met: string[]; missed: string[] };
};

/** The three hard rules (and new extremes) for six swings e0..e5; true per rule. */
export function impulseRules(e: readonly number[], bull: boolean) {
  const sg = bull ? 1 : -1;
  const w1 = Math.abs(e[1] - e[0]), w3 = Math.abs(e[3] - e[2]), w5 = Math.abs(e[5] - e[4]);
  return {
    wave2WithinWave1: sg * (e[2] - e[0]) > 0,
    wave3NotShortest: w3 >= Math.min(w1, w5),
    wave4NoOverlap: sg * (e[4] - e[1]) > 0,
    newExtremes: sg * (e[3] - e[1]) > 0 && sg * (e[5] - e[3]) > 0,
  };
}

function guidelines(e: readonly number[], kind: CountKind): { met: string[]; missed: string[] } {
  const met: string[] = [], missed: string[] = [];
  const g = (ok: boolean, label: string) => (ok ? met : missed).push(label);
  if (kind === "abc") {
    // e = [impulse end, A, B, C]
    const a = Math.abs(e[1] - e[0]), b = Math.abs(e[2] - e[1]), c = Math.abs(e[3] - e[2]);
    if (a > 0) { g(b / a >= 0.382 && b / a <= 0.786, "B retraces 38.2–78.6% of A"); g(c / a >= 0.618 && c / a <= 1.618, "C is 0.618–1.618 × A"); }
    return { met, missed };
  }
  const w1 = Math.abs(e[1] - e[0]);
  if (e.length >= 3 && w1 > 0) { const r2 = Math.abs(e[2] - e[1]) / w1; g(r2 >= 0.382 && r2 <= 0.786, "wave 2 retraces 38.2–78.6% of wave 1"); }
  if (e.length >= 4 && w1 > 0) g(Math.abs(e[3] - e[2]) >= 1.618 * w1, "wave 3 is at least 1.618 × wave 1");
  if (e.length >= 5) {
    const w3 = Math.abs(e[3] - e[2]), r4 = w3 > 0 ? Math.abs(e[4] - e[3]) / w3 : 0, r2 = w1 > 0 ? Math.abs(e[2] - e[1]) / w1 : 0;
    g(r4 >= 0.236 && r4 <= 0.5, "wave 4 retraces 23.6–50% of wave 3");
    g(Math.abs(r2 - r4) >= 0.1, "waves 2 and 4 alternate in depth");
  }
  if (e.length >= 6 && w1 > 0) { const r5 = Math.abs(e[5] - e[4]) / w1; g(r5 >= 0.618 && r5 <= 1.618, "wave 5 is 0.618–1.618 × wave 1"); }
  return { met, missed };
}

/** Every count recorded while walking bars 0..asOf, in the order they were recorded. */
export function xwaveCounts(bars: ModuleInput["bars"], asOf: number, o: XWParams = XW_DEFAULTS): WaveCount[] {
  const piv = pivots(bars, asOf, o.pivot).sort((x, y) => x.confirmedAt - y.confirmedAt || x.i - y.i);
  const byBar = new Map<number, Pivot[]>();
  for (const p of piv) byBar.set(p.confirmedAt, [...(byBar.get(p.confirmedAt) ?? []), p]);
  const zig: Pivot[] = [], all: WaveCount[] = [];
  let active: WaveCount[] = [], lastImpulse: WaveCount | null = null;
  const end = (c: WaveCount, state: CountState, i: number, reason: string) => { c.state = state; c.endedAt = i; c.reason = reason; };
  for (let i = 0; i <= asOf; i++) {
    // 1. Forming counts are checked against this completed bar before any swing it confirms.
    for (const c of active) {
      if (c.state !== "forming" || c.invalidation === null) continue;
      const broke = c.bull ? bars[i].l < c.invalidation : bars[i].h > c.invalidation;
      const tooLong = c.maxWave5 !== null && (c.bull ? bars[i].h > c.maxWave5 : bars[i].l < c.maxWave5);
      if (broke) end(c, "invalidated", i, `price entered wave 1's territory (${num(c.invalidation)})`);
      else if (tooLong) end(c, "invalidated", i, `wave 5 grew longer than wave 3 (beyond ${num(c.maxWave5!)}), so wave 3 would be the shortest`);
    }
    active = active.filter((c) => c.state === "forming");
    // 2. Swings confirmed at this bar.
    let changed = false;
    for (const p of byBar.get(i) ?? []) {
      const last = zig[zig.length - 1];
      if (last && last.kind === p.kind) {
        if (p.kind === "high" ? p.price > last.price : p.price < last.price) { zig[zig.length - 1] = p; changed = true; }
      } else if (!last || Math.abs(p.price - last.price) >= o.minSwing * atrAt(bars, i, o.atr)) { zig.push(p); changed = true; }
    }
    if (!changed) continue;
    // A changed latest swing replaces counts anchored on the old one, except complete ones.
    for (const c of active) end(c, "superseded", i, "the latest swing changed before the count resolved");
    active = [];
    const add = (kind: CountKind, sw: Pivot[], bull: boolean, invalidation: number | null, maxWave5: number | null, state: CountState = "forming") => {
      const c: WaveCount = { id: `${kind}-${sw[0].i}-${sw[sw.length - 1].i}`, kind, bull, swings: sw, knownAt: i, state, endedAt: state === "forming" ? null : i, reason: state !== "confirmed" ? "" : kind === "abc" ? "C passed the end of A without B passing the impulse end" : "all rules hold at the sixth swing", invalidation, maxWave5, guidelines: guidelines(sw.map((s) => s.price), kind) };
      if (all.some((x) => x.id === c.id && x.knownAt === i)) return null;
      all.push(c);
      if (state === "forming") active.push(c);
      return c;
    };
    const n = zig.length;
    if (n >= 6) {
      const q = zig.slice(-6), bull = q[0].kind === "low", r = impulseRules(q.map((s) => s.price), bull);
      if (Object.values(r).every(Boolean)) {
        lastImpulse = add("impulse", q, bull, null, null, "confirmed") ?? lastImpulse;
        // The forming 1–4 count this completes is confirmed, not merely superseded.
        const key = q.slice(0, 5).map((x) => x.i).join(",");
        for (const c of all) if (c.kind === "waves-1-4" && c.endedAt === i && c.state === "superseded" && c.swings.map((x) => x.i).join(",") === key) { c.state = "confirmed"; c.reason = "completed as a five-wave impulse"; }
      }
    }
    if (n >= 5) {
      const q = zig.slice(-5), e = q.map((s) => s.price), bull = q[0].kind === "low", sg = bull ? 1 : -1;
      if (sg * (e[2] - e[0]) > 0 && sg * (e[3] - e[1]) > 0 && sg * (e[4] - e[1]) > 0) {
        const w1 = Math.abs(e[1] - e[0]), w3 = Math.abs(e[3] - e[2]);
        add("waves-1-4", q, bull, e[1], w3 < w1 ? e[4] + sg * w3 : null);
      }
    }
    if (n >= 4) {
      const q = zig.slice(-4), e = q.map((s) => s.price), bull = q[0].kind === "low", sg = bull ? 1 : -1;
      if (sg * (e[2] - e[0]) > 0 && sg * (e[3] - e[1]) > 0) add("waves-1-3", q, bull, e[1], null);
    }
    if (lastImpulse && n >= 3) {
      const at = zig.findIndex((s) => s.i === lastImpulse!.swings[5].i);
      if (at >= 0 && n - 1 - at === 3) {
        const [p5, a, b, c] = zig.slice(at, at + 4), sg = lastImpulse.bull ? 1 : -1;
        if (sg * (p5.price - b.price) > 0 && sg * (a.price - c.price) > 0) add("abc", [p5, a, b, c], !lastImpulse.bull, null, null, "confirmed");
      }
    }
  }
  return all;
}

export type XWStats = { formed: number; confirmed: number; invalidated: number; superseded: number; open: number; share: number | null; ci: [number, number] | null };
/** How forming "waves 1–4" counts ended: completed as an impulse, invalidated, or superseded by another swing. */
export function xwaveStats(counts: readonly WaveCount[]): XWStats {
  const f = counts.filter((c) => c.kind === "waves-1-4");
  const impulses = new Set(counts.filter((c) => c.kind === "impulse").map((c) => c.swings.slice(0, 5).map((s) => s.i).join(",")));
  const confirmed = f.filter((c) => c.state === "confirmed" || impulses.has(c.swings.map((s) => s.i).join(","))).length;
  const invalidated = f.filter((c) => c.state === "invalidated").length, open = f.filter((c) => c.state === "forming").length;
  const decided = confirmed + invalidated;
  return { formed: f.length, confirmed, invalidated, superseded: f.length - confirmed - invalidated - open, open, share: decided ? confirmed / decided : null, ci: decided ? wilson(confirmed, decided) : null };
}

/** Headline when no count is open: what happened to the most recent one. */
function recentEnd(counts: readonly WaveCount[], bars: ModuleInput["bars"]): string {
  const last = [...counts].filter((c) => c.endedAt !== null).sort((a, b) => b.endedAt! - a.endedAt!)[0];
  if (!last) return "No rule-valid count yet: the confirmed swings do not satisfy the wave rules.";
  return `No count is open now. The latest, ${COUNT_LABEL[last.kind].toLowerCase()} (${last.bull ? "rising" : "falling"}), was ${last.state} on ${day(bars[last.endedAt!].t)}${last.reason ? `: ${last.reason}` : ""}.`;
}

const LIMITATIONS = [
  "Wave counting is interpretive: this is one rule-based reading of confirmed swings, and other valid counts exist.",
  "Swings are known only a few bars after they occur (the pivot strength), so every count appears late; nothing is redrawn afterwards.",
  "The ranking of alternatives counts classic guidelines met; it is not a probability.",
  "Swings smaller than the minimum (in ATR) are ignored, so a different setting gives a different count.",
  "Diagonals, triangles and complex corrections (W-X-Y) are not counted.",
];

export function runXWave(input: ModuleInput, params: Partial<XWParams> = {}): ModuleOutput {
  const o = { ...XW_DEFAULTS, ...params };
  const bars = input.bars, n = bars.length;
  const method = "Impulse and correction counts on confirmed zigzag swings, checked against the hard wave rules on each completed bar and ranked by classic guidelines.";
  if (n < XW_MIN_BARS) return empty(meta(input, "XWave", XWAVE_VERSION, method, o, "insufficient", LIMITATIONS), "insufficient", `${n} completed bars; XWave needs at least ${XW_MIN_BARS}.`);
  const asOf = n - 1;
  const counts = xwaveCounts(bars, asOf, o);
  const st = xwaveStats(counts);
  const m = meta(input, "XWave", XWAVE_VERSION, method, o, st.confirmed + st.invalidated >= 10 ? "validated" : "insufficient", LIMITATIONS);
  const lastKnown = counts.length ? Math.max(...counts.map((c) => c.knownAt)) : -1;
  const current = counts.filter((c) => c.state === "forming" || (c.knownAt === lastKnown && c.state === "confirmed" && (c.kind === "impulse" || c.kind === "abc")))
    .sort((a, b) => b.guidelines.met.length / Math.max(1, b.guidelines.met.length + b.guidelines.missed.length) - a.guidelines.met.length / Math.max(1, a.guidelines.met.length + a.guidelines.missed.length) || b.swings.length - a.swings.length);
  const top = current[0];
  const dir = (c: WaveCount) => (c.bull ? "rising" : "falling");
  const headline = top
    ? `${COUNT_LABEL[top.kind]} (${dir(top)}), ${top.state}${top.invalidation !== null ? `; invalid below ${num(top.invalidation)}`.replace("below", top.bull ? "below" : "above") : ""}. ${top.guidelines.met.length} of ${top.guidelines.met.length + top.guidelines.missed.length} guidelines met.`
    : recentEnd(counts, bars);
  const metrics = [
    { label: "Counts at the latest swing", value: String(current.length), note: current.length > 1 ? "alternatives are listed below; more than one can be valid" : undefined },
    { label: "Forming 1–4 counts that completed", value: `${pct(st.share)} of ${st.confirmed + st.invalidated} decided`, note: `95% interval ${ci(st.ci)}; ${st.superseded} superseded, ${st.open} open` },
    { label: "Invalidated counts kept in history", value: String(counts.filter((c) => c.state === "invalidated").length) },
    { label: "Impulses confirmed", value: String(new Set(counts.filter((c) => c.kind === "impulse").map((c) => c.swings.slice(0, 5).map((x) => x.i).join(","))).size) },
  ];
  const fmtSw = (c: WaveCount) => c.swings.map((s, k) => `${c.kind === "abc" ? ["5", "A", "B", "C"][k] : k}: ${num(s.price)} (${day(bars[s.i].t)})`).join(" · ");
  const tables = [{
    title: "Counts at the latest swing", head: ["Count", "State", "Swings", "Guidelines met"],
    rows: current.map((c) => [`${COUNT_LABEL[c.kind]} (${dir(c)})`, c.state, fmtSw(c), `${c.guidelines.met.length}/${c.guidelines.met.length + c.guidelines.missed.length}${c.guidelines.missed.length ? ` — missed: ${c.guidelines.missed.join("; ")}` : ""}`]),
    note: "Ranked by the share of guidelines met; a count of guidelines, not a probability.",
  }];
  const observations: Observation[] = [];
  for (const c of counts.slice(-40)) {
    observations.push({ t: bars[c.knownAt].t, state: c.kind === "impulse" || c.kind === "abc" ? "confirmed" : "forming", text: `${COUNT_LABEL[c.kind]} (${dir(c)})` });
    if (c.endedAt !== null && c.state !== "confirmed") observations.push({ t: bars[c.endedAt].t, state: c.state, text: `${COUNT_LABEL[c.kind]}: ${c.reason}` });
  }
  observations.sort((a, b) => a.t - b.t);
  // Neutral annotation colour: brand colours never carry analytical meaning (XA.02).
  const colour = FINANCIAL_COLORS.neutral;
  const drawings = top ? [
    ...top.swings.slice(1).map((s, k) => autoLine("trendline", bars, top.swings[k].i, top.swings[k].price, s.i, s.price, colour, "", false)),
    ...top.swings.map((s, k) => autoLabel(bars, s.i, s.price, colour, top.kind === "abc" ? ["5", "A", "B", "C"][k] : String(k))),
  ] : [];
  return { meta: m, status: "ok", headline, metrics, tables, observations: observations.slice(-30), drawings };
}
