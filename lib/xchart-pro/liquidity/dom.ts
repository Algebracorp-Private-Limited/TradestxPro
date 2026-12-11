/**
 * XLiquidity Depth of Market (B.39): a read-only price ladder from depth SNAPSHOTS.
 *
 * Every quantity is resting liquidity displayed at the time of the snapshot, never executed volume. The ladder shows
 * only the price levels the snapshot contains (5 for a broker quote; up to 20 or 200 from the depth feeds when
 * integrated); gaps between levels are not filled with zeros.
 *
 * Changes between two snapshots are derived differences of displayed quantity. The provider publishes no order
 * events, so a fall in quantity may be a fill, a cancellation or a modification, and the two snapshots may be several
 * seconds apart, with many changes in between. A change is reported only for prices inside the visible range of
 * BOTH snapshots on that side; a price that scrolled into or out of view gets `null`, never a fabricated add or pull.
 *
 * Nothing here sends orders: the ladder has no order-entry path (live trading stays disabled).
 */
import type { DepthLevel, DepthSnapshot } from "../contracts/market-data.ts";
import { bookMetrics, checkBook, type BookCheck, type BookMetrics } from "../microstructure/book.ts";

export const DOM_VERSION = "xliquidity-dom-1";

export type DomSide = { qty: number; orders?: number; cum: number; change: number | null };
export type DomRow = { price: number; bid?: DomSide; ask?: DomSide; best?: "bid" | "ask" };
export type DomLadder = {
  /** Highest price first: asks above, bids below. */
  rows: DomRow[];
  metrics: BookMetrics;
  check: BookCheck;
  /** Largest displayed quantity on either side, for bar scaling. */
  maxQty: number;
  maxCum: number;
  levels: { bids: number; asks: number };
  /** `derived-displayed-quantity` when a previous snapshot of the same instrument was supplied. */
  changeBasis: "derived-displayed-quantity" | null;
  instrument: string;
  receiptTime: number;
  exchangeTime: number | null;
  version: string;
};
export type DomOptions = { tick?: number; depth?: number };

const key = (p: number) => Math.round(p * 1e6);

function sideChanges(cur: DepthLevel[], prev: DepthLevel[] | undefined, dir: 1 | -1): (number | null)[] {
  if (!prev || !prev.length) return cur.map(() => null);
  const prevQty = new Map(prev.map((l) => [key(l.price), l.qty]));
  // Visible range of the previous snapshot on this side: from its best to its deepest level.
  const best = prev[0].price, deep = prev[prev.length - 1].price;
  const inPrev = (p: number) => (dir === -1 ? p <= best + 1e-9 && p >= deep - 1e-9 : p >= best - 1e-9 && p <= deep + 1e-9);
  return cur.map((l) => (inPrev(l.price) ? l.qty - (prevQty.get(key(l.price)) ?? 0) : null));
}

/** Builds the ladder for `snap`; `prev` (same instrument, earlier receipt time) enables the derived change column. */
export function domLadder(snap: DepthSnapshot, prev?: DepthSnapshot, o: DomOptions = {}): DomLadder {
  const usePrev = prev && prev.p.instrument === snap.p.instrument && prev.p.receiptTime <= snap.p.receiptTime ? prev : undefined;
  const bids = snap.bids.filter((l) => l.price > 0), asks = snap.asks.filter((l) => l.price > 0);
  const bCh = sideChanges(bids, usePrev?.bids.filter((l) => l.price > 0), -1);
  const aCh = sideChanges(asks, usePrev?.asks.filter((l) => l.price > 0), 1);
  const byPrice = new Map<number, DomRow>();
  const row = (price: number) => {
    const k = key(price);
    let r = byPrice.get(k);
    if (!r) byPrice.set(k, (r = { price }));
    return r;
  };
  let cum = 0, maxQty = 0, maxCum = 0;
  bids.forEach((l, i) => {
    cum += l.qty;
    row(l.price).bid = { qty: l.qty, orders: l.orders, cum, change: bCh[i] };
    maxQty = Math.max(maxQty, l.qty);
  });
  maxCum = cum;
  cum = 0;
  asks.forEach((l, i) => {
    cum += l.qty;
    row(l.price).ask = { qty: l.qty, orders: l.orders, cum, change: aCh[i] };
    maxQty = Math.max(maxQty, l.qty);
  });
  maxCum = Math.max(maxCum, cum);
  if (bids[0]) row(bids[0].price).best = "bid";
  if (asks[0]) row(asks[0].price).best = row(asks[0].price).best ? undefined : "ask"; // a locked/crossed level is flagged by checkBook
  const rows = [...byPrice.values()].sort((a, b) => b.price - a.price);
  return {
    rows,
    metrics: bookMetrics({ ...snap, bids, asks }, o.depth ?? 5, o.tick),
    check: checkBook(snap, o.tick),
    maxQty,
    maxCum,
    levels: { bids: bids.length, asks: asks.length },
    changeBasis: usePrev ? "derived-displayed-quantity" : null,
    instrument: snap.p.instrument,
    receiptTime: snap.p.receiptTime,
    exchangeTime: snap.p.exchangeTime,
    version: DOM_VERSION,
  };
}

/** Index of the last snapshot received at or before `t` (receipt time, UTC seconds); -1 if none. Causal lookup for replay. */
export function snapshotIndexAt(snaps: DepthSnapshot[], t: number): number {
  let lo = 0, hi = snaps.length - 1, ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (snaps[m].p.receiptTime <= t) { ans = m; lo = m + 1; } else hi = m - 1;
  }
  return ans;
}

export type Freshness = { ageS: number; state: "fresh" | "stale" | "closed" };
/**
 * Age of a snapshot at `nowS`. `stale` when older than `staleAfterS` during the session; `closed` outside NSE hours
 * (the ladder then shows the last snapshot, labelled).
 */
export function snapshotFreshness(receiptTime: number, nowS: number, sessionOpen: boolean, staleAfterS = 10): Freshness {
  const ageS = Math.max(0, nowS - receiptTime);
  return { ageS, state: !sessionOpen ? "closed" : ageS > staleAfterS ? "stale" : "fresh" };
}
