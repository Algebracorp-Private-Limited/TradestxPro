import { getBars } from "@/lib/chart-data";
import { fail, json, userHandler } from "@/lib/api";
import { rateLimit } from "@/lib/intelligence/http";
import { router } from "@/lib/quant/router";
import { contentVersion } from "@/lib/quant/cache";
import { completedCount, type CandleDetection } from "@/lib/xchart-pro/pattern-markers";

/**
 * Candlestick pattern detections for the chart the user is viewing (Phase 4.1B.17).
 * GET ?symbol=<symbol>&tf=<timeframe> → { detections, evaluation, bars, asOf, disclaimer }
 *
 * The bars are loaded on the server from the same source as the chart (never sent by the client), and only bars
 * whose period has fully elapsed are analysed, so a forming candle is never a detection input. Detection runs in
 * the Python quant engine (TA-Lib's 61 detectors plus 11 TradestXPro detectors); 503 when it is not configured.
 */
const MIN_BARS = 30;
const MAX_BARS = 5000;

export const GET = userHandler(async ({ req, user }) => {
  const limited = await rateLimit("patterns", user.id);
  if (limited) return limited;
  const u = new URL(req.url);
  const symbol = u.searchParams.get("symbol") ?? "";
  const tf = u.searchParams.get("tf") ?? "1D";
  if (!symbol || symbol.length > 64 || tf.length > 4) return fail("Invalid symbol or timeframe.");
  let data;
  try {
    data = await getBars(symbol, tf, user.id);
  } catch {
    return fail("Market data source is unavailable right now.", 502);
  }
  if (!data) return fail("Unknown symbol or timeframe.", 404);
  const all = data.bars.slice(-MAX_BARS);
  const n = completedCount(all.map((b) => b.t), tf, Math.floor(Date.now() / 1000));
  const bars = all.slice(0, n);
  if (bars.length < MIN_BARS) return fail(`Pattern detection needs at least ${MIN_BARS} completed bars.`, 422);
  const series = { time: bars.map((b) => b.t), open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c) };
  const r = await router().engineOnly(
    "patterns.candlestick",
    (c) => c.candlestick({ data: series, confirmBars: 3, horizonBars: 5 }),
    { points: bars.length * 4 },
    { instrument: symbol, dataVersion: contentVersion(series), timeframe: tf, source: data.source.toLowerCase(), scope: `user:${user.id}`, freshness: tf.endsWith("m") || tf.endsWith("h") ? "intraday" : "eod" },
  );
  if (!r.available) return fail(r.reason, 503);
  const res = r.value.result as { detections: Record<string, unknown>[]; inSampleEvaluation: Record<string, unknown>; evaluationNote: string; disclaimer: string };
  const detections: CandleDetection[] = res.detections.map((d) => ({
    pattern: String(d.pattern),
    name: String(d.name),
    type: d.type as CandleDetection["type"],
    source: d.source as CandleDetection["source"],
    direction: d.direction as CandleDetection["direction"],
    breakout: (d.breakout ?? null) as CandleDetection["breakout"],
    time: Number(d.time),
    startTime: bars[Number(d.startBar)]?.t ?? Number(d.time),
    patternHigh: Number(d.patternHigh),
    patternLow: Number(d.patternLow),
    confirmation: String(d.confirmation),
    invalidation: String(d.invalidation),
    status: d.status as CandleDetection["status"],
  }));
  return json({
    ok: true,
    symbol,
    tf,
    source: data.source,
    bars: bars.length,
    asOf: bars[bars.length - 1].t,
    excludedFormingBars: all.length - bars.length,
    detections,
    evaluation: res.inSampleEvaluation,
    evaluationNote: res.evaluationNote,
    disclaimer: res.disclaimer,
    engine: { source: r.source, cached: r.cached ?? false, computedAt: r.computedAt ?? null },
  });
});
