/**
 * Pattern detections → chart markers (B.17). Pure functions: the detections come from the Python quant engine
 * (/api/charts/patterns); this module only filters, groups and places them. Nothing here detects patterns.
 */

export type PatternDirection = "bullish" | "bearish" | "neutral";
export type PatternType = "reversal" | "continuation" | "indecision";
export type PatternStatus = "pending" | "confirmed" | "invalidated" | "unconfirmed";

/** One candlestick detection as returned by the route (a subset of the engine's fields). */
export type CandleDetection = {
  pattern: string;
  name: string;
  type: PatternType;
  source: "talib" | "tradestxpro";
  direction: PatternDirection;
  breakout: "bullish" | "bearish" | null;
  time: number;
  startTime: number;
  patternHigh: number;
  patternLow: number;
  confirmation: string;
  invalidation: string;
  status: PatternStatus;
};

export const PATTERN_FILTERS = ["all", "bullish", "bearish", "reversal", "continuation", "indecision"] as const;
export type PatternFilter = (typeof PATTERN_FILTERS)[number];
export const FILTER_LABELS: Record<PatternFilter, string> = {
  all: "All candlestick patterns",
  bullish: "Bullish",
  bearish: "Bearish",
  reversal: "Reversal",
  continuation: "Continuation",
  indecision: "Indecision",
};

export function filterDetections(d: readonly CandleDetection[], f: PatternFilter): CandleDetection[] {
  if (f === "all") return [...d];
  if (f === "bullish" || f === "bearish") return d.filter((x) => x.direction === f);
  return d.filter((x) => x.type === f);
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
export function toMarkers(dets: readonly CandleDetection[], times: readonly number[], colors: MarkerColors): PatternMarker[] {
  const at = new Map<number, number>();
  times.forEach((t, i) => at.set(t, i));
  const groups = new Map<string, { index: number; side: "above" | "below"; items: CandleDetection[] }>();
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
export function summarize(dets: readonly CandleDetection[]) {
  const by = (k: keyof CandleDetection, v: string) => dets.filter((d) => d[k] === v).length;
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
