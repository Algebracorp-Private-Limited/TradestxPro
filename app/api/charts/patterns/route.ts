import { getBars } from "@/lib/chart-data";
import { fail, json, userHandler } from "@/lib/api";
import { rateLimit } from "@/lib/intelligence/http";
import { router } from "@/lib/quant/router";
import { contentVersion } from "@/lib/quant/cache";
import { barsAsOf, completedCount, normalizeChartDetection, type PatternDetection } from "@/lib/xchart-pro/pattern-markers";

/**
 * Pattern detections for the chart the user is viewing: candlestick patterns (Phase 4.1B.17) or chart, harmonic and
 * market-structure patterns (4.1B.18).
 * GET ?symbol=<symbol>&tf=<timeframe>[&kind=candles|chart][&asOf=<unix seconds>] → { detections, bars, asOf, disclaimer, ... }
 *
 * `asOf` (bar replay, B.27) analyses only bars that open at or before that time, so a replayed chart never sees a
 * detection, breakout or invalidation that needed a later bar.
 *
 * The bars are loaded on the server from the same source as the chart (never sent by the client), and only bars
 * whose period has fully elapsed are analysed, so a forming candle is never a detection input. Detection runs in
 * the Python quant engine (72 candlestick detectors; 41 chart, harmonic and structure types); 503 when it is not
 * configured. Chart patterns are reported at the bar their last swing was confirmed, never earlier.
 */
const MIN_BARS = 30;
const MAX_BARS = 5000;

export const GET = userHandler(async ({ req, user }) => {
  const limited = await rateLimit("patterns", user.id);
  if (limited) return limited;
  const u = new URL(req.url);
  const symbol = u.searchParams.get("symbol") ?? "";
  const tf = u.searchParams.get("tf") ?? "1D";
  const kind = u.searchParams.get("kind") ?? "candles";
  if (kind !== "candles" && kind !== "chart") return fail("Invalid kind.");
  if (!symbol || symbol.length > 64 || tf.length > 4) return fail("Invalid symbol or timeframe.");
  let data;
  try {
    data = await getBars(symbol, tf, user.id);
  } catch {
    return fail("Market data source is unavailable right now.", 502);
  }
  if (!data) return fail("Unknown symbol or timeframe.", 404);
  const upTo = barsAsOf(data.bars, u.searchParams.get("asOf"));
  if (!upTo) return fail("Invalid asOf.");
  const all = upTo.slice(-MAX_BARS);
  const n = completedCount(all.map((b) => b.t), tf, Math.floor(Date.now() / 1000));
  const bars = all.slice(0, n);
  if (bars.length < MIN_BARS) return fail(`Pattern detection needs at least ${MIN_BARS} completed bars.`, 422);
  const series = { time: bars.map((b) => b.t), open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c) };
  const cacheAs = { instrument: symbol, dataVersion: contentVersion(series), timeframe: tf, source: data.source.toLowerCase(), scope: `user:${user.id}` as const, freshness: tf.endsWith("m") || tf.endsWith("h") ? ("intraday" as const) : ("eod" as const) };
  const common = { ok: true, kind, symbol, tf, source: data.source, bars: bars.length, asOf: bars[bars.length - 1].t, excludedFormingBars: all.length - bars.length };
  if (kind === "chart") {
    const volume = bars.every((b) => Number.isFinite(b.v)) ? bars.map((b) => b.v) : undefined;
    const r = await router().engineOnly("patterns.chart", (c) => c.chartPatterns({ data: { ...series, ...(volume ? { volume } : {}) }, swingBars: 3, tolerancePct: 3, minDepthPct: 5, minSwingPct: 2 }), { points: bars.length * 5 }, cacheAs);
    if (!r.available) return fail(r.reason, 503);
    const res = r.value.result as unknown as { detections: Record<string, unknown>[]; method: Record<string, unknown>; disclaimer: string };
    const detections = res.detections.map((d) => normalizeChartDetection(d, series.time)).filter((d): d is PatternDetection => d !== null);
    return json({
      ...common,
      detections,
      method: res.method,
      evaluationNote: "Levels are the engine's rule-based levels at detection; targets are measured-move or ratio projections, not forecasts.",
      disclaimer: res.disclaimer,
      engine: { source: r.source, cached: r.cached ?? false, computedAt: r.computedAt ?? null },
    });
  }
  const r = await router().engineOnly("patterns.candlestick", (c) => c.candlestick({ data: series, confirmBars: 3, horizonBars: 5 }), { points: bars.length * 4 }, cacheAs);
  if (!r.available) return fail(r.reason, 503);
  const res = r.value.result as { detections: Record<string, unknown>[]; inSampleEvaluation: Record<string, unknown>; evaluationNote: string; disclaimer: string };
  const detections: PatternDetection[] = res.detections.map((d) => ({
    pattern: String(d.pattern),
    name: String(d.name),
    type: d.type as PatternDetection["type"],
    source: d.source as PatternDetection["source"],
    direction: d.direction as PatternDetection["direction"],
    breakout: (d.breakout ?? null) as PatternDetection["breakout"],
    time: Number(d.time),
    startTime: bars[Number(d.startBar)]?.t ?? Number(d.time),
    patternHigh: Number(d.patternHigh),
    patternLow: Number(d.patternLow),
    confirmation: String(d.confirmation),
    invalidation: String(d.invalidation),
    status: d.status as PatternDetection["status"],
  }));
  return json({
    ...common,
    detections,
    evaluation: res.inSampleEvaluation,
    evaluationNote: res.evaluationNote,
    disclaimer: res.disclaimer,
    engine: { source: r.source, cached: r.cached ?? false, computedAt: r.computedAt ?? null },
  });
});
