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
  basis: "trades" | "snapshot-approximation";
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
    instrument: fp.instrument, basis: fp.basis === "snapshot-approximation" ? "snapshot-approximation" : "trades", timeframeS: fp.options.timeframeS, rowSize: fp.rowSize,
    sideMethods: { ...fp.sideMethods },
    bars: fp.bars.slice(-maxBars).map((b) => ({
      t0: b.t0, t1: b.t1, open: b.open, high: b.high, low: b.low, close: b.close, bid: b.bid, ask: b.ask, unknown: b.unknown, volume: b.volume,
      minDelta: b.minDelta, maxDelta: b.maxDelta, poc: b.poc,
      stackedBuy: b.stacked.filter((s) => s.side === "buy").length, stackedSell: b.stacked.filter((s) => s.side === "sell").length, events: b.events, final: b.final,
    })),
  };
}

