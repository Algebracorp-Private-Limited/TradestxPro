/**
 * XFlow footprint engine (B.34): volume at price inside each time bar, split by aggressor side.
 *
 * Two inputs, never mixed in one footprint:
 *  - `footprintFromTrades`: observed, individually identified trade events (TradeEvent). This is a true footprint;
 *    its side quality is whatever the trades carry (exchange flag, file-supplied, quote rule, tick rule, unknown).
 *  - `footprintFromIntervals`: B.33 snapshot intervals (InferredFlow). This is an APPROXIMATION: each interval's
 *    whole volume is placed at its last traded price and on one side (or unknown), although the trades inside it
 *    may have happened at several prices and on both sides.
 * Unknown-side volume is kept as its own column; it is never split between bid and ask.
 *
 * Conventions: "bid" volume = sell-aggressor volume (traded at the bid), "ask" volume = buy-aggressor volume.
 * Imbalances are diagonal (ask at a row against bid one row below; bid against ask one row above).
 * Causality: events are folded in time order by `FootprintBuilder`; a bar is final only once an event at or after
 * its end arrives (or `finish()` is called). Nothing uses information from later bars.
 */
import type { TradeEvent, TradeSide } from "../contracts/market-data.ts";
import type { Provenance } from "../contracts/provenance.ts";
import type { InferredFlow } from "../microstructure/trades.ts";
import type { FlowMinute } from "../microstructure/tick-flow.ts";
import type { Primitive } from "../primitives.ts";

export const FOOTPRINT_VERSION = "xflow-footprint-1";
export type FootprintBasis = "classified-trades" | "snapshot-approximation" | "broker-ticks";

export type FootprintOptions = {
  /** Bar length in seconds (60 = 1 minute). */
  timeframeS: number;
  /** Instrument tick size. */
  tick: number;
  /** Row height in ticks (1 = one row per tick). */
  rowTicks?: number;
  /** Diagonal imbalance ratio (3 = 300 %). */
  imbalanceRatio?: number;
  /** Minimum volume on the dominant side before a cell can be an imbalance. */
  imbalanceMinVolume?: number;
  /** Consecutive imbalanced rows that form a stacked imbalance. */
  stackedRows?: number;
  /** Bars are anchored to the session open in this time zone (default NSE 09:15 IST). */
  sessionOpenS?: number;
  utcOffsetS?: number;
};

export type FootprintCell = {
  price: number;
  /** Sell-aggressor volume. */
  bid: number;
  /** Buy-aggressor volume. */
  ask: number;
  unknown: number;
  volume: number;
  delta: number;
  buyImbalance: boolean;
  sellImbalance: boolean;
};
export type StackedImbalance = { side: "buy" | "sell"; from: number; to: number; rows: number };
export type FootprintBar = {
  t0: number;
  t1: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Cells sorted by price, highest first. */
  cells: FootprintCell[];
  bid: number;
  ask: number;
  unknown: number;
  volume: number;
  delta: number;
  /** delta / (bid + ask); null when no volume has a known side. */
  deltaPct: number | null;
  /** Lowest and highest running delta inside the bar. */
  minDelta: number;
  maxDelta: number;
  poc: number;
  stacked: StackedImbalance[];
  /** Trades (true) or snapshot intervals (approximate) folded into the bar. */
  events: number;
  final: boolean;
};
export type Footprint = {
  basis: FootprintBasis;
  label: string;
  instrument: string;
  provenance: Provenance;
  rowSize: number;
  options: Required<FootprintOptions>;
  bars: FootprintBar[];
  rejected: { index: number; reason: string }[];
  /** Counts of the side method behind the volume, so the reader can judge the side quality. */
  sideMethods: Record<string, number>;
  version: typeof FOOTPRINT_VERSION;
};

const DEFAULTS = { rowTicks: 1, imbalanceRatio: 3, imbalanceMinVolume: 0, stackedRows: 3, sessionOpenS: 9 * 3600 + 15 * 60, utcOffsetS: 19_800 };

