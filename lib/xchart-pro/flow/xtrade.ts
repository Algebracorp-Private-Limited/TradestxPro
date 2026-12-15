/**
 * Advanced XTrade classification (B.59), an original TradestXPro study built on the B.38 prints (identified trades,
 * optionally aggregated). Every print is described along independent dimensions; none of them identifies who traded.
 *
 *   size tier      against the previous `lookback` prints' sizes (past only, nearest rank): small < p50 ≤ medium <
 *                  p90 ≤ large < p99 ≤ very large. Needs `minHistory` earlier prints, else "warm-up".
 *   side           the tape's aggressor side (exchange flag or tick rule from B.37); unknown stays unknown.
 *   tick           price against the previous print: up, down or same.
 *   multi-price    an aggregated print whose fills span more than one price.
 *   burst          ≥ `burstMin` large-or-larger prints (this one included) within the previous `burstS` seconds.
 *   impact         post-trade: the last price at or before t1 + `horizonS`, minus the print price, in basis points,
 *                  signed by side (buy +, sell −; unsigned for unknown). Known only once a print at or after
 *                  t1 + `horizonS` exists; until then the print is "pending" (no future value is ever used early).
 *   outcome        signed impact ≥ `moveBps`: followed through; ≤ −`moveBps`: reversed; otherwise no material move.
 *                  Unknown-side prints only record whether price moved (never scored as follow-through).
 *
 * Tables by tier × side report count, volume, follow-through share with a Wilson 95% interval and median signed
 * impact, beside the same figures for all classified prints as a baseline. Gaps between prints longer than `gapS`
 * are listed as recording gaps. Snapshot intervals are refused: they are not trades.
 */
import { wilson } from "../analytics/forecast.ts";
import type { TradeSide } from "../contracts/market-data.ts";
import type { Print } from "./big-trades.ts";

export const XTRADE_VERSION = "xtrade-class-1";
export const XTRADE_LABEL = "Size, side, tick, clustering and post-trade outcome of identified trades; descriptive, never participant identity.";
export const TIERS = ["small", "medium", "large", "very large"] as const;
export type Tier = (typeof TIERS)[number];
export type Outcome = "followed through" | "reversed" | "no material move" | "moved, side unknown";

export type XTradeOptions = { lookback?: number; minHistory?: number; burstS?: number; burstMin?: number; horizonS?: number; moveBps?: number; gapS?: number; minCell?: number };
export const XTRADE_DEFAULTS: Required<XTradeOptions> = { lookback: 500, minHistory: 100, burstS: 10, burstMin: 3, horizonS: 30, moveBps: 2, gapS: 300, minCell: 10 };

export type Classified = {
  index: number; t0: number; t1: number; price: number; qty: number; side: TradeSide; fills: number;
  tier: Tier | "warm-up"; thresholds: { p50: number; p90: number; p99: number } | null;
  tick: "up" | "down" | "same" | null; multiPrice: boolean; burst: number; clustered: boolean;
  impactBps: number | null; outcome: Outcome | "pending";
};
export type Cell = {
  tier: Tier; side: "buy" | "sell" | "unknown"; n: number; volume: number; scored: number;
  follow: number; reverse: number; followShare: number | null; ci: [number, number] | null; medianImpactBps: number | null; hidden: boolean;
};
export type Gap = { from: number; to: number; seconds: number };
export type XTradeResult =
  | { status: "unavailable"; reason: string }
  | {
    status: "ok"; version: typeof XTRADE_VERSION; prints: Classified[]; table: Cell[];
    baseline: { scored: number; follow: number; followShare: number | null; ci: [number, number] | null; medianImpactBps: number | null };
    totals: { prints: number; warmup: number; pending: number; clustered: number; multiPrice: number; byTier: Record<Tier, number> };
    arrival: { minutes: number; largePerMin: number | null; allPerMin: number | null };
    gaps: Gap[]; options: Required<XTradeOptions>; label: string;
  };

const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
function lowerBound(a: number[], x: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; }
  return lo;
}
const rank = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const sideKey = (s: TradeSide): Cell["side"] => (s === "buy-aggressor" ? "buy" : s === "sell-aggressor" ? "sell" : "unknown");

function check(o: Required<XTradeOptions>) {
  if (!(Number.isInteger(o.lookback) && o.lookback >= 20 && o.lookback <= 5000)) throw new Error("xtrade: lookback must be an integer within 20…5000");
  if (!(Number.isInteger(o.minHistory) && o.minHistory >= 10 && o.minHistory <= o.lookback)) throw new Error("xtrade: minHistory must be within 10…lookback");
  if (!(o.burstS > 0 && Number.isInteger(o.burstMin) && o.burstMin >= 2)) throw new Error("xtrade: burstS must be positive and burstMin an integer ≥ 2");
  if (!(o.horizonS > 0 && o.moveBps >= 0 && o.gapS > 0)) throw new Error("xtrade: horizonS and gapS must be positive, moveBps ≥ 0");
  if (!(Number.isInteger(o.minCell) && o.minCell >= 1)) throw new Error("xtrade: minCell must be a positive integer");
}

