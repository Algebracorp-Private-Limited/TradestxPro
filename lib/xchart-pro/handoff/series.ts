/**
 * Evaluating a send-to source on a bar series away from the chart (S.06): MarketScan, durable alerts and the research
 * archive run here on the stored end-of-day candles. It is the same consensus evaluator the chart uses; pattern
 * conditions use the detectors that run on bars alone (volume events, stop-run sweeps) with the default Auto Patterns
 * settings. Engine, OI and custom patterns are refused with the reason (`serverPatternReason`), never read as
 * "no pattern".
 */
import type { DataCapability } from "../contracts/market-data.ts";
import { evaluateConsensus, type ConsensusRun } from "../consensus/evaluate.ts";
import type { ConsensusSpec, DataContext } from "../consensus/spec.ts";
import { volumeEvents } from "../analytics/xvolume.ts";
import { stopRunSweeps } from "../liquidity/sweeps.ts";
import { browserGaps, browserWarmup, fromSweeps, fromVolume, type AutoDetection } from "../patterns/autodraw-run.ts";
import { AUTO_PATTERN_BY_ID } from "../patterns/autodraw.ts";
import { serverPatternReason, sourcePatternTypes } from "./source.ts";

export type SBar = { t: number; o: number; h: number; l: number; c: number; v: number };

/**
 * Detections of the bar-only detectors for the requested pattern types, as the chart computes them (same functions
 * and inputs as `use-auto-patterns`).
 */
export function barDetections(typeIds: readonly string[], done: readonly SBar[], chartSec: number | null): AutoDetection[] {
  const sel = new Set(typeIds), out: AutoDetection[] = [];
  if (typeIds.some((id) => id.startsWith("volume:")) && done.some((b) => b.v > 0)) out.push(...fromVolume(volumeEvents(done as SBar[]), done as SBar[]).filter((d) => sel.has(d.typeId)));
  if (typeIds.some((id) => id.startsWith("liquidity:")) && done.length > 30) out.push(...fromSweeps(stopRunSweeps(done as SBar[]).sweeps, done as SBar[]).filter((d) => sel.has(d.typeId)));
  return out.map((d) => ({ ...d, tfSec: chartSec ?? undefined }));
}

/** Why the source cannot run away from the chart, or null. */
export function offChartReason(spec: ConsensusSpec): string | null {
  for (const t of sourcePatternTypes(spec)) {
    const why = serverPatternReason(t);
    if (why) return `${AUTO_PATTERN_BY_ID[t]?.name ?? t}: ${why}.`;
  }
  return null;
}

/**
 * Runs a source (as its consensus rule) over completed bars. `barSec`: seconds per bar (86400 for end-of-day bars).
 * Every bar passed is treated as complete, so callers pass completed bars only.
 */
export function evaluateOnBars(spec: ConsensusSpec, bars: readonly SBar[], barSec: number | null, intraday = false): { ok: true; run: ConsensusRun } | { ok: false; reason: string } {
  const why = offChartReason(spec);
  if (why) return { ok: false, reason: why };
  const n = bars.length;
  const have = new Set<DataCapability>(["ohlcv"]);
  if (bars.some((b) => b.v > 0)) have.add("volume");
  const types = sourcePatternTypes(spec);
  const detections = types.length ? barDetections(types, bars, barSec) : [];
  const data: DataContext = {
    have, intraday,
    patterns: (typeId) => {
      const r = serverPatternReason(typeId);
      if (r) return `Unavailable: ${r}.`;
      if (AUTO_PATTERN_BY_ID[typeId]?.engine === "volume" && !have.has("volume")) return "Unavailable: this series has no volume.";
      return null;
    },
  };
  const from = (typeId: string) => {
    const e = AUTO_PATTERN_BY_ID[typeId]?.engine;
    const w = e ? browserWarmup(e, n, null) : 0;
    return w === null || w >= n ? Infinity : bars[w].t;
  };
  const unknownAt = (typeId: string) => {
    const e = AUTO_PATTERN_BY_ID[typeId]?.engine;
    return e ? browserGaps(e, bars, null) : undefined;
  };
  const run = evaluateConsensus(spec, { bars, completed: n, barSec, oi: null, data, patterns: types.length ? { detections, from, unknownAt } : null });
  return { ok: true, run };
}

/** End-of-day rows (`candles`) as series bars: the bar time is the session date at 00:00 UTC, as `lib/chart-data.ts` serves daily bars. */
export function eodBars(rows: readonly { d: string; o: number; h: number; l: number; c: number; v: number }[]): SBar[] {
  return rows.map((r) => ({ t: Date.parse(`${r.d}T00:00:00Z`) / 1000, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v }));
}
export const isoDay = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