export function resolveOptions(o: FootprintOptions): Required<FootprintOptions> {
  const r = { ...DEFAULTS, ...o } as Required<FootprintOptions>;
  if (!(r.timeframeS > 0) || !Number.isFinite(r.timeframeS)) throw new Error("footprint: timeframeS must be positive");
  if (!(r.tick > 0) || !Number.isFinite(r.tick)) throw new Error("footprint: tick must be positive");
  if (!Number.isInteger(r.rowTicks) || r.rowTicks < 1) throw new Error("footprint: rowTicks must be a positive integer");
  if (!(r.imbalanceRatio >= 1)) throw new Error("footprint: imbalanceRatio must be at least 1");
  if (!Number.isInteger(r.stackedRows) || r.stackedRows < 2) throw new Error("footprint: stackedRows must be an integer ≥ 2");
  return r;
}

const decimals = (x: number) => { const s = String(x); const i = s.indexOf("."); return i < 0 ? 0 : s.length - i - 1; };

/** Row price for a traded price: the row's lower edge on the row grid (binary-float safe). */
export function rowOf(price: number, rowSize: number, dp: number): number {
  const k = Math.floor(price / rowSize + 1e-9);
  return Number((k * rowSize).toFixed(dp));
}

/** Bar start for time t: bars are anchored to the session open of t's local day. */
export function barStart(t: number, o: Pick<Required<FootprintOptions>, "timeframeS" | "sessionOpenS" | "utcOffsetS">): number {
  const local = t + o.utcOffsetS;
  const dayStart = local - (((local % 86_400) + 86_400) % 86_400) - o.utcOffsetS;
  const anchor = dayStart + o.sessionOpenS;
  return anchor + Math.floor((t - anchor) / o.timeframeS) * o.timeframeS;
}

type Acc = { t0: number; t1: number; open: number; high: number; low: number; close: number; rows: Map<number, { bid: number; ask: number; unknown: number }>; run: number; minDelta: number; maxDelta: number; events: number };

/** Turns accumulated rows into a finished bar: totals, POC, diagonal imbalances, stacked runs. */
function finalizeBar(a: Acc, o: Required<FootprintOptions>, rowSize: number, dp: number, final: boolean): FootprintBar {
  const prices = [...a.rows.keys()].sort((x, y) => y - x);
  const cells: FootprintCell[] = prices.map((price) => {
    const r = a.rows.get(price)!;
    return { price, bid: r.bid, ask: r.ask, unknown: r.unknown, volume: r.bid + r.ask + r.unknown, delta: r.ask - r.bid, buyImbalance: false, sellImbalance: false };
  });
  const at = new Map(cells.map((c) => [c.price, c]));
  const step = (p: number, k: number) => Number((p + k * rowSize).toFixed(dp));
  const dominant = (own: number, other: number) => own > 0 && own >= Math.max(o.imbalanceMinVolume, 1e-12) && (other === 0 ? true : own >= o.imbalanceRatio * other);
  for (const c of cells) {
    c.buyImbalance = dominant(c.ask, at.get(step(c.price, -1))?.bid ?? 0);
    c.sellImbalance = dominant(c.bid, at.get(step(c.price, 1))?.ask ?? 0);
  }
  // Stacked: consecutive rows (no gaps on the row grid) with the same imbalance, scanned low → high.
  const stacked: StackedImbalance[] = [];
  for (const side of ["buy", "sell"] as const) {
    let runFrom: number | null = null, prev: number | null = null, n = 0;
    const flush = () => { if (runFrom !== null && n >= o.stackedRows) stacked.push({ side, from: runFrom, to: prev!, rows: n }); };
    for (const c of [...cells].reverse()) {
      const on = side === "buy" ? c.buyImbalance : c.sellImbalance;
      const adjacent = prev !== null && step(prev, 1) === c.price;
      if (on && runFrom !== null && adjacent) { n++; prev = c.price; continue; }
      flush();
      if (on) { runFrom = c.price; prev = c.price; n = 1; } else { runFrom = null; prev = null; n = 0; }
    }
    flush();
  }
  let bid = 0, ask = 0, unknown = 0, poc = cells[0]?.price ?? a.close, best = -1;
  for (const c of cells) {
    bid += c.bid; ask += c.ask; unknown += c.unknown;
    // POC: highest volume; ties go to the row nearest the bar's close (then the lower price), so it is deterministic.
    if (c.volume > best || (c.volume === best && Math.abs(c.price - a.close) < Math.abs(poc - a.close))) { best = c.volume; poc = c.price; }
  }
  return {
    t0: a.t0, t1: a.t1, open: a.open, high: a.high, low: a.low, close: a.close, cells, bid, ask, unknown, volume: bid + ask + unknown, delta: ask - bid,
    deltaPct: bid + ask > 0 ? (ask - bid) / (bid + ask) : null, minDelta: a.minDelta, maxDelta: a.maxDelta, poc, stacked, events: a.events, final,
  };
}

