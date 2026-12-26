/**
 * Browser-safe part of B.49: the compact order-flow summary the Footprint panel sends to /api/intelligence/microstructure.
 * Only per-bar aggregates; individual trades never leave the browser. No server or provider imports here.
 */
/** Limits on what the browser may send. */
export const MICRO_LIMITS = { maxBars: 240, minFinalBars: 5, maxNotable: 12, zWindow: 20, zMin: 2 } as const;

/** One bar as the browser sends it (aggregates of a B.36 FootprintBar; no cells, no trades). */
export type MicroBarInput = {
  t0: number; t1: number; open: number; high: number; low: number; close: number;
  bid: number; ask: number; unknown: number; volume: number;
  minDelta: number; maxDelta: number; poc: number;
  stackedBuy: number; stackedSell: number; events: number; final: boolean;
};
export type MicroInput = {
  instrument: string;
  basis: "trades" | "snapshot-approximation" | "broker-ticks";
  timeframeS: number;
  rowSize: number;
  sideMethods: Record<string, number>;
  bars: MicroBarInput[];
};

/** Minimal structural shape of a B.36 Footprint, so this module does not depend on the client library. */
type FootprintLike = {
  basis: string; instrument: string; rowSize: number; options: { timeframeS: number }; sideMethods: Record<string, number>;
  bars: { t0: number; t1: number; open: number; high: number; low: number; close: number; bid: number; ask: number; unknown: number; volume: number; minDelta: number; maxDelta: number; poc: number; stacked: { side: "buy" | "sell" }[]; events: number; final: boolean }[];
};

/** The compact payload the browser sends: the last `maxBars` bars' aggregates. Pure; the browser and tests call it. */
export function microstructurePayload(fp: FootprintLike, maxBars: number = MICRO_LIMITS.maxBars): MicroInput {
  return {
    instrument: fp.instrument, basis: fp.basis === "snapshot-approximation" || fp.basis === "broker-ticks" ? fp.basis : "trades", timeframeS: fp.options.timeframeS, rowSize: fp.rowSize,
    sideMethods: { ...fp.sideMethods },
    bars: fp.bars.slice(-maxBars).map((b) => ({
      t0: b.t0, t1: b.t1, open: b.open, high: b.high, low: b.low, close: b.close, bid: b.bid, ask: b.ask, unknown: b.unknown, volume: b.volume,
      minDelta: b.minDelta, maxDelta: b.maxDelta, poc: b.poc,
      stackedBuy: b.stacked.filter((s) => s.side === "buy").length, stackedSell: b.stacked.filter((s) => s.side === "sell").length, events: b.events, final: b.final,
    })),
  };
}


// ---------------------------------------------------------------- order book (B.50)
export const BOOK_LIMITS = { maxSnapshots: 600, maxLevels: 20, maxQuotes: 3000, minTwoSided: 30 } as const;

/** One depth snapshot as the browser sends it: receipt time and [price, qty] levels, best first. */
export type BookSnapInput = { t: number; b: [number, number][]; a: [number, number][] };
/** One quote snapshot: receipt time, last traded price and cumulative session volume (for traded-volume context). */
export type BookQuoteInput = { t: number; ltp: number; v: number };
export type BookInput = { instrument: string; levels: number; snaps: BookSnapInput[]; quotes: BookQuoteInput[] };

type SnapLike = { p: { receiptTime: number; instrument: string }; bids: { price: number; qty: number }[]; asks: { price: number; qty: number }[]; levels: number };
type QuoteLike = { p: { receiptTime: number; instrument: string }; ltp: number; cumVolume?: number };

/**
 * The compact order-book payload: the last `maxSnapshots` depth snapshots of one instrument (prices and displayed
 * quantities only) and the quote snapshots inside that time span. Pure; the browser and tests call it.
 */
export function orderBookPayload(snaps: readonly SnapLike[], quotes: readonly QuoteLike[], maxSnapshots: number = BOOK_LIMITS.maxSnapshots): BookInput {
  const instrument = snaps[0]?.p.instrument ?? "";
  let xs = snaps.filter((s) => s.p.instrument === instrument).slice(-maxSnapshots);
  const t0 = xs[0]?.p.receiptTime ?? 0, t1 = xs.at(-1)?.p.receiptTime ?? 0;
  const inSpan = quotes.filter((q) => q.p.instrument === instrument && q.p.receiptTime >= t0 && q.p.receiptTime <= t1 && Number.isFinite(q.cumVolume));
  const qs = inSpan.slice(-BOOK_LIMITS.maxQuotes);
  // If quotes had to be cut, start the snapshots where the kept quotes start, so no snapshot is analysed without trading context.
  if (qs.length < inSpan.length) xs = xs.filter((s) => s.p.receiptTime >= qs[0].p.receiptTime);
  const lv = (l: { price: number; qty: number }[]) => l.slice(0, BOOK_LIMITS.maxLevels).map((x) => [x.price, x.qty] as [number, number]);
  return {
    instrument, levels: Math.min(BOOK_LIMITS.maxLevels, Math.max(1, ...xs.map((s) => s.levels))),
    snaps: xs.map((s) => ({ t: s.p.receiptTime, b: lv(s.bids), a: lv(s.asks) })),
    quotes: qs.map((q) => ({ t: q.p.receiptTime, ltp: q.ltp, v: q.cumVolume as number })),
  };
}
