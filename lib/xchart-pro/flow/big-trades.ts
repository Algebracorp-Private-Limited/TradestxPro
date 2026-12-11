/**
 * Big Trades and aggregated transactions (B.38), from a B.37 trade tape.
 *
 * 1. Aggregation (optional): consecutive trades with the same side (and, by default, the same price) whose times
 *    fall within `windowMs` of the group's first trade merge into one print. Exchanges can report one large order
 *    as several fills at the same moment; aggregation shows them together. It does not claim that they came from one
 *    participant.
 * 2. Big-trade threshold, one of:
 *    - "fixed": prints with min ≤ size (≤ max, when given);
 *    - "percentile": size ≥ the p-quantile (nearest rank) of the previous `lookback` prints' sizes. The threshold for a
 *      print uses earlier prints only, and needs at least `minHistory` of them.
 *
 * Only identified trades are accepted. Snapshot intervals (B.37 approximate tape) are refused: a change in cumulative
 * volume cannot be split into, or aggregated as, trades. "Big" describes size only; it does not identify who traded.
 */
import type { TradeSide } from "../contracts/market-data.ts";
import type { TapeRow } from "./tape.ts";

export const BIG_TRADES_VERSION = "xtrade-big-1";

export type Print = {
  t0: number;
  t1: number;
  /** Volume-weighted price of the fills in the print. */
  price: number;
  low: number;
  high: number;
  qty: number;
  side: TradeSide;
  /** Number of trades merged into this print (1 = not aggregated). */
  fills: number;
  ids: string[];
};
export type AggregateOptions = { windowMs?: number; samePrice?: boolean };

/** Merges consecutive same-side fills within `windowMs` (0 = same timestamp only). Trade rows only. */
export function aggregateTrades(rows: TapeRow[], o: AggregateOptions = {}): Print[] {
  const win = (o.windowMs ?? 0) / 1000, samePrice = o.samePrice ?? true;
  if (!(win >= 0)) throw new Error("aggregateTrades: windowMs must be ≥ 0");
  const out: Print[] = [];
  let cur: (Print & { pv: number }) | null = null;
  for (const r of rows) {
    if (r.kind !== "trade") throw new Error("aggregateTrades: snapshot intervals are not trades and cannot be aggregated");
    const join = cur && r.side === cur.side && r.t - cur.t0 <= win + 1e-9 && r.t >= cur.t1 && (!samePrice || r.price === cur.low);
    if (join && cur) {
      cur.t1 = r.t; cur.qty += r.qty; cur.pv += r.price * r.qty; cur.fills++; cur.ids.push(r.id);
      cur.low = Math.min(cur.low, r.price); cur.high = Math.max(cur.high, r.price);
    } else {
      if (cur) out.push(finish(cur));
      cur = { t0: r.t, t1: r.t, price: r.price, low: r.price, high: r.price, qty: r.qty, side: r.side, fills: 1, ids: [r.id], pv: r.price * r.qty };
    }
  }
  if (cur) out.push(finish(cur));
  return out;
}
function finish(c: Print & { pv: number }): Print {
  const { pv, ...p } = c;
  return { ...p, price: c.fills === 1 ? c.low : pv / c.qty };
}

export type BigTradeRule =
  | { mode: "fixed"; min: number; max?: number }
  | { mode: "percentile"; p: number; lookback?: number; minHistory?: number };
export type BigTrade = Print & { index: number; threshold: number };
export type BigTradesResult = {
  rule: BigTradeRule;
  method: string;
  trades: BigTrade[];
  /** Prints that could not be judged (percentile mode, before `minHistory` prints exist). */
  warmup: number;
  totals: { prints: number; volume: number; bigVolume: number; bigBuy: number; bigSell: number; bigUnknown: number };
  version: typeof BIG_TRADES_VERSION;
};

/** Sorted-insert helpers for the rolling size window. */
function lowerBound(a: number[], x: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; }
  return lo;
}

/** Flags big prints under the rule. Percentile thresholds use earlier prints only. */
export function bigTrades(prints: Print[], rule: BigTradeRule): BigTradesResult {
  const trades: BigTrade[] = [];
  let warmup = 0, volume = 0, bigVolume = 0, bigBuy = 0, bigSell = 0, bigUnknown = 0;
  const take = (p: Print, index: number, threshold: number) => {
    trades.push({ ...p, index, threshold });
    bigVolume += p.qty;
    if (p.side === "buy-aggressor") bigBuy += p.qty; else if (p.side === "sell-aggressor") bigSell += p.qty; else bigUnknown += p.qty;
  };
  let method: string;
  if (rule.mode === "fixed") {
    if (!(rule.min > 0) || (rule.max !== undefined && !(rule.max >= rule.min))) throw new Error("bigTrades: need 0 < min ≤ max");
    method = `Fixed size: ${rule.min}${rule.max !== undefined ? `–${rule.max}` : " or more"}`;
    prints.forEach((p, i) => { volume += p.qty; if (p.qty >= rule.min && (rule.max === undefined || p.qty <= rule.max)) take(p, i, rule.min); });
  } else {
    const lookback = rule.lookback ?? 500, minHistory = rule.minHistory ?? 50;
    if (!(rule.p > 0 && rule.p < 1)) throw new Error("bigTrades: p must be within 0…1 (exclusive)");
    if (!(Number.isInteger(lookback) && lookback >= 10 && lookback <= 5000)) throw new Error("bigTrades: lookback must be an integer within 10…5000");
    if (!(Number.isInteger(minHistory) && minHistory >= 1 && minHistory <= lookback)) throw new Error("bigTrades: minHistory must be within 1…lookback");
    method = `Size ≥ ${(rule.p * 100).toFixed(rule.p >= 0.99 ? 1 : 0)}th percentile of the previous ${lookback} prints (at least ${minHistory} needed)`;
    const sorted: number[] = [];
    prints.forEach((p, i) => {
      volume += p.qty;
      if (sorted.length >= minHistory) {
        const threshold = sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(rule.p * sorted.length) - 1))];
        if (p.qty >= threshold) take(p, i, threshold);
      } else warmup++;
      sorted.splice(lowerBound(sorted, p.qty), 0, p.qty);
      if (i >= lookback) sorted.splice(lowerBound(sorted, prints[i - lookback].qty), 1);
    });
  }
  return { rule, method, trades, warmup, totals: { prints: prints.length, volume, bigVolume, bigBuy, bigSell, bigUnknown }, version: BIG_TRADES_VERSION };
}
