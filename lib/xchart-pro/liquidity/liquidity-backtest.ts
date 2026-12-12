/**
 * Liquidity event study (B.48). What the mid price did after each kind of order-book event in a depth recording,
 * against what it did after every snapshot (the unconditional baseline).
 *
 * Inputs: depth snapshots (and optionally quote snapshots) of one instrument, as B.41 `analyzeOrderBook` takes them.
 * Events are B.41's own outputs, used as they are:
 *  - touch changes at the best bid and ask (`bid:added`, `ask:cleared-with-trading`, …), at the snapshot that showed them;
 *  - large displayed levels withdrawn before price reached them, at `removedAt`;
 *  - refill episodes at the best price, at `knownAt` (the snapshot where their conditions were first met);
 *  - book imbalance buckets, using FIXED thresholds (not quantiles of the sample, which would use later data).
 *
 * For each event and horizon H (seconds) the study reads the first snapshot at or after t + H, in the same unbroken
 * segment (no gap longer than `maxGapS`, and at most H + `maxGapS` later). It reports:
 *  - mid change in basis points (mean, median, share up and share down with Wilson intervals);
 *  - the same after crossing the spread both ways, for a hypothetical long (buy at the ask, sell at the later bid)
 *    and short (sell at the bid, buy back at the later ask), which shows whether a move covers the spread;
 *  - the excess of the mean mid change over the baseline.
 * Events closer together than H within one group are skipped (de-clustered), so overlapping windows are not counted
 * twice; the intervals still assume independent events, which nearby events may not be.
 *
 * Fills at the displayed touch assume the displayed size was available; fees and impact are not included. Results
 * are observed frequencies in this recording, not probabilities or forecasts, and say nothing about who traded.
 */
import type { DepthSnapshot, QuoteEvent } from "../contracts/market-data.ts";
import { wilson } from "../../intelligence/backtest/stats.ts";
import { analyzeOrderBook, type OrderBookOptions, type OrderBookAnalysis } from "./orderbook.ts";

export const LIQUIDITY_BACKTEST_VERSION = "xliquidity-backtest-1";
export const DEFAULT_HORIZONS = [5, 15, 60];
/** Fixed imbalance buckets over [−1, 1]: (bid − ask) / (bid + ask) displayed size. */
export const IMBALANCE_BUCKETS: { id: string; label: string; lo: number; hi: number }[] = [
  { id: "ask-heavy", label: "≤ −0.6 (ask-heavy)", lo: -Infinity, hi: -0.6 },
  { id: "ask-leaning", label: "−0.6 to −0.2", lo: -0.6, hi: -0.2 },
  { id: "balanced", label: "−0.2 to 0.2", lo: -0.2, hi: 0.2 },
  { id: "bid-leaning", label: "0.2 to 0.6", lo: 0.2, hi: 0.6 },
  { id: "bid-heavy", label: "≥ 0.6 (bid-heavy)", lo: 0.6, hi: Infinity },
];
export const MIN_EVENTS = 20;

export type LiquidityStudyOptions = OrderBookOptions & { horizonsS?: number[]; /** Keep each event's forward values (tests, export). */ keepSamples?: boolean };
export type EventSample = { t: number; horizonS: number; midBps: number; longBps: number; shortBps: number };
export type HorizonStats = {
  horizonS: number;
  n: number;
  meanBps: number | null;
  medianBps: number | null;
  upPct: number | null;
  upCi: [number, number] | null;
  downPct: number | null;
  /** Mean bps after crossing the spread both ways (long: ask in, bid out; short: bid in, ask out). */
  longCrossedBps: number | null;
  shortCrossedBps: number | null;
  longWinPct: number | null;
  shortWinPct: number | null;
  /** Mean mid change minus the baseline mean at the same horizon. */
  excessBps: number | null;
  few: boolean;
};
export type EventGroup = { id: string; family: "baseline" | "touch" | "withdrawn" | "refill" | "imbalance"; label: string; events: number; horizons: HorizonStats[]; samples?: EventSample[] };
export type LiquidityStudy = {
  version: typeof LIQUIDITY_BACKTEST_VERSION;
  instrument: string | null;
  snapshots: number;
  segments: number;
  spanS: number;
  tradeBasis: OrderBookAnalysis["tradeBasis"];
  medianSpreadBps: number | null;
  groups: EventGroup[];
  notes: string[];
};

