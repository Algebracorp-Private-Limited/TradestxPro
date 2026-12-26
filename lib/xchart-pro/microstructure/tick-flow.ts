/**
 * Order flow from a broker's live feed updates (Dhan full packets; ICICI later). Pure and causal.
 *
 * A broker feed sends one update when the price or quote changes, not one message per trade. Each update carries the
 * last traded price and quantity (LTP, LTQ), the day's cumulative volume and the best bid and ask. For each update:
 * - the volume change since the previous update is the volume traded in between (one or several trades);
 * - the update's own LTQ (at most that change) is the "matched" part: it is a real trade at LTP. Its side comes from
 *   the quote rule against the PREVIOUS best bid/ask (at or above the ask = buyer, at or below the bid = seller),
 *   else from the tick rule (price up = buyer, down = seller, unchanged = the last direction);
 * - the rest of the change ("unmatched") happened between updates at prices the feed did not show: it is kept as
 *   unknown-side volume at LTP and is never split.
 * `matched / total` is the coverage shown to the reader. Rows are aggregated per instrument and minute so larger bars
 * can be rebuilt exactly (lib/xchart-pro/flow/footprint.ts → footprintFromMinutes).
 */
import type { QuoteEvent } from "../contracts/market-data.ts";
import { quoteRule } from "./trades.ts";

/** One instrument's flow in one minute. Cells: [price, bid (sell-aggressor), ask (buy-aggressor), unknown]. */
export type FlowMinute = {
  series: string;
  t0: number;
  o: number; h: number; l: number; c: number;
  cells: [number, number, number, number][];
  minDelta: number; maxDelta: number;
  events: number;
  matched: number;
  total: number;
};

const decimals = (x: number) => { const s = String(x); const i = s.indexOf("."); return i < 0 ? 0 : s.length - i - 1; };

type Acc = { t0: number; o: number; h: number; l: number; c: number; rows: Map<number, [number, number, number]>; run: number; minDelta: number; maxDelta: number; events: number; matched: number; total: number };

export class TickFlow {
  readonly series: string;
  private readonly dp: number;
  private readonly tick: number;
  private prevCum: number | null = null;
  private bid: number | null = null;
  private ask: number | null = null;
  private lastPrice: number | null = null;
  private lastDir: 1 | -1 | 0 = 0;
  private lastT = -Infinity;
  private cur: Acc | null = null;
  /** Volume decreases seen (a new session or a feed reset); the baseline restarts. */
  resets = 0;

  constructor(series: string, tick: number) {
    if (!(tick > 0)) throw new Error("TickFlow: tick must be positive");
    this.series = series;
    this.tick = tick;
    this.dp = decimals(tick) + 2;
  }