/** Incremental, causal builder. `push` events in non-decreasing time; out-of-order events are rejected, not re-sorted. */
export class FootprintBuilder {
  readonly options: Required<FootprintOptions>;
  readonly rowSize: number;
  private readonly dp: number;
  private cur: Acc | null = null;
  private done: FootprintBar[] = [];
  private lastT = -Infinity;

  constructor(options: FootprintOptions) {
    this.options = resolveOptions(options);
    this.dp = Math.max(decimals(this.options.tick), 0) + 2;
    this.rowSize = Number((this.options.tick * this.options.rowTicks).toFixed(this.dp));
  }

  /** Adds one print/interval. Returns false (and changes nothing) when it is older than the last accepted event. */
  push(t: number, price: number, qty: number, side: TradeSide): boolean {
    if (!Number.isFinite(t) || !(price > 0) || !(qty > 0) || t < this.lastT) return false;
    this.lastT = t;
    const t0 = barStart(t, this.options);
    if (this.cur && t0 !== this.cur.t0) { this.done.push(finalizeBar(this.cur, this.options, this.rowSize, this.dp, true)); this.cur = null; }
    if (!this.cur) this.cur = { t0, t1: t0 + this.options.timeframeS, open: price, high: price, low: price, close: price, rows: new Map(), run: 0, minDelta: 0, maxDelta: 0, events: 0 };
    const a = this.cur;
    a.high = Math.max(a.high, price); a.low = Math.min(a.low, price); a.close = price; a.events++;
    const key = rowOf(price, this.rowSize, this.dp);
    const r = a.rows.get(key) ?? { bid: 0, ask: 0, unknown: 0 };
    if (side === "buy-aggressor") { r.ask += qty; a.run += qty; } else if (side === "sell-aggressor") { r.bid += qty; a.run -= qty; } else r.unknown += qty;
    a.rows.set(key, r);
    a.minDelta = Math.min(a.minDelta, a.run); a.maxDelta = Math.max(a.maxDelta, a.run);
    return true;
  }

  /** Completed bars plus, if any, the forming bar (marked final: false). */
  bars(): FootprintBar[] {
    return this.cur ? [...this.done, finalizeBar(this.cur, this.options, this.rowSize, this.dp, false)] : [...this.done];
  }

  /** Closes the forming bar when time has passed its end (e.g. session close). */
  finish(now = Infinity): FootprintBar[] {
    if (this.cur && now >= this.cur.t1) { this.done.push(finalizeBar(this.cur, this.options, this.rowSize, this.dp, true)); this.cur = null; }
    return this.bars();
  }
}

const timeOf = (p: Provenance) => p.exchangeTime ?? p.receiptTime;

function singleInstrument(ps: Provenance[]): string {
  const ids = new Set(ps.map((p) => p.instrument));
  if (ids.size > 1) throw new Error("footprint: one instrument at a time");
  return [...ids][0] ?? "";
}

/**
 * True footprint from observed, identified trades. Approximated or modelled objects, missing ids and invalid values
 * are rejected and listed. `now` finalises the last bar if its end has passed.
 */
