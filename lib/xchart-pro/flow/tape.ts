/**
 * XTape Time and Sales (B.37): a tape of executed trades, or of snapshot volume intervals labelled as such.
 *
 * Two inputs, never mixed (as in B.34):
 *  - trades (`kind: "trade"`): one row per executed trade from a file the user supplied, with the side as the file
 *    gives it or by tick rule;
 *  - snapshot intervals (`kind: "interval"`): one row per change in cumulative volume between two quote snapshots.
 *    Such a row may hold one or many trades and is NOT an identified trade; the tape says so.
 *
 * Window statistics use only rows at or before the window end. Row flags use only the row and the one before it
 * (tick direction) and a fixed, user-chosen large-size threshold.
 */
import type { TradeEvent, TradeSide } from "../contracts/market-data.ts";
import type { InferredFlow } from "../microstructure/trades.ts";

export const TAPE_VERSION = "xtape-1";
export type TapeRowKind = "trade" | "interval";
export type TapeRow = {
  kind: TapeRowKind;
  /** Exchange time (s, UTC epoch); for intervals, the end of the interval. */
  t: number;
  /** Intervals only: the start of the interval. */
  from?: number;
  price: number;
  qty: number;
  side: TradeSide;
  /** How the side was decided (trade side method, or the interval's basis). */
  method: string;
  id: string;
  /** Price change against the previous row: "up", "down", "same"; null for the first row. */
  tick: "up" | "down" | "same" | null;
};
export type Tape = { kind: TapeRowKind; label: string; instrument: string; rows: TapeRow[]; rejected: { index: number; reason: string }[]; version: typeof TAPE_VERSION };

const tickOf = (prev: number | undefined, p: number): TapeRow["tick"] => (prev === undefined ? null : p > prev ? "up" : p < prev ? "down" : "same");

/** A tape from executed trades. Trades out of time order are rejected (a tape is a time sequence). */
export function tapeFromTrades(trades: TradeEvent[], instrument?: string): Tape {
  const rows: TapeRow[] = [];
  const rejected: Tape["rejected"] = [];
  let last = -Infinity, prev: number | undefined;
  trades.forEach((tr, index) => {
    const t = tr.p.exchangeTime;
    if (t === null || !Number.isFinite(t)) { rejected.push({ index, reason: "no exchange time" }); return; }
    if (!(tr.price > 0) || !(tr.qty > 0)) { rejected.push({ index, reason: "price and quantity must be positive" }); return; }
    if (t < last) { rejected.push({ index, reason: "out of time order" }); return; }
    last = t;
    rows.push({ kind: "trade", t, price: tr.price, qty: tr.qty, side: tr.side, method: tr.sideMethod, id: tr.tradeId, tick: tickOf(prev, tr.price) });
    prev = tr.price;
  });
  return { kind: "trade", label: "Trades from a file you supplied — not verified by TradestXPro", instrument: instrument ?? trades[0]?.p.instrument ?? "", rows, rejected, version: TAPE_VERSION };
}

/** A tape of snapshot volume intervals (approximation; each row is NOT an individual trade). */
export function tapeFromIntervals(intervals: InferredFlow[], instrument?: string): Tape {
  const rows: TapeRow[] = [];
  const rejected: Tape["rejected"] = [];
  let last = -Infinity, prev: number | undefined;
  intervals.forEach((x, index) => {
    if (!Number.isFinite(x.to) || x.to < last) { rejected.push({ index, reason: "out of time order" }); return; }
    last = x.to;
    rows.push({ kind: "interval", t: x.to, from: x.from, price: x.lastPrice, qty: x.volume, side: x.side, method: `snapshot ${x.sideBasis}`, id: `${x.from}-${x.to}`, tick: tickOf(prev, x.lastPrice) });
    prev = x.lastPrice;
  });
  return { kind: "interval", label: "Approximate tape: volume change between quote snapshots — each row may hold several trades and is not an identified trade", instrument: instrument ?? intervals[0]?.p.instrument ?? "", rows, rejected, version: TAPE_VERSION };
}

export type TapeFilter = { minQty?: number; side?: "all" | "buy" | "sell" | "unknown" };
const SIDE: Record<string, TradeSide> = { buy: "buy-aggressor", sell: "sell-aggressor", unknown: "unknown" };

/** Rows that pass the filter, in time order. */
export function filterTape(rows: TapeRow[], f: TapeFilter = {}): TapeRow[] {
  const min = f.minQty ?? 0, side = f.side && f.side !== "all" ? SIDE[f.side] : null;
  return rows.filter((r) => r.qty >= min && (!side || r.side === side));
}

/** Quantity at each quantile (nearest-rank), for offering size thresholds. */
export function qtyQuantiles(rows: TapeRow[], ps: number[]): number[] {
  if (!rows.length) return ps.map(() => 0);
  const q = rows.map((r) => r.qty).sort((a, b) => a - b);
  return ps.map((p) => {
    if (!(p >= 0 && p <= 1)) throw new Error("qtyQuantiles: p must be within 0…1");
    return q[Math.min(q.length - 1, Math.max(0, Math.ceil(p * q.length) - 1))];
  });
}

export type TapeWindow = {
  from: number;
  to: number;
  rows: number;
  volume: number;
  buy: number;
  sell: number;
  unknown: number;
  /** buy − sell. */
  delta: number;
  vwap: number | null;
  /** Rows per minute over the window. */
  ratePerMin: number;
  largest: TapeRow | null;
  high: number | null;
  low: number | null;
};

/** First index with t > x (rows sorted by t). */
function upper(rows: TapeRow[], x: number): number {
  let lo = 0, hi = rows.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m].t <= x) lo = m + 1; else hi = m; }
  return lo;
}

/** Statistics over rows with end − windowS < t ≤ end. Uses no row after `end`. */
export function tapeWindow(rows: TapeRow[], end: number, windowS: number): TapeWindow {
  if (!(windowS > 0)) throw new Error("tapeWindow: windowS must be positive");
  const from = end - windowS;
  const a = upper(rows, from), b = upper(rows, end);
  let volume = 0, buy = 0, sell = 0, unknown = 0, pv = 0, largest: TapeRow | null = null, high: number | null = null, low: number | null = null;
  for (let i = a; i < b; i++) {
    const r = rows[i];
    volume += r.qty; pv += r.price * r.qty;
    if (r.side === "buy-aggressor") buy += r.qty; else if (r.side === "sell-aggressor") sell += r.qty; else unknown += r.qty;
    if (!largest || r.qty > largest.qty) largest = r;
    high = high === null ? r.price : Math.max(high, r.price);
    low = low === null ? r.price : Math.min(low, r.price);
  }
  return { from, to: end, rows: b - a, volume, buy, sell, unknown, delta: buy - sell, vwap: volume > 0 ? pv / volume : null, ratePerMin: ((b - a) * 60) / windowS, largest, high, low };
}
