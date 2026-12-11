/**
 * Order-book analysis from depth SNAPSHOTS (B.41). Read-only, causal, and labelled for what it can and cannot show.
 *
 * Inputs: five- (or twenty-) level depth snapshots of ONE instrument in receipt order, plus, optionally, quote
 * snapshots of the same instrument (cumulative volume and last traded price) from the same recording.
 *
 * What the data cannot tell apart: a snapshot every few seconds shows the NET change in displayed size at a price.
 * Fills, cancellations, modifications and new orders in between are not observed separately, and there is no
 * order id, so queue position and true iceberg orders cannot be identified. Quote snapshots give traded volume per
 * interval and the last traded prices that were seen, not individual trades.
 *
 * Outputs:
 *  - `series`: spread, imbalance, mid and microprice per snapshot (B.33 `bookMetrics`).
 *  - `touch`: what happened to the previous best bid and best ask by the next snapshot, compared with trading seen in
 *    the same interval (when quotes are present).
 *  - `withdrawn`: unusually large displayed levels that left the book, or shrank to a quarter of their peak or less,
 *    before price reached them. Intent is not observable; this is not evidence of spoofing.
 *  - `refills`: touch episodes where the displayed size kept coming back while more volume traded at that price than
 *    was ever displayed — CONSISTENT WITH hidden or replenished size, and equally with new orders joining. Not an
 *    identified iceberg order. Each is reported at the snapshot where its conditions were first met (`knownAt`).
 *
 * Gaps longer than `maxGapS` break every comparison: nothing is inferred across a gap.
 */
import type { DepthLevel, DepthSnapshot, QuoteEvent } from "../contracts/market-data.ts";
import { bookMetrics } from "../microstructure/book.ts";

export const ORDERBOOK_VERSION = "xliquidity-orderbook-1";

export type OrderBookOptions = {
  /** A level is "large" when its size is at least `largeK` × the median displayed level size of that snapshot. */
  largeK?: number;
  /** Refill episodes: minimum number of times the displayed size came back after a reduction. */
  minRefills?: number;
  /** Refill episodes: minimum ratio of volume traded at the price to the largest size ever displayed there. */
  refillRatio?: number;
  /** Snapshots further apart than this are not compared. */
  maxGapS?: number;
  /** Prices are compared after rounding to this many decimals (default 6). */
  decimals?: number;
};

export type TradeBasis = "quote-snapshots" | "none";

export type TouchKind =
  | "added" // same best price, more displayed size
  | "reduced-with-trading" // same best price, less size, and a last traded price at it was seen in the interval
  | "reduced-without-trading" // same best price, less size, traded volume known and no trade at it was seen
  | "reduced" // same best price, less size, trading not known (no quotes)
  | "cleared-with-trading" // the best price left the book (price moved through it) with a trade at it seen
  | "cleared-without-trading" // left the book, traded volume known and no trade at it was seen
  | "cleared" // left the book, trading not known
  | "improved"; // a better price appeared in front of it

export type TouchEvent = {
  from: number;
  t: number;
  side: "bid" | "ask";
  price: number;
  before: number;
  after: number;
  kind: TouchKind;
  /** Volume traded in the interval (all prices), from cumulative-volume snapshots; null when unknown. */
  intervalVolume: number | null;
};

export type Withdrawal = {
  side: "bid" | "ask";
  price: number;
  peakQty: number;
  /** Size still displayed at the price afterwards (0 when the level left the book). */
  remaining: number;
  /** Median displayed level size of the snapshot in which the level first qualified as large. */
  medianAtStart: number;
  appearedAt: number;
  removedAt: number;
  lifetimeS: number;
  /** Distance from the same-side best price when it was last seen, in price units. */
  distance: number;
};

export type RefillEpisode = {
  side: "bid" | "ask";
  price: number;
  start: number;
  /** Snapshot time at which minRefills and refillRatio were first both met. */
  knownAt: number;
  end: number;
  ongoing: boolean;
  refills: number;
  maxDisplayed: number;
  /** Volume in intervals where EVERY last traded price seen was this price (a conservative attribution). */
  tradedAtPrice: number;
  ratio: number;
};

export type OrderBookAnalysis = {
  version: typeof ORDERBOOK_VERSION;
  instrument: string | null;
  snapshots: number;
  rejected: { index: number; reason: string }[];
  gaps: number;
  tradeBasis: TradeBasis;
  quotesUsed: number;
  series: { t: number; spread: number | null; imbalance: number | null; mid: number | null; microprice: number | null }[];
  touch: TouchEvent[];
  touchCounts: Record<TouchKind, number>;
  withdrawn: Withdrawal[];
  refills: RefillEpisode[];
  options: Required<OrderBookOptions>;
  basis: "resting-liquidity";
};

/** A large level counts as withdrawn when its displayed size falls to this fraction of its peak (or it leaves). */
export const WITHDRAW_FRACTION = 0.25;

const DEFAULTS: Required<OrderBookOptions> = { largeK: 3, minRefills: 2, refillRatio: 2, maxGapS: 30, decimals: 6 };

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

type Trading = { volume: number; prices: number[] } | null;