export function footprintFromTrades(trades: TradeEvent[], options: FootprintOptions, now?: number): Footprint {
  const b = new FootprintBuilder(options);
  const rejected: Footprint["rejected"] = [];
  const sideMethods: Record<string, number> = {};
  const ok = trades.filter((x, i) => {
    if (x.p.nature !== "observed") { rejected.push({ index: i, reason: "not observed data" }); return false; }
    if (!x.tradeId) { rejected.push({ index: i, reason: "no trade id" }); return false; }
    return true;
  });
  const instrument = singleInstrument(ok.map((x) => x.p));
  ok.forEach((x) => {
    if (!b.push(timeOf(x.p), x.price, x.qty, x.side)) { rejected.push({ index: trades.indexOf(x), reason: "out of order or invalid" }); return; }
    sideMethods[x.sideMethod] = (sideMethods[x.sideMethod] ?? 0) + x.qty;
  });
  const first = ok[0]?.p;
  const userFile = first?.entitlement === "user-file";
  return {
    basis: "classified-trades",
    label: userFile ? "Footprint from trades in a file you supplied — not verified by TradestXPro" : "Footprint from identified trades",
    instrument,
    provenance: summaryProvenance(first, instrument, "observed", ok.length ? [] : ["trades"]),
    rowSize: b.rowSize, options: b.options, bars: now === undefined ? b.bars() : b.finish(now), rejected, sideMethods, version: FOOTPRINT_VERSION,
  };
}

/**
 * APPROXIMATE footprint from B.33 snapshot intervals. Each interval's volume is placed at its last price on its
 * inferred side, in the bar containing the interval's end. Labelled and typed as an approximation.
 */
export function footprintFromIntervals(intervals: InferredFlow[], options: FootprintOptions, now?: number): Footprint {
  const b = new FootprintBuilder(options);
  const rejected: Footprint["rejected"] = [];
  const sideMethods: Record<string, number> = {};
  const ok = intervals.filter((x, i) => {
    if (x.kind !== "inferred" || x.p.nature !== "approximated") { rejected.push({ index: i, reason: "not a snapshot interval" }); return false; }
    return true;
  });
  const instrument = singleInstrument(ok.map((x) => x.p));
  ok.forEach((x) => {
    if (!b.push(x.to, x.lastPrice, x.volume, x.side)) { rejected.push({ index: intervals.indexOf(x), reason: "out of order or invalid" }); return; }
    const k = `snapshot-${x.sideBasis}`;
    sideMethods[k] = (sideMethods[k] ?? 0) + x.volume;
  });
  return {
    basis: "snapshot-approximation",
    label: "Approximate footprint from quote snapshots: each interval's volume sits at its last price on one side",
    instrument,
    provenance: summaryProvenance(ok[0]?.p, instrument, "approximated", ["individual trades", "aggressor flag", "prices inside each interval"]),
    rowSize: b.rowSize, options: b.options, bars: now === undefined ? b.bars() : b.finish(now), rejected, sideMethods, version: FOOTPRINT_VERSION,
  };
}

/**
 * Footprint from broker-feed minutes (TickFlow, recorded from the owner's live feed). Bars of any whole-minute
 * timeframe are rebuilt exactly from the minutes: cells are summed (re-binned to the row size), the running delta's
 * extremes are the earlier minutes' delta plus each minute's own extremes. Volume the feed did not tie to an update's
 * last traded quantity stays unknown-side; `coverage` is matched / total volume.
 */
