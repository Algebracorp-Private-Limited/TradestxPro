/**
 * Multi-instrument alignment (XA.04, moved here for XA.06c): daily series are matched on identical bar times, and no
 * cross-instrument number is produced when a series is stale or the common history is too short. Pure; used by the
 * comparison panel and by the XMatrix and XRotation engines.
 */
import type { Bar } from "./envelope.ts";

/** Same minimum as the workspace analyses (lib/xchart-suite/workspaces.ts MIN_BARS). */
export const ALIGN_MIN_BARS = 60;

export type SeriesIn = { symbol: string; bars: readonly Bar[] };
export type AlignmentReport = {
  /** Bar times present in every series. */
  common: number;
  firstCommon: number | null;
  lastCommon: number | null;
  series: { symbol: string; bars: number; first: number | null; last: number | null; stale: boolean; behindBars: number; missingInCommonRange: number }[];
  /** Simple price returns over the last N common bars, only when no series is stale. */
  returns: { window: number; values: { symbol: string; pct: number | null }[] }[];
  ok: boolean;
  reasons: string[];
};
export const RETURN_WINDOWS = [20, 60, 120] as const;

/**
 * Aligns daily series on identical bar times. A series is stale when its last bar is older than the newest last bar
 * across the series; then no cross-instrument number is reported (only the alignment table).
 */
export function alignSeries(input: readonly SeriesIn[], minBars = ALIGN_MIN_BARS): AlignmentReport {
  const reasons: string[] = [];
  const sets = input.map((s) => new Set(s.bars.map((b) => b.t)));
  const lastMax = Math.max(...input.map((s) => s.bars[s.bars.length - 1]?.t ?? -Infinity));
  const common = input.length ? [...sets[0]].filter((t) => sets.every((x) => x.has(t))).sort((a, b) => a - b) : [];
  const firstCommon = common[0] ?? null, lastCommon = common[common.length - 1] ?? null;
  const series = input.map((s, i) => {
    const last = s.bars[s.bars.length - 1]?.t ?? null;
    const behindBars = last === null ? 0 : input.reduce((n, o, j) => (j === i ? n : Math.max(n, o.bars.filter((b) => b.t > last).length)), 0);
    const inRange = firstCommon === null ? 0 : s.bars.filter((b) => b.t >= firstCommon && b.t <= (lastCommon ?? 0)).length;
    return { symbol: s.symbol, bars: s.bars.length, first: s.bars[0]?.t ?? null, last, stale: last === null || last < lastMax, behindBars, missingInCommonRange: inRange - common.length };
  });
  for (const s of series) {
    if (s.bars === 0) reasons.push(`${s.symbol}: no price history`);
    else if (s.stale) reasons.push(`${s.symbol}: last bar is ${s.behindBars} bar(s) behind the newest series`);
  }
  if (common.length < minBars) reasons.push(`Only ${common.length} common bars; at least ${minBars} are needed`);
  const ok = input.length >= 2 && reasons.length === 0;
  const byTime = input.map((s) => new Map(s.bars.map((b) => [b.t, b.c])));
  const returns = RETURN_WINDOWS.map((w) => ({
    window: w,
    values: input.map((s, i) => {
      if (!ok || common.length <= w) return { symbol: s.symbol, pct: null };
      const a = byTime[i].get(common[common.length - 1 - w])!, b = byTime[i].get(common[common.length - 1])!;
      return { symbol: s.symbol, pct: a > 0 ? Math.round((b / a - 1) * 1e4) / 100 : null };
    }),
  }));
  return { common: common.length, firstCommon, lastCommon, series, returns, ok, reasons };
}


/** Closes on the common bar times only (oldest first), one array per input series, plus the times. */
export function alignedCloses(input: readonly SeriesIn[]): { times: number[]; closes: number[][] } {
  const sets = input.map((s) => new Set(s.bars.map((b) => b.t)));
  const times = input.length ? [...sets[0]].filter((t) => sets.every((x) => x.has(t))).sort((a, b) => a - b) : [];
  const maps = input.map((s) => new Map(s.bars.map((b) => [b.t, b.c])));
  return { times, closes: maps.map((m) => times.map((t) => m.get(t)!)) };
}