/** Trading between two receipt times from cumulative-volume quote snapshots (sorted, one instrument). */
function tradingBetween(qs: QuoteEvent[], t0: number, t1: number): Trading {
  if (!qs.length) return null;
  // Last quote at or before t: binary search.
  const lastAtOrBefore = (t: number) => {
    let lo = 0, hi = qs.length - 1, ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (qs[mid].p.receiptTime <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans;
  };
  const a = lastAtOrBefore(t0), b = lastAtOrBefore(t1);
  if (a < 0 || b < 0) return null;
  const dv = qs[b].cumVolume! - qs[a].cumVolume!;
  if (dv < 0) return null; // reset (new session)
  const prices: number[] = [];
  for (let i = a + 1; i <= b; i++) prices.push(qs[i].ltp);
  return { volume: dv, prices };
}

/** Analyses depth snapshots (one instrument) with optional quote snapshots of the same instrument. */
export function analyzeOrderBook(snaps: readonly DepthSnapshot[], quotes: readonly QuoteEvent[] = [], opts: OrderBookOptions = {}): OrderBookAnalysis {
  const o = { ...DEFAULTS, ...opts };
  const k = 10 ** o.decimals;
  const r = (p: number) => Math.round(p * k) / k;
  const rejected: OrderBookAnalysis["rejected"] = [];
  const xs: DepthSnapshot[] = [];
  let instrument: string | null = null;
  snaps.forEach((s, index) => {
    if (!Number.isFinite(s.p.receiptTime)) return rejected.push({ index, reason: "no receipt time" });
    if (instrument === null) instrument = s.p.instrument;
    else if (s.p.instrument !== instrument) return rejected.push({ index, reason: "another instrument" });
    const last = xs[xs.length - 1];
    if (last && s.p.receiptTime <= last.p.receiptTime) return rejected.push({ index, reason: "not after the previous snapshot" });
    xs.push(s);
  });
  const qs = quotes
    .filter((q) => q.p.instrument === instrument && Number.isFinite(q.cumVolume) && Number.isFinite(q.p.receiptTime))
    .slice()
    .sort((a, b) => a.p.receiptTime - b.p.receiptTime);
  const tradeBasis: TradeBasis = qs.length >= 2 ? "quote-snapshots" : "none";

  const series = xs.map((s) => {
    const m = bookMetrics(s, s.levels);
    return { t: s.p.receiptTime, spread: m.spread, imbalance: m.imbalance, mid: m.mid, microprice: m.microprice };
  });

  const touch: TouchEvent[] = [];
  const touchCounts = Object.fromEntries((["added", "reduced-with-trading", "reduced-without-trading", "reduced", "cleared-with-trading", "cleared-without-trading", "cleared", "improved"] as TouchKind[]).map((x) => [x, 0])) as Record<TouchKind, number>;
  const withdrawn: Withdrawal[] = [];
  const refills: RefillEpisode[] = [];
  let gaps = 0;

  // Large-level tracking per side: price → state. Episodes per side.
  type Track = { peak: number; median: number; appearedAt: number; lastSeen: number; distance: number; reached: boolean };
  const tracks = { bid: new Map<number, Track>(), ask: new Map<number, Track>() };
  type Ep = { price: number; start: number; last: number; refills: number; maxDisplayed: number; traded: number; wasReduced: boolean; knownAt: number | null };
  const eps: { bid: Ep | null; ask: Ep | null } = { bid: null, ask: null };
  const closeEp = (side: "bid" | "ask", ongoing: boolean) => {
    const e = eps[side];
    if (e && e.knownAt !== null) refills.push({ side, price: e.price, start: e.start, knownAt: e.knownAt, end: e.last, ongoing, refills: e.refills, maxDisplayed: e.maxDisplayed, tradedAtPrice: e.traded, ratio: e.maxDisplayed > 0 ? e.traded / e.maxDisplayed : 0 });
    eps[side] = null;
  };

  const levelsOf = (s: DepthSnapshot, side: "bid" | "ask"): DepthLevel[] => (side === "bid" ? s.bids : s.asks);

  for (let i = 0; i < xs.length; i++) {
    const cur = xs[i], prev = i > 0 ? xs[i - 1] : null;
    const t = cur.p.receiptTime;
    const gap = prev ? t - prev.p.receiptTime > o.maxGapS : false;
    if (gap) {
      gaps++;
      tracks.bid.clear(); tracks.ask.clear();
      closeEp("bid", false); closeEp("ask", false);
    }
    const tr: Trading = prev && !gap && tradeBasis !== "none" ? tradingBetween(qs, prev.p.receiptTime, t) : null;
    const seenAt = (p: number) => (tr ? tr.prices.some((x) => r(x) === p) : false);
    const allAt = (p: number) => (tr ? tr.prices.length > 0 && tr.prices.every((x) => r(x) === p) : false);
    const sizes = [...cur.bids, ...cur.asks].map((l) => l.qty).filter((q) => q > 0);
    const med = median(sizes);

    for (const side of ["bid", "ask"] as const) {
      const lv = levelsOf(cur, side);
      const best = lv[0] ? r(lv[0].price) : null;
      const now = new Map(lv.map((l) => [r(l.price), l.qty]));
      const better = (a: number, b: number) => (side === "bid" ? a > b : a < b);
      const deepest = lv.length ? r(lv[lv.length - 1].price) : null;
      // A price beyond the deepest displayed level of a full snapshot may still rest outside the window.
      const outside = (p: number) => deepest !== null && lv.length >= cur.levels && better(deepest, p);

      // Touch events and refill episodes.
      if (prev && !gap) {
        const pl = levelsOf(prev, side);
        if (pl[0] && best !== null) {
          const P = r(pl[0].price), before = pl[0].qty;
          const after = now.get(P) ?? 0;
          let kind: TouchKind | null = null;
          if (better(best, P)) kind = "improved";
          else if (best === P) {
            if (after > before) kind = "added";
            else if (after < before) kind = tr ? (seenAt(P) ? "reduced-with-trading" : "reduced-without-trading") : "reduced";
          } else kind = tr ? (seenAt(P) ? "cleared-with-trading" : "cleared-without-trading") : "cleared";
          if (kind) {
            touch.push({ from: prev.p.receiptTime, t, side, price: P, before, after, kind, intervalVolume: tr ? tr.volume : null });
            touchCounts[kind]++;
          }
          // Episode at the touch: continues while the best price stays P.
          const e = eps[side];
          if (best === P && e && e.price === P) {
            if (after < before) e.wasReduced = true;
            else if (after > before && e.wasReduced) { e.refills++; e.wasReduced = false; }
            e.maxDisplayed = Math.max(e.maxDisplayed, after);
            if (allAt(P)) e.traded += tr!.volume;
            e.last = t;
            if (e.knownAt === null && e.refills >= o.minRefills && e.maxDisplayed > 0 && e.traded >= o.refillRatio * e.maxDisplayed) e.knownAt = t;
          } else if (best !== P) closeEp(side, false);
        }
      }
      if (best !== null && (!eps[side] || eps[side]!.price !== best)) {
        if (eps[side]) closeEp(side, false);
        eps[side] = { price: best, start: t, last: t, refills: 0, maxDisplayed: now.get(best) ?? 0, traded: 0, wasReduced: false, knownAt: null };
      }

      // Large levels: start tracking when a level qualifies; report it if it leaves the window-visible book
      // before price reaches it.
      const tk = tracks[side];
      const opp = levelsOf(cur, side === "bid" ? "ask" : "bid")[0];
      for (const [p, q] of now) {
        const st = tk.get(p);
        const reachedNow = p === best || (opp ? (side === "bid" ? r(opp.price) <= p : r(opp.price) >= p) : false) || seenAt(p);
        if (st) {
          st.peak = Math.max(st.peak, q);
          st.lastSeen = t;
          st.distance = best === null ? 0 : Math.abs(best - p);
          if (reachedNow) st.reached = true;
        } else if (med > 0 && q >= o.largeK * med && p !== best && !reachedNow) {
          tk.set(p, { peak: q, median: med, appearedAt: t, lastSeen: t, distance: best === null ? 0 : Math.abs(best - p), reached: false });
        }
      }
      for (const [p, st] of [...tk]) {
        const q = now.get(p);
        if (q !== undefined) {
          if (st.reached) tk.delete(p);
          else if (q <= WITHDRAW_FRACTION * st.peak) {
            tk.delete(p);
            withdrawn.push({ side, price: p, peakQty: st.peak, remaining: q, medianAtStart: st.median, appearedAt: st.appearedAt, removedAt: t, lifetimeS: t - st.appearedAt, distance: best === null ? 0 : Math.abs(best - p) });
          }
          continue;
        }
        tk.delete(p);
        // Left the displayed book. Not a withdrawal if price reached it, if it traded, or if it may simply be outside the window.
        const crossed = best !== null && (side === "bid" ? best < p : best > p);
        if (st.reached || seenAt(p) || crossed || outside(p)) continue;
        withdrawn.push({ side, price: p, peakQty: st.peak, remaining: 0, medianAtStart: st.median, appearedAt: st.appearedAt, removedAt: t, lifetimeS: t - st.appearedAt, distance: st.distance });
      }
    }
  }
  closeEp("bid", true); closeEp("ask", true);
  refills.sort((a, b) => a.knownAt - b.knownAt);

  return {
    version: ORDERBOOK_VERSION, instrument, snapshots: xs.length, rejected, gaps, tradeBasis, quotesUsed: qs.length,
    series, touch, touchCounts, withdrawn, refills, options: o, basis: "resting-liquidity",
  };
}

/** Plain-language label for each touch kind. */
export const TOUCH_LABEL: Record<TouchKind, string> = {
  added: "More size at the same best price",
  "reduced-with-trading": "Less size; a trade at this price was seen",
  "reduced-without-trading": "Less size; no trade at this price was seen",
  reduced: "Less size; trading not known",
  "cleared-with-trading": "Best price left the book; a trade at it was seen",
  "cleared-without-trading": "Best price left the book; no trade at it was seen",
  cleared: "Best price left the book; trading not known",
  improved: "A better price appeared in front",
};
