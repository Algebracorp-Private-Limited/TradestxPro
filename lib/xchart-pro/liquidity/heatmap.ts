/**
 * Historical liquidity heatmap (B.40): displayed resting size by price over time, from RECORDED depth snapshots.
 *
 * No provider sells depth history, so the only history is what was recorded: a B.33 recording file, or the
 * snapshots the DOM panel captured in this browser while it was open (B.39). Nothing is interpolated or invented:
 *
 *  - A snapshot describes the book from its receipt time until the next snapshot, capped at `maxGapS`. It never
 *    reaches back in time, so a cell uses only snapshots received before the cell's end (no future leakage).
 *  - A price is OBSERVED in a snapshot only inside that side's visible range (best level to deepest level). Inside
 *    the range, a price with no order counts as 0; outside it the size is unknown, and the cell stays unknown
 *    (NaN) unless another snapshot observed it. A five-level book therefore paints a narrow band, honestly.
 *  - Each cell is the time-weighted average displayed size over the part of the bucket where that price was
 *    observed. `coverage` per column is the observed share of the bucket; gaps longer than `maxGapS` are counted.
 *
 * Sizes are resting liquidity, never executed volume. Changes in a cell do not identify fills, cancellations,
 * spoofing or icebergs (B.41 reviews what can and cannot be inferred).
 */
import type { DepthLevel, DepthSnapshot } from "../contracts/market-data.ts";

export const HEATMAP_VERSION = "xliquidity-heatmap-1";
export const MAX_ROWS = 1500;
export const MAX_COLS = 2000;

export type HeatmapOptions = {
  /** Column width in seconds. */
  bucketS: number;
  /** Price grid step; inferred from the level prices when omitted. */
  tick?: number;
  /** Longest time a snapshot is assumed to hold before the next one (seconds). */
  maxGapS?: number;
  /** End of the last snapshot's hold (UTC seconds); default: its receipt time plus the median snapshot interval. */
  end?: number;
};

export type Heatmap = {
  /** Column start times (UTC seconds), ascending. */
  times: number[];
  /** Row prices, ascending. */
  prices: number[];
  bucketS: number;
  tick: number;
  /** Ticks per row (> 1 when the price range was coarsened to fit MAX_ROWS; sizes in a row are summed). */
  rowTicks: number;
  /** rows × cols, index row * cols + col; NaN = not observed. Time-weighted average displayed size. */
  bid: Float64Array;
  ask: Float64Array;
  /** Observed share of each column's time, 0…1. */
  coverage: number[];
  /** Time-weighted mid per column (null when no two-sided book was observed). */
  mid: (number | null)[];
  maxQty: number;
  snapshots: number;
  rejected: { index: number; reason: string }[];
  gaps: number;
  instrument: string;
  basis: "resting-liquidity";
  version: string;
};

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Smallest positive spacing between adjacent level prices (rounded to 1e-6), from up to 500 snapshots. */
export function inferTick(snaps: DepthSnapshot[]): number {
  let best = Infinity;
  for (const s of snaps.slice(0, 500)) {
    for (const side of [s.bids, s.asks]) {
      for (let i = 1; i < side.length; i++) {
        const d = Math.round(Math.abs(side[i].price - side[i - 1].price) * 1e6) / 1e6;
        if (d > 0 && d < best) best = d;
      }
    }
    if (s.bids[0] && s.asks[0]) {
      const d = Math.round((s.asks[0].price - s.bids[0].price) * 1e6) / 1e6;
      if (d > 0 && d < best) best = d;
    }
  }
  return Number.isFinite(best) ? best : 0.05;
}