export function footprintFromMinutes(minutes: FlowMinute[], options: FootprintOptions, meta: { provider: string; source: string }, now?: number): Footprint & { coverage: number } {
  const o = resolveOptions(options);
  if (o.timeframeS % 60 !== 0) throw new Error("footprint: broker-tick bars must be whole minutes");
  const dp = Math.max(decimals(o.tick), 0) + 2;
  const rowSize = Number((o.tick * o.rowTicks).toFixed(dp));
  const rejected: Footprint["rejected"] = [];
  const instrument = minutes[0]?.series ?? "";
  const done: FootprintBar[] = [];
  let a: Acc | null = null, lastT0 = -Infinity, matched = 0, total = 0, known = 0, unknown = 0;
  minutes.forEach((m, i) => {
    if (m.series !== instrument) throw new Error("footprint: one instrument at a time");
    if (!(m.t0 > lastT0)) { rejected.push({ index: i, reason: "out of order or repeated minute" }); return; }
    lastT0 = m.t0;
    const t0 = barStart(m.t0, o);
    if (a && a.t0 !== t0) { done.push(finalizeBar(a, o, rowSize, dp, true)); a = null; }
    if (!a) a = { t0, t1: t0 + o.timeframeS, open: m.o, high: m.h, low: m.l, close: m.c, rows: new Map(), run: 0, minDelta: 0, maxDelta: 0, events: 0 };
    a.high = Math.max(a.high, m.h); a.low = Math.min(a.low, m.l); a.close = m.c; a.events += m.events;
    a.minDelta = Math.min(a.minDelta, a.run + m.minDelta); a.maxDelta = Math.max(a.maxDelta, a.run + m.maxDelta);
    for (const [price, bid, ask, unk] of m.cells) {
      const key = rowOf(price, rowSize, dp);
      const r = a.rows.get(key) ?? { bid: 0, ask: 0, unknown: 0 };
      r.bid += bid; r.ask += ask; r.unknown += unk;
      a.rows.set(key, r);
      a.run += ask - bid; known += bid + ask; unknown += unk;
    }
    matched += m.matched; total += m.total;
  });
  const cur = a as Acc | null;
  if (cur) {
    if (now === undefined || now < cur.t1) done.push(finalizeBar(cur, o, rowSize, dp, false));
    else done.push(finalizeBar(cur, o, rowSize, dp, true));
  }
  const coverage = total > 0 ? matched / total : 0;
  return {
    basis: "broker-ticks",
    label: `Footprint from ${meta.provider} live feed updates (not every trade): ${Math.round(coverage * 100)}% of volume matched to an update's traded quantity; the rest is unknown side`,
    instrument,
    provenance: {
      provider: meta.provider, instrument: instrument || "none", exchange: instrument.split(":")[0] ?? "none", exchangeTime: null, receiptTime: minutes.at(-1)?.t0 ?? 0,
      quality: "approximation", freshness: "live", entitlement: "user-broker-session", nature: "approximated", calculationVersion: FOOTPRINT_VERSION,
      missing: ["individual trades between feed updates", "exchange aggressor flag"],
    },
    rowSize, options: o, bars: done, rejected,
    sideMethods: { [`${meta.source}-sided`]: known, [`${meta.source}-unknown`]: unknown },
    version: FOOTPRINT_VERSION, coverage,
  };
}

function summaryProvenance(p: Provenance | undefined, instrument: string, nature: "observed" | "approximated", missing: string[]): Provenance {
  return {
    provider: p?.provider ?? "none", instrument: instrument || "none", exchange: p?.exchange ?? "none", exchangeTime: null, receiptTime: p?.receiptTime ?? 0,
    quality: nature === "approximated" ? "approximation" : (p?.quality ?? "missing"), freshness: p?.freshness ?? "historical", entitlement: p?.entitlement ?? "none",
    nature, calculationVersion: FOOTPRINT_VERSION, missing: [...new Set([...(p?.missing ?? []), ...missing])],
  };
}

/** Footprint cells as B.03 histogram-cell primitives (time/price coordinates, provenance attached). */
export function footprintPrimitives(fp: Footprint): Primitive[] {
  const out: Primitive[] = [];
  for (const bar of fp.bars) {
    const max = Math.max(0, ...bar.cells.map((c) => c.volume));
    for (const c of bar.cells) out.push({ kind: "histogram-cell", t0: bar.t0, t1: bar.t1, p0: c.price, p1: Number((c.price + fp.rowSize).toFixed(8)), value: c.volume, max, provenance: fp.provenance });
  }
  return out;
}
