/**
 * Normalisation of decoded Dhan packets into the B.03 market-data contracts (B.33).
 *
 * - Every object carries Provenance: provider Dhan, nature "observed", freshness "live", entitlement
 *   "user-broker-session" (the subscriber's own session; display to that user only).
 * - receiptTime is OUR clock. exchangeTime comes from the packet's LTT, an epoch-seconds field whose time zone is
 *   not documented (the SDK prints it as UTC; Dhan's IST-local convention is unverified). The offset is therefore a
 *   parameter (`lttOffsetS`, default 0) set from the owner's probe, never assumed.
 * - A quote packet is a snapshot: it becomes a QuoteEvent, never a TradeEvent.
 */
import type { DepthLevel, DepthSnapshot, OIObservation, QuoteEvent } from "../contracts/market-data.ts";
import type { Provenance } from "../contracts/provenance.ts";
import type { DepthSide, FeedPacket } from "./dhan-codec.ts";

export type NormalizeOptions = { receiptTime: number; lttOffsetS?: number; sequence?: number };

const prov = (segment: string, securityId: number, o: NormalizeOptions, exchangeTime: number | null, missing: string[] = []): Provenance => ({
  provider: "Dhan",
  instrument: `${segment}:${securityId}`,
  exchange: segment,
  exchangeTime,
  receiptTime: o.receiptTime,
  ...(o.sequence !== undefined ? { sequence: o.sequence } : {}),
  quality: "provider",
  freshness: "live",
  entitlement: "user-broker-session",
  nature: "observed",
  missing,
});

const exTime = (ltt: number, o: NormalizeOptions) => (ltt > 0 ? ltt - (o.lttOffsetS ?? 0) : null);

export type Normalized =
  | { type: "quote"; quote: QuoteEvent }
  | { type: "depth"; depth: DepthSnapshot }
  | { type: "oi"; oi: OIObservation }
  | { type: "reference"; prevClose: number; prevOi: number; p: Provenance }
  | { type: "none" };

/** One packet → zero or more contract objects (a full packet yields a quote, a 5-level depth snapshot and OI). */
export function normalizeFeedPacket(pk: FeedPacket, o: NormalizeOptions): Normalized[] {
  switch (pk.kind) {
    case "ticker":
      return [{ type: "quote", quote: { p: prov(pk.segment, pk.securityId, o, exTime(pk.ltt, o), ["ltq", "volume", "bid", "ask"]), ltp: pk.ltp, ltt: pk.ltt } }];
    case "quote":
      return [{ type: "quote", quote: { p: prov(pk.segment, pk.securityId, o, exTime(pk.ltt, o), ["bid", "ask"]), ltp: pk.ltp, ltq: pk.ltq, ltt: pk.ltt, cumVolume: pk.volume } }];
    case "oi":
      return [{ type: "oi", oi: { p: prov(pk.segment, pk.securityId, o, null), oi: pk.oi } }];
    case "prev-close":
      return [{ type: "reference", prevClose: pk.prevClose, prevOi: pk.prevOi, p: prov(pk.segment, pk.securityId, o, null) }];
    case "full": {
      const p = prov(pk.segment, pk.securityId, o, exTime(pk.ltt, o));
      const lvl = pk.depth;
      const bids: DepthLevel[] = lvl.filter((l) => l.bidPrice > 0 && l.bidQty > 0).map((l) => ({ price: l.bidPrice, qty: l.bidQty, orders: l.bidOrders }));
      const asks: DepthLevel[] = lvl.filter((l) => l.askPrice > 0 && l.askQty > 0).map((l) => ({ price: l.askPrice, qty: l.askQty, orders: l.askOrders }));
      const out: Normalized[] = [
        { type: "quote", quote: { p, ltp: pk.ltp, ltq: pk.ltq, ltt: pk.ltt, cumVolume: pk.volume, bid: bids[0]?.price, ask: asks[0]?.price, bidQty: bids[0]?.qty, askQty: asks[0]?.qty, ...(pk.segment.endsWith("FNO") ? { oi: pk.oi } : {}) } },
        { type: "depth", depth: { p, bids, asks, levels: 5 } },
      ];
      if (pk.segment.endsWith("FNO")) out.push({ type: "oi", oi: { p, oi: pk.oi } });
      return out;
    }
    default:
      return [{ type: "none" }];
  }
}

/**
 * The 20/200-level feeds send bid and ask sides as separate messages. The assembler keeps the latest side of each
 * instrument and emits a snapshot when both sides are known. If the two sides were received more than `maxSkewS`
 * apart, the snapshot is marked stale (one side may describe an older book). Sides are never invented.
 */
export class DepthAssembler {
  private sides = new Map<string, { bid?: { s: DepthSide; t: number }; ask?: { s: DepthSide; t: number } }>();
  private readonly levels: 20 | 200;
  private readonly maxSkewS: number;
  constructor(levels: 20 | 200, maxSkewS = 1) { this.levels = levels; this.maxSkewS = maxSkewS; }

  push(side: DepthSide, receiptTime: number): DepthSnapshot | null {
    const k = `${side.segment}:${side.securityId}`;
    const e = this.sides.get(k) ?? {};
    e[side.side] = { s: side, t: receiptTime };
    this.sides.set(k, e);
    if (!e.bid || !e.ask) return null;
    const skew = Math.abs(e.bid.t - e.ask.t);
    const stale = skew > this.maxSkewS;
    const p: Provenance = {
      provider: "Dhan", instrument: k, exchange: side.segment, exchangeTime: null, receiptTime: Math.max(e.bid.t, e.ask.t),
      quality: stale ? "stale" : "provider", freshness: "live", entitlement: "user-broker-session", nature: "observed",
      missing: stale ? [`sides received ${skew.toFixed(3)} s apart`] : [],
    };
    return { p, bids: e.bid.s.levels.map((l) => ({ ...l })), asks: e.ask.s.levels.map((l) => ({ ...l })), levels: this.levels };
  }

  forget(segment: string, securityId: number) {
    this.sides.delete(`${segment}:${securityId}`);
  }
}