export function liquidityHeatmap(input: DepthSnapshot[], o: HeatmapOptions): Heatmap {
  if (!(o.bucketS > 0)) throw new Error("liquidityHeatmap: bucketS must be > 0");
  const maxGapS = o.maxGapS ?? 30;
  const rejected: Heatmap["rejected"] = [];
  const snaps: DepthSnapshot[] = [];
  let lastT = -Infinity;
  input.forEach((s, i) => {
    const t = s.p.receiptTime;
    if (!Number.isFinite(t)) rejected.push({ index: i, reason: "no receipt time" });
    else if (t < lastT) rejected.push({ index: i, reason: "out of time order" });
    else if (snaps.length && s.p.instrument !== snaps[0].p.instrument) rejected.push({ index: i, reason: "another instrument" });
    else { snaps.push(s); lastT = t; }
  });
  const tick = o.tick && o.tick > 0 ? o.tick : inferTick(snaps);
  const empty = (): Heatmap => ({ times: [], prices: [], bucketS: o.bucketS, tick, rowTicks: 1, bid: new Float64Array(0), ask: new Float64Array(0), coverage: [], mid: [], maxQty: 0, snapshots: snaps.length, rejected, gaps: 0, instrument: snaps[0]?.p.instrument ?? "", basis: "resting-liquidity", version: HEATMAP_VERSION });
  if (!snaps.length) return empty();

  // Hold interval of each snapshot: [t, min(next, t + maxGapS)); the last uses the median interval (or `end`).
  const gapsList = snaps.slice(1).map((s, i) => s.p.receiptTime - snaps[i].p.receiptTime);
  const lastHold = o.end !== undefined ? Math.max(0, o.end - lastT) : Math.min(maxGapS, median(gapsList) || o.bucketS);
  let gaps = 0;
  const holds = snaps.map((s, i) => {
    if (i === snaps.length - 1) return Math.min(lastHold, maxGapS);
    const g = snaps[i + 1].p.receiptTime - s.p.receiptTime;
    if (g > maxGapS) gaps++;
    return Math.min(g, maxGapS);
  });

  const t0 = Math.floor(snaps[0].p.receiptTime / o.bucketS) * o.bucketS;
  const tEnd = lastT + holds[holds.length - 1];
  const cols = Math.max(1, Math.ceil((tEnd - t0) / o.bucketS - 1e-9));
  if (cols > MAX_COLS) throw new Error(`liquidityHeatmap: ${cols} columns; use a larger bucket (at most ${MAX_COLS})`);

  let lo = Infinity, hi = -Infinity;
  for (const s of snaps) for (const l of [...s.bids, ...s.asks]) if (l.price > 0) { lo = Math.min(lo, l.price); hi = Math.max(hi, l.price); }
  if (!Number.isFinite(lo)) return empty();
  const k0 = Math.round(lo / tick), k1 = Math.round(hi / tick);
  const rowTicks = Math.max(1, Math.ceil((k1 - k0 + 1) / MAX_ROWS));
  const rows = Math.floor((k1 - k0) / rowTicks) + 1;
  const rowOf = (p: number) => Math.floor((Math.round(p / tick) - k0) / rowTicks);

  const sumB = new Float64Array(rows * cols), sumA = new Float64Array(rows * cols);
  const obsB = new Float64Array(rows * cols), obsA = new Float64Array(rows * cols);
  const covered = new Float64Array(cols), midSum = new Float64Array(cols), midT = new Float64Array(cols);

  const paint = (side: DepthLevel[], sum: Float64Array, obs: Float64Array, c: number, dt: number) => {
    const lv = side.filter((l) => l.price > 0);
    if (!lv.length) return;
    const r1 = rowOf(lv[0].price), r2 = rowOf(lv[lv.length - 1].price);
    const a = Math.min(r1, r2), b = Math.max(r1, r2);
    for (let r = a; r <= b; r++) obs[r * cols + c] += dt; // observed range, including empty prices (size 0)
    for (const l of lv) sum[rowOf(l.price) * cols + c] += l.qty * dt;
  };

  snaps.forEach((s, i) => {
    const start = s.p.receiptTime, stop = start + holds[i];
    if (!(stop > start)) return;
    const m = s.bids[0] && s.asks[0] && s.bids[0].price > 0 && s.asks[0].price > 0 ? (s.bids[0].price + s.asks[0].price) / 2 : null;
    for (let c = Math.floor((start - t0) / o.bucketS); c < cols; c++) {
      const cs = t0 + c * o.bucketS, ce = cs + o.bucketS;
      if (cs >= stop) break;
      const dt = Math.min(ce, stop) - Math.max(cs, start);
      if (dt <= 0) continue;
      covered[c] += dt;
      if (m !== null) { midSum[c] += m * dt; midT[c] += dt; }
      paint(s.bids, sumB, obsB, c, dt);
      paint(s.asks, sumA, obsA, c, dt);
    }
  });

  const bid = new Float64Array(rows * cols), ask = new Float64Array(rows * cols);
  let maxQty = 0;
  for (let j = 0; j < rows * cols; j++) {
    bid[j] = obsB[j] > 0 ? sumB[j] / obsB[j] : NaN;
    ask[j] = obsA[j] > 0 ? sumA[j] / obsA[j] : NaN;
    if (bid[j] > maxQty) maxQty = bid[j];
    if (ask[j] > maxQty) maxQty = ask[j];
  }
  return {
    times: Array.from({ length: cols }, (_, c) => t0 + c * o.bucketS),
    prices: Array.from({ length: rows }, (_, r) => +((k0 + r * rowTicks) * tick).toFixed(10)),
    bucketS: o.bucketS, tick, rowTicks, bid, ask,
    coverage: Array.from(covered, (v) => Math.min(1, v / o.bucketS)),
    mid: Array.from(midT, (t, c) => (t > 0 ? midSum[c] / t : null)),
    maxQty, snapshots: snaps.length, rejected, gaps, instrument: snaps[0].p.instrument, basis: "resting-liquidity", version: HEATMAP_VERSION,
  };
}

/** Nearest-rank quantile of the observed, positive cells — a DISPLAY colour scale only, never a signal. */
export function cellQuantile(h: Heatmap, q: number): number {
  const xs: number[] = [];
  for (const g of [h.bid, h.ask]) for (const v of g) if (v > 0) xs.push(v);
  if (!xs.length) return 0;
  xs.sort((a, b) => a - b);
  return xs[Math.min(xs.length - 1, Math.max(0, Math.ceil(q * xs.length) - 1))];
}

/** A bucket size (from `choices`) that keeps the column count within `maxCols`. */
export function autoBucket(spanS: number, maxCols = 600, choices = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]): number {
  return choices.find((b) => spanS / b <= maxCols) ?? choices[choices.length - 1];
}