/** Classifies prints (identified trades only). `kind` is the tape kind; snapshot intervals are refused. */
export function xtradeClassify(prints: readonly Print[], kind: "trade" | "interval", options: XTradeOptions = {}): XTradeResult {
  const o = { ...XTRADE_DEFAULTS, ...options };
  check(o);
  if (kind !== "trade") return { status: "unavailable", reason: "Trade classification needs individual trades. Snapshot intervals (a change in cumulative volume) are not trades and are never classified." };
  if (prints.length < o.minHistory + 1) return { status: "unavailable", reason: `Needs more than ${o.minHistory} prints (have ${prints.length}).` };
  for (let i = 1; i < prints.length; i++) if (prints[i].t0 < prints[i - 1].t0) throw new Error("xtrade: prints must be in time order");

  const n = prints.length, sorted: number[] = [], out: Classified[] = [];
  const bigTimes: number[] = []; // t1 of large-or-larger prints so far
  for (let i = 0; i < n; i++) {
    const p = prints[i];
    let tier: Classified["tier"] = "warm-up", thresholds: Classified["thresholds"] = null;
    if (sorted.length >= o.minHistory) {
      thresholds = { p50: rank(sorted, 0.5), p90: rank(sorted, 0.9), p99: rank(sorted, 0.99) };
      tier = p.qty >= thresholds.p99 ? "very large" : p.qty >= thresholds.p90 ? "large" : p.qty >= thresholds.p50 ? "medium" : "small";
    }
    sorted.splice(lowerBound(sorted, p.qty), 0, p.qty);
    if (i >= o.lookback) sorted.splice(lowerBound(sorted, prints[i - o.lookback].qty), 1);
    let burst = 0;
    if (tier === "large" || tier === "very large") {
      bigTimes.push(p.t1);
      for (let k = bigTimes.length - 1; k >= 0 && bigTimes[k] >= p.t1 - o.burstS - 1e-9; k--) burst++;
    }
    const prev = i ? prints[i - 1].price : undefined;
    out.push({
      index: i, t0: p.t0, t1: p.t1, price: p.price, qty: p.qty, side: p.side, fills: p.fills, tier, thresholds,
      tick: prev === undefined ? null : p.price > prev ? "up" : p.price < prev ? "down" : "same",
      multiPrice: p.fills > 1 && p.high > p.low, burst, clustered: burst >= o.burstMin, impactBps: null, outcome: "pending",
    });
  }
  // Post-trade outcome: two pointers over time; j = last print with t0 ≤ t1 + horizon.
  let j = 0;
  for (let i = 0; i < n; i++) {
    const c = out[i], end = c.t1 + o.horizonS;
    if (prints[n - 1].t0 < end) continue; // horizon not complete in the data: pending
    if (j < i) j = i;
    while (j + 1 < n && prints[j + 1].t0 <= end + 1e-9) j++;
    const raw = ((prints[j].price - c.price) / c.price) * 10_000;
    const sgn = c.side === "sell-aggressor" ? -1 : 1;
    c.impactBps = round(sgn * raw, 3);
    c.outcome = c.side === "unknown" ? (Math.abs(raw) >= o.moveBps ? "moved, side unknown" : "no material move") : c.impactBps >= o.moveBps ? "followed through" : c.impactBps <= -o.moveBps ? "reversed" : "no material move";
  }
  // Unknown-side prints have no direction to follow: count them in the tables but never score follow-through.
  const scoredOf = (xs: Classified[]) => xs.filter((x) => x.outcome !== "pending" && x.side !== "unknown");
  const table: Cell[] = [];
  for (const tier of TIERS) for (const side of ["buy", "sell", "unknown"] as const) {
    const xs = out.filter((x) => x.tier === tier && sideKey(x.side) === side);
    const sc = scoredOf(xs), follow = sc.filter((x) => x.outcome === "followed through").length;
    const hidden = sc.length < o.minCell;
    table.push({
      tier, side, n: xs.length, volume: xs.reduce((a, x) => a + x.qty, 0), scored: sc.length,
      follow, reverse: sc.filter((x) => x.outcome === "reversed").length,
      followShare: hidden ? null : round(follow / sc.length, 4), ci: hidden ? null : wilson(follow, sc.length),
      medianImpactBps: hidden ? null : median(sc.map((x) => x.impactBps!)), hidden,
    });
  }
  const all = scoredOf(out.filter((x) => x.tier !== "warm-up")), allFollow = all.filter((x) => x.outcome === "followed through").length;
  const gaps: Gap[] = [];
  for (let i = 1; i < n; i++) { const s = prints[i].t0 - prints[i - 1].t1; if (s > o.gapS) gaps.push({ from: prints[i - 1].t1, to: prints[i].t0, seconds: round(s, 3) }); }
  const active = Math.max(0, prints[n - 1].t1 - prints[0].t0 - gaps.reduce((a, g) => a + g.seconds, 0)) / 60;
  const byTier = Object.fromEntries(TIERS.map((t) => [t, out.filter((x) => x.tier === t).length])) as Record<Tier, number>;
  const judged = out.filter((x) => x.tier !== "warm-up").length;
  return {
    status: "ok", version: XTRADE_VERSION, prints: out, table,
    baseline: { scored: all.length, follow: allFollow, followShare: all.length ? round(allFollow / all.length, 4) : null, ci: all.length ? wilson(allFollow, all.length) : null, medianImpactBps: median(all.map((x) => x.impactBps!)) },
    totals: { prints: n, warmup: n - judged, pending: out.filter((x) => x.outcome === "pending").length, clustered: out.filter((x) => x.clustered).length, multiPrice: out.filter((x) => x.multiPrice).length, byTier },
    arrival: { minutes: round(active, 2), largePerMin: active > 0 ? round((byTier.large + byTier["very large"]) / active, 3) : null, allPerMin: active > 0 ? round(judged / active, 3) : null },
    gaps, options: o, label: XTRADE_LABEL,
  };
}
