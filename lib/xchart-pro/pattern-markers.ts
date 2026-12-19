/**
 * Pattern detections → chart markers (B.17 candlesticks, B.18 chart, harmonic and market-structure patterns). Pure
 * functions: the detections come from the Python quant engine (/api/charts/patterns); this module only normalises,
 * filters, groups and places them. Nothing here detects patterns.
 */

export type PatternDirection = "bullish" | "bearish" | "neutral";
export type PatternType = "reversal" | "continuation" | "indecision" | "chart" | "harmonic" | "structure" | "elliott";
export type PatternStatus = "pending" | "confirmed" | "invalidated" | "unconfirmed" | "forming" | "expired";
export type PatternKind = "candles" | "chart";
export type PatternPoint = { time: number; price: number; label: string };

/** One detection as returned by the route (a subset of the engine's fields). */
export type PatternDetection = {
  pattern: string;
  name: string;
  type: PatternType;
  source: "talib" | "tradestxpro";
  direction: PatternDirection;
  breakout: "bullish" | "bearish" | null;
  /** Bar on which the detection is known (candlestick: the last bar; chart: the bar the last swing was confirmed). */
  time: number;
  startTime: number;
  patternHigh: number;
  patternLow: number;
  confirmation: string;
  invalidation: string;
  status: PatternStatus;
  /** Chart patterns: the swing points, gaps or breaks the pattern is built from. */
  points?: PatternPoint[];
  target?: number | null;
  ratios?: Record<string, number>;
  /**
   * Two-sided chart patterns (rectangles, symmetrical triangles): the opening time of the bar whose breakout set the
   * direction, or null while it is unresolved or unknown. Absent for patterns whose direction is known at detection.
   */
  directionKnownAt?: number | null;
  /** Bars from formation start to detection, on the series the engine analysed. */
  durationBars?: number;
  /** Opening time of the bar on which the engine decided the status (confirmed, invalidated or expired). */
  statusTime?: number;
  /** Chart patterns: the engine's numeric levels at detection (S.03 draws them). */
  levels?: { confirmation?: number | { bullish: number; bearish: number }; invalidation?: number };
};
/** B.17 name, kept for compatibility. */
export type CandleDetection = PatternDetection;

export const PATTERN_FILTERS = ["all", "bullish", "bearish", "reversal", "continuation", "indecision"] as const;
export const CHART_FILTERS = ["all", "bullish", "bearish", "chart", "harmonic", "structure", "elliott"] as const;
export type PatternFilter = (typeof PATTERN_FILTERS)[number] | (typeof CHART_FILTERS)[number];
export const FILTERS_BY_KIND: Record<PatternKind, readonly PatternFilter[]> = { candles: PATTERN_FILTERS, chart: CHART_FILTERS };
export const FILTER_LABELS: Record<PatternFilter, string> = {
  all: "All",
  bullish: "Bullish",
  bearish: "Bearish",
  reversal: "Reversal",
  continuation: "Continuation",
  indecision: "Indecision",
  chart: "Chart patterns",
  harmonic: "Harmonic patterns",
  structure: "Market structure",
  elliott: "Elliott impulse candidates",
};

export function filterDetections(d: readonly PatternDetection[], f: PatternFilter): PatternDetection[] {
  if (f === "all") return [...d];
  if (f === "bullish" || f === "bearish") return d.filter((x) => x.direction === f);
  return d.filter((x) => x.type === f);
}

const fmt = (v: number) => (Math.abs(v) >= 1000 ? v.toFixed(1) : v.toPrecision(5).replace(/\.?0+$/, ""));
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Engine chart-pattern detection (bar indices) → route shape (times). Unknown bars are dropped (null result). */
export function normalizeChartDetection(d: Record<string, unknown>, times: readonly number[]): PatternDetection | null {
  const at = (i: unknown) => (typeof i === "number" && i >= 0 && i < times.length ? times[i] : null);
  const t = at(d.detectedAt);
  const f = d.formation as { startBar?: number } | undefined;
  if (t === null) return null;
  const raw = (d.points as { bar: number; price: number; type: string }[] | undefined) ?? [];
  const points = raw.map((p) => ({ time: at(p.bar), price: p.price, label: p.type })).filter((p): p is PatternPoint => p.time !== null);
  const prices = points.map((p) => p.price);
  const conf = d.confirmationLevel, inv = d.invalidationLevel, tgt = d.target;
  const family = (d.family as string) ?? "chart";
  const direction = (d.direction as PatternDirection) ?? "neutral";
  const confirmation = typeof conf === "number"
    ? `A close ${direction === "bearish" ? "below" : "above"} ${fmt(conf)} (level when detected)`
    : conf && typeof conf === "object"
      ? `A close above ${fmt((conf as { bullish: number }).bullish)} or below ${fmt((conf as { bearish: number }).bearish)}; the side that breaks first gives the direction`
      : "None";
  const invalidation = typeof inv === "number" ? `A close ${direction === "bearish" ? "above" : "below"} ${fmt(inv)}` : "None until a side breaks";
  return {
    pattern: String(d.pattern),
    name: title(String(d.pattern)),
    type: (family === "harmonic" || family === "structure" || family === "elliott" ? family : "chart") as PatternType,
    source: "tradestxpro",
    direction,
    breakout: null,
    time: t,
    startTime: at(f?.startBar) ?? points[0]?.time ?? t,
    patternHigh: prices.length ? Math.max(...prices) : NaN,
    patternLow: prices.length ? Math.min(...prices) : NaN,
    confirmation,
    invalidation,
    status: d.status as PatternStatus,
    points,
    target: typeof tgt === "number" ? tgt : null,
    ...(d.ratios ? { ratios: d.ratios as Record<string, number> } : {}),
    ...(d.bidirectional === true ? { directionKnownAt: direction === "neutral" ? null : at(d.statusBar) } : {}),
    ...(typeof f?.startBar === "number" && typeof d.detectedAt === "number" ? { durationBars: d.detectedAt - f.startBar + 1 } : {}),
    ...(at(d.statusBar) !== null ? { statusTime: at(d.statusBar) as number } : {}),
    ...(typeof conf === "number" || (conf && typeof conf === "object") || typeof inv === "number"
      ? { levels: { ...(typeof conf === "number" || (conf && typeof conf === "object") ? { confirmation: conf as number | { bullish: number; bearish: number } } : {}), ...(typeof inv === "number" ? { invalidation: inv } : {}) } }
      : {}),
  };
}

