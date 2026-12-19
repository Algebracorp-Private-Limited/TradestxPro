/**
 * XChart Explain: the deterministic facts behind the explanation shown under the chart for an NSE stock or index —
 * recent movement, the trend reading of the existing regime engine (through the equity setup engine), the entry, stop
 * and targets of that engine when it has a setup, and historical-volatility price ranges.
 *
 * Price ranges: close × exp(±z·σ·√h), with σ the standard deviation of the last `lookback` daily log returns. They
 * describe how far prices have typically moved, not where they will go. Each range carries its own back-test: over the
 * history, the share of past h-day windows whose closing price ended inside the range built the same way from data
 * available at the start of the window (causal). That observed coverage is shown next to the nominal level, so a range
 * that has been too narrow says so. It is not a probability of profit.
 */

import { provenance } from "../intelligence/core/freshness.ts";
import type { Provenance } from "../intelligence/core/types.ts";
import { completedCount } from "./pattern-markers.ts";

export type XBar = { t: number; o: number; h: number; l: number; c: number; v: number };

export type Movement = {
  close: number;
  date: string;
  changes: { label: string; bars: number; pct: number | null }[];
  range52w: { high: number; low: number; positionPct: number } | null;
};

export type PriceRange = {
  horizonDays: number;
  /** Nominal central coverage of the normal approximation (0.68 or 0.9). */
  level: number;
  low: number;
  high: number;
  /** Past windows whose close ended inside the range built at their start; null when history is too short. */
  coverage: { inside: number; windows: number; pct: number } | null;
};

export const RANGE_LOOKBACK = 60;
export const RANGE_HORIZONS = [5, 20] as const;
export const RANGE_LEVELS = [0.68, 0.9] as const;
const Z: Record<number, number> = { 0.68: 0.9945, 0.9: 1.6449 };

const r2 = (v: number) => Math.round(v * 100) / 100;
const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

/** Percentage changes over 1, 5, 20, 60 and 250 sessions, and the position in the 52-week (250-session) range. */
export function movement(bars: readonly XBar[]): Movement | null {
  const n = bars.length;
  if (!n) return null;
  const c = bars[n - 1].c;
  const ch = (k: number) => (n > k && bars[n - 1 - k].c > 0 ? r2((c / bars[n - 1 - k].c - 1) * 100) : null);
  const w = bars.slice(-250);
  const hi = Math.max(...w.map((b) => b.h)), lo = Math.min(...w.map((b) => b.l));
  return {
    close: r2(c), date: day(bars[n - 1].t),
    changes: [["1 session", 1], ["1 week", 5], ["1 month", 20], ["3 months", 60], ["1 year", 250]].map(([label, k]) => ({ label: label as string, bars: k as number, pct: ch(k as number) })),
    range52w: n >= 250 && hi > lo ? { high: r2(hi), low: r2(lo), positionPct: r2(((c - lo) / (hi - lo)) * 100) } : null,
  };
}

/** Standard deviation of daily log returns over closes[i-lookback..i] (lookback returns), or null. */
function sigmaAt(closes: readonly number[], i: number, lookback: number): number | null {
  if (i < lookback) return null;
  let s = 0, s2 = 0, m = 0;
  for (let k = i - lookback + 1; k <= i; k++) {
    if (!(closes[k] > 0 && closes[k - 1] > 0)) return null;
    const r = Math.log(closes[k] / closes[k - 1]);
    s += r; s2 += r * r; m++;
  }
  const mean = s / m, v = s2 / m - mean * mean;
  return v > 0 ? Math.sqrt((v * m) / (m - 1)) : null;
}

/** Historical-volatility ranges at the last bar, each with its causal back-tested coverage. */
export function priceRanges(bars: readonly XBar[], lookback = RANGE_LOOKBACK, horizons: readonly number[] = RANGE_HORIZONS, levels: readonly number[] = RANGE_LEVELS): PriceRange[] {
  const n = bars.length, closes = bars.map((b) => b.c);
  const sig = sigmaAt(closes, n - 1, lookback);
  if (sig === null) return [];
  const out: PriceRange[] = [];
  for (const h of horizons) {
    for (const lv of levels) {
      const z = Z[lv];
      if (z === undefined) continue;
      const w = z * sig * Math.sqrt(h);
      let inside = 0, windows = 0;
      for (let i = lookback; i + h < n; i++) {
        const s = sigmaAt(closes, i, lookback);
        if (s === null) continue;
        const ww = z * s * Math.sqrt(h), end = closes[i + h];
        windows++;
        if (end >= closes[i] * Math.exp(-ww) && end <= closes[i] * Math.exp(ww)) inside++;
      }
      out.push({
        horizonDays: h, level: lv, low: r2(closes[n - 1] * Math.exp(-w)), high: r2(closes[n - 1] * Math.exp(w)),
        coverage: windows >= 50 ? { inside, windows, pct: r2((inside / windows) * 100) } : null,
      });
    }
  }
  return out;
}

export const RANGE_NOTE = "Historical-volatility ranges: how far the price has typically moved over the horizon, from the last 60 daily returns. Not a forecast and not a probability of profit; the observed coverage shows how often past ranges built this way held.";

/**
 * Completed daily sessions only (the chart's cutoff: a session's candle counts from the next UTC day), with provenance
 * re-derived from the last kept bar, so the as-of date and freshness describe the bars actually used.
 */
export function completedDaily(raw: { value: XBar[]; provenance: Provenance }, nowSec = Math.floor(Date.now() / 1000), now = new Date(nowSec * 1000)): { bars: XBar[]; provenance: Provenance } {
  const bars = raw.value.slice(0, completedCount(raw.value.map((x) => x.t), "1D", nowSec));
  if (bars.length === raw.value.length) return { bars, provenance: raw.provenance };
  const last = bars.length ? new Date(bars[bars.length - 1].t * 1000).toISOString().slice(0, 10) : null;
  return {
    bars,
    provenance: provenance({
      source: raw.provenance.source, kind: "eod-file", exchangeTime: last, entitlement: raw.provenance.entitlement, now,
      missing: bars.length ? [] : ["daily bars"], invalid: bars.some((x) => !(x.l <= Math.min(x.o, x.c) && x.h >= Math.max(x.o, x.c))),
    }),
  };
}