  /** Adds one feed update. Returns the minutes it completed (oldest first). */
  push(q: QuoteEvent): FlowMinute[] {
    const out: FlowMinute[] = [];
    const t = Math.max(q.p.exchangeTime ?? q.p.receiptTime, this.lastT);
    if (!Number.isFinite(t)) return out;
    this.lastT = t;
    const prevBid = this.bid, prevAsk = this.ask;
    if (q.bid && q.bid > 0) this.bid = q.bid;
    if (q.ask && q.ask > 0) this.ask = q.ask;
    const cum = q.cumVolume;
    if (cum === undefined || !Number.isFinite(cum) || !(q.ltp > 0)) return out;
    if (this.prevCum === null) { this.prevCum = cum; this.lastPrice = q.ltp; return out; }
    const dv = cum - this.prevCum;
    if (dv < 0) { this.resets++; this.prevCum = cum; this.lastPrice = q.ltp; return out; }
    this.prevCum = cum;
    if (dv === 0) return out;

    const t0 = Math.floor(t / 60) * 60;
    if (this.cur && this.cur.t0 !== t0) { out.push(this.finish(this.cur)); this.cur = null; }
    const a = this.cur ??= { t0, o: q.ltp, h: q.ltp, l: q.ltp, c: q.ltp, rows: new Map(), run: 0, minDelta: 0, maxDelta: 0, events: 0, matched: 0, total: 0 };

    const ltq = Math.min(Math.max(q.ltq ?? 0, 0), dv);
    let side = prevBid && prevAsk ? quoteRule(q.ltp, { bid: prevBid, ask: prevAsk }) : "unknown";
    if (side === "unknown" && this.lastPrice !== null) {
      const dir = q.ltp > this.lastPrice ? 1 : q.ltp < this.lastPrice ? -1 : this.lastDir;
      side = dir > 0 ? "buy-aggressor" : dir < 0 ? "sell-aggressor" : "unknown";
    }
    if (this.lastPrice !== null && q.ltp !== this.lastPrice) this.lastDir = q.ltp > this.lastPrice ? 1 : -1;
    this.lastPrice = q.ltp;

    const price = Number((Math.round(q.ltp / this.tick) * this.tick).toFixed(this.dp));
    const r = a.rows.get(price) ?? [0, 0, 0];
    if (side === "buy-aggressor") { r[1] += ltq; a.run += ltq; } else if (side === "sell-aggressor") { r[0] += ltq; a.run -= ltq; } else r[2] += ltq;
    r[2] += dv - ltq;
    a.rows.set(price, r);
    a.h = Math.max(a.h, q.ltp); a.l = Math.min(a.l, q.ltp); a.c = q.ltp;
    a.minDelta = Math.min(a.minDelta, a.run); a.maxDelta = Math.max(a.maxDelta, a.run);
    a.events++; a.matched += ltq; a.total += dv;
    return out;
  }

  /** The forming minute, if any (not removed). */
  peek(): FlowMinute | null { return this.cur ? this.finish(this.cur) : null; }

  /** Completes the forming minute when `now` is past its end (session close, shutdown with `force`). */
  flush(now: number, force = false): FlowMinute[] {
    if (this.cur && (force || now >= this.cur.t0 + 60)) { const m = this.finish(this.cur); this.cur = null; return [m]; }
    return [];
  }

  private finish(a: Acc): FlowMinute {
    const cells = [...a.rows.entries()].sort((x, y) => y[0] - x[0]).map(([p, r]) => [p, r[0], r[1], r[2]] as [number, number, number, number]);
    return { series: this.series, t0: a.t0, o: a.o, h: a.h, l: a.l, c: a.c, cells, minDelta: a.minDelta, maxDelta: a.maxDelta, events: a.events, matched: a.matched, total: a.total };
  }
}

/** Shape check for minutes received from the recorder (the ingest API). Returns a reason, or null when valid. */
export function invalidMinute(m: unknown): string | null {
  const x = m as FlowMinute;
  if (!x || typeof x !== "object") return "not an object";
  if (typeof x.series !== "string" || !/^[A-Z0-9:&._ -]{3,60}$/.test(x.series)) return "bad series";
  if (!Number.isInteger(x.t0) || x.t0 % 60 !== 0) return "t0 must be a whole minute";
  for (const k of ["o", "h", "l", "c"] as const) if (!(Number.isFinite(x[k]) && x[k] > 0)) return `bad ${k}`;
  if (!(x.h >= x.l && x.h >= Math.max(x.o, x.c) && x.l <= Math.min(x.o, x.c))) return "inconsistent high/low";
  if (!Array.isArray(x.cells) || x.cells.length === 0 || x.cells.length > 2000) return "bad cells";
  for (const c of x.cells) if (!Array.isArray(c) || c.length !== 4 || !(c[0] > 0) || c.slice(1).some((v) => !(Number.isFinite(v) && v >= 0))) return "bad cell";
  if (![x.minDelta, x.maxDelta].every(Number.isFinite) || x.minDelta > 0 || x.maxDelta < 0) return "bad delta range";
  if (!Number.isInteger(x.events) || x.events < 0) return "bad events";
  if (!(x.matched >= 0 && x.total >= x.matched)) return "bad coverage";
  const vol = x.cells.reduce((s, c) => s + c[1] + c[2] + c[3], 0);
  if (Math.abs(vol - x.total) > 1e-6 * Math.max(1, x.total)) return "cell volume does not add up to the total";
  return null;
}