/** A chart-pattern detection as an ordinary polyline drawing (user-initiated "Draw"; undoable like any drawing). */
export function toPolylineSpec(d: PatternDetection, color: string) {
  const pts = (d.points ?? []).map((p) => ({ time: p.time, price: p.price }));
  if (pts.length < 2) return null;
  return { type: pts.length >= 3 ? "polyline" : "trendline", points: pts, style: { color, lineWidth: 1.5 }, text: `${d.name} · ${d.direction} · ${d.status}` };
}

/** Seconds per bar for the chart timeframes; unknown timeframes return null (no forming-bar check possible). */
const TF_SECONDS: Record<string, number> = { "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "2h": 7200, "4h": 14400, "1D": 86400, "1W": 604800, "1M": 31 * 86400 };
export function tfSeconds(tf: string): number | null {
  return TF_SECONDS[tf] ?? null;
}

/**
 * Number of leading bars whose period has fully elapsed at `now` (unix seconds). A bar is used only once its whole
 * period is over, so a forming candle (e.g. a live quote merged into today's bar) never feeds detection. For a daily
 * bar this is conservative: a session's bar is used from the next calendar day.
 */
export function completedCount(times: readonly number[], tf: string, now: number): number {
  const s = tfSeconds(tf);
  let n = times.length;
  if (s === null) return n;
  while (n > 0 && times[n - 1] + s > now) n--;
  return n;
}

/** Short marker text: initials of the pattern name, at most three letters ("Three White Soldiers" → "TWS"). */
export function abbreviate(name: string): string {
  const words = name.replace(/\(.*?\)/g, " ").split(/[^A-Za-z0-9]+/).filter(Boolean);
  const s = words.map((w) => (/^\d/.test(w) ? w[0] : w[0].toUpperCase())).join("");
  return s.slice(0, 3) || "?";
}

export type PatternMarker = { index: number; text: string; color: string; position: "above" | "below"; title: string };
export type MarkerColors = { bullish: string; bearish: string; neutral: string };

export const MAX_MARKERS = 300;

/**
 * Markers at each detection's last bar: bullish below the bar, bearish and neutral above. Several detections on the
 * same bar and side share one marker ("E+2"), so markers never stack on top of each other. Only the most recent
 * MAX_MARKERS bars that carry a detection are kept.
 */
export function toMarkers(dets: readonly PatternDetection[], times: readonly number[], colors: MarkerColors): PatternMarker[] {
  const at = new Map<number, number>();
  times.forEach((t, i) => at.set(t, i));
  const groups = new Map<string, { index: number; side: "above" | "below"; items: PatternDetection[] }>();
  for (const d of dets) {
    const index = at.get(d.time);
    if (index === undefined) continue;
    const side = d.direction === "bullish" ? "below" : "above";
    const key = `${index}:${side}`;
    const g = groups.get(key) ?? { index, side, items: [] };
    g.items.push(d);
    groups.set(key, g);
  }
  const out = [...groups.values()]
    .sort((a, b) => a.index - b.index)
    .map((g): PatternMarker => {
      const first = g.items[0];
      const dirs = new Set(g.items.map((x) => x.direction));
      const color = dirs.size > 1 ? colors.neutral : colors[first.direction];
      return {
        index: g.index,
        position: g.side,
        color,
        text: abbreviate(first.name) + (g.items.length > 1 ? `+${g.items.length - 1}` : ""),
        title: g.items.map((x) => `${x.name} (${x.direction}, ${x.status})`).join("; "),
      };
    });
  return out.slice(-MAX_MARKERS);
}

/** Counts by direction and type, for the panel header. */
export function summarize(dets: readonly PatternDetection[]) {
  const by = (k: keyof PatternDetection, v: string) => dets.filter((d) => d[k] === v).length;
  return {
    total: dets.length,
    bullish: by("direction", "bullish"),
    bearish: by("direction", "bearish"),
    neutral: by("direction", "neutral"),
    confirmed: by("status", "confirmed"),
    invalidated: by("status", "invalidated"),
    patterns: new Set(dets.map((d) => d.pattern)).size,
  };
}

/**
 * Bar replay (B.27): parses the `asOf` query value (unix seconds) and keeps only bars opening at or before it.
 * Returns null for an invalid value; the bars unchanged when no value is given.
 */
export function barsAsOf<B extends { t: number }>(bars: readonly B[], raw: string | null): readonly B[] | null {
  if (raw === null) return bars;
  const asOf = Number(raw);
  if (!(Number.isInteger(asOf) && asOf > 0)) return null;
  return bars.filter((b) => b.t <= asOf);
}