const round = (v: number, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN);
const median = (x: number[]) => { if (!x.length) return NaN; const s = [...x].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (k: number, n: number) => (n ? round((100 * k) / n, 1) : null);

type Pt = { t: number; mid: number; bid: number; ask: number; seg: number; imbalance: number | null };

export function liquidityEventStudy(snaps: readonly DepthSnapshot[], quotes: readonly QuoteEvent[] = [], o: LiquidityStudyOptions = {}): LiquidityStudy {
  const horizons = [...new Set((o.horizonsS ?? DEFAULT_HORIZONS).filter((h) => Number.isFinite(h) && h > 0))].sort((a, b) => a - b);
  const a = analyzeOrderBook(snaps, quotes, o);
  const maxGap = a.options.maxGapS;

  // Two-sided points only; a new segment starts after a gap or a one-sided snapshot.
  const pts: Pt[] = [];
  let seg = 0, prevT: number | null = null, broken = true;
  for (const s of a.series) {
    if (s.mid === null || s.spread === null) { broken = true; continue; }
    if (broken || (prevT !== null && s.t - prevT > maxGap)) seg++;
    broken = false; prevT = s.t;
    pts.push({ t: s.t, mid: s.mid, bid: s.mid - s.spread / 2, ask: s.mid + s.spread / 2, seg, imbalance: s.imbalance });
  }
  const times = pts.map((p) => p.t);
  const firstAtOrAfter = (t: number) => { let lo = 0, hi = times.length; while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < t) lo = m + 1; else hi = m; } return lo; };
  const at = (t: number) => { const i = firstAtOrAfter(t); return i < pts.length && pts[i].t === t ? i : -1; };

  type Sample = { mid: number; long: number; short: number };
  const sample = (i: number, h: number): Sample | null => {
    const p = pts[i], j = firstAtOrAfter(p.t + h);
    if (j >= pts.length) return null;
    const q = pts[j];
    if (q.seg !== p.seg || q.t - p.t > h + maxGap) return null;
    return { mid: (q.mid / p.mid - 1) * 1e4, long: ((q.bid - p.ask) / p.mid) * 1e4, short: ((p.bid - q.ask) / p.mid) * 1e4 };
  };
  const stats = (idx: number[], h: number, base: number | null, keep?: EventSample[]): HorizonStats => {
    const xs: Sample[] = [];
    let last = -Infinity;
    for (const i of idx) {
      if (pts[i].t < last + h) continue;
      const s = sample(i, h);
      if (!s) continue;
      xs.push(s); last = pts[i].t;
      keep?.push({ t: pts[i].t, horizonS: h, midBps: s.mid, longBps: s.long, shortBps: s.short });
    }
    const m = xs.map((x) => x.mid), n = xs.length, up = m.filter((x) => x > 0).length;
    const mm = mean(m);
    return {
      horizonS: h, n, meanBps: round(mm, 3), medianBps: round(median(m), 3), upPct: pct(up, n), upCi: wilson(up, n),
      downPct: pct(m.filter((x) => x < 0).length, n),
      longCrossedBps: round(mean(xs.map((x) => x.long)), 3), shortCrossedBps: round(mean(xs.map((x) => x.short)), 3),
      longWinPct: pct(xs.filter((x) => x.long > 0).length, n), shortWinPct: pct(xs.filter((x) => x.short > 0).length, n),
      excessBps: base === null || !n ? null : round(mm - base, 3), few: n < MIN_EVENTS,
    };
  };

  const all = pts.map((_, i) => i);
  const group = (id: string, family: EventGroup["family"], label: string, idx: number[], base: (h: number) => number | null): EventGroup => {
    const keep: EventSample[] | undefined = o.keepSamples ? [] : undefined;
    return { id, family, label, events: idx.length, horizons: horizons.map((h) => stats(idx, h, base(h), keep)), ...(keep ? { samples: keep } : {}) };
  };
  const baseline = group("baseline", "baseline", "Every snapshot (baseline)", all, () => null);
  const baseMean = new Map(baseline.horizons.map((x) => [x.horizonS, x.meanBps]));
  const groups: EventGroup[] = [baseline];
  const add = (id: string, family: EventGroup["family"], label: string, ts: number[]) => {
    const idx = [...new Set(ts.map(at).filter((i) => i >= 0))].sort((x, y) => x - y);
    if (!idx.length) return;
    groups.push(group(id, family, label, idx, (h) => baseMean.get(h) ?? null));
  };

  const touchKeys = [...new Set(a.touch.map((e) => `${e.side}:${e.kind}`))].sort();
  for (const k of touchKeys) {
    const [side, kind] = k.split(":");
    add(`touch:${k}`, "touch", `Best ${side} ${kind.replace(/-/g, " ")}`, a.touch.filter((e) => `${e.side}:${e.kind}` === k).map((e) => e.t));
  }
  for (const side of ["bid", "ask"] as const) add(`withdrawn:${side}`, "withdrawn", `Large ${side} withdrawn before price reached it`, a.withdrawn.filter((w) => w.side === side).map((w) => w.removedAt));
  for (const side of ["bid", "ask"] as const) add(`refill:${side}`, "refill", `Refill episode at the best ${side} (known)`, a.refills.filter((r) => r.side === side).map((r) => r.knownAt));
  for (const b of IMBALANCE_BUCKETS) add(`imbalance:${b.id}`, "imbalance", `Imbalance ${b.label}`, pts.filter((p) => p.imbalance !== null && p.imbalance > b.lo && p.imbalance <= b.hi).map((p) => p.t));

  const spreads = pts.map((p) => ((p.ask - p.bid) / p.mid) * 1e4);
  return {
    version: LIQUIDITY_BACKTEST_VERSION, instrument: a.instrument, snapshots: a.snapshots, segments: seg, spanS: pts.length ? pts[pts.length - 1].t - pts[0].t : 0,
    tradeBasis: a.tradeBasis, medianSpreadBps: round(median(spreads), 3), groups,
    notes: [
      "Depth snapshots show net changes in displayed size; fills, cancellations and new orders between snapshots are not seen separately.",
      `Forward values come from the first snapshot at or after each horizon within the same unbroken segment (gaps over ${maxGap}s break it). Events closer than the horizon within a group are skipped.`,
      "Crossed figures assume the displayed touch was available to fill; fees and market impact are not included.",
      `Groups with fewer than ${MIN_EVENTS} usable events are marked and should not be read as a pattern.`,
      "Observed frequencies in this recording, not probabilities or forecasts. They do not identify who traded.",
    ],
  };
}
