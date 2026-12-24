// Chart-pattern evidence for market-scan candidates from the Python quant engine (4.1A.1.5).
// Engine-only: when the engine is off or failing the scan is unchanged and the result says why.
// Patterns are reported at the bar their last swing was confirmed (no look-ahead); only recent ones that
// are still forming or have confirmed are attached, as supporting evidence, never as a signal on their own.
import type { CalcRouter } from "../../quant/router.ts";
import { contentVersion } from "../../quant/cache.ts";
import type { Bar } from "../market-data/data.ts";

export type PatternEvidence =
  | { available: true; source: "python-quant-engine"; lookbackBars: number; recent: { pattern: string; direction: string; status: string; date: string; confirmationLevel: unknown; invalidationLevel: unknown; target: unknown }[]; note: string }
  | { available: false; reason: string };

/** A daily bar is stamped with its date; an intraday bar with its time. */
const stamp = (bars: Bar[], i: number) => {
  const iso = new Date(bars[i].t * 1000).toISOString();
  return bars.length > 1 && bars[1].t - bars[0].t < 86400 ? iso.slice(0, 16) + "Z" : iso.slice(0, 10);
};

type Detection = { pattern: string; direction: string; status: string; detectedAt: number; confirmationLevel: unknown; invalidationLevel: unknown; target: unknown };

/** `instrument` (e.g. "NSE:TCS") lets the result be cached for that instrument and bar set (daily EOD data,
 *  public): a rerun of the scan on unchanged bars reuses it instead of calling the engine again. The data
 *  version hashes every bar's OHLCV and time, so a corrected candle anywhere in the series is a new key. */
/** `statuses`: the detection states kept (the scan keeps forming and confirmed; XI.06 also shows failed ones). */
export async function patternEvidence(router: CalcRouter, bars: Bar[], lookbackBars = 20, instrument?: string, statuses: readonly string[] = ["forming", "confirmed"]): Promise<PatternEvidence> {
  if (bars.length < 60) return { available: false, reason: "fewer than 60 daily bars" };
  const data = { time: bars.map((b) => b.t), open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c), volume: bars.map((b) => b.v) };
  const cacheAs = instrument ? { instrument, dataVersion: contentVersion(data), timeframe: "1D", source: "eod", scope: "public" as const, freshness: "eod" as const } : undefined;
  const r = await router.engineOnly("patterns.chart", (c) => c.chartPatterns({ data }), {}, cacheAs);
  if (!r.available) return r;
  const n = bars.length;
  const recent = (r.value.result.detections as Detection[])
    .filter((d) => d.detectedAt >= n - lookbackBars && statuses.includes(d.status))
    .slice(-5)
    .map((d) => ({ pattern: d.pattern, direction: d.direction, status: d.status, date: stamp(bars, d.detectedAt), confirmationLevel: d.confirmationLevel, invalidationLevel: d.invalidationLevel, target: d.target }));
  return { available: true, source: "python-quant-engine", lookbackBars, recent, note: "Rule-based chart patterns confirmed in the last trading weeks; supporting evidence only, not a trade signal." };
}
