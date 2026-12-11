/**
 * Order-book metrics from depth SNAPSHOTS (B.33).
 *
 * Every quantity here is RESTING liquidity displayed at the time of the snapshot, never executed volume. Changes
 * between two snapshots are computed differences, not exchange order events: Dhan publishes no incremental book
 * messages, so cancellations, modifications and fills cannot be told apart. `diffDepth` therefore labels its
 * output as derived.
 */
import type { DepthLevel, DepthSnapshot } from "../contracts/market-data.ts";

export type BookCheck = { ok: boolean; problems: string[] };

/** Structural checks: bids strictly descending, asks strictly ascending, non-negative sizes, uncrossed book. */
export function checkBook(s: DepthSnapshot, tick?: number): BookCheck {
  const problems: string[] = [];
  const mono = (xs: DepthLevel[], dir: 1 | -1, name: string) => {
    for (let i = 1; i < xs.length; i++) if (!((xs[i].price - xs[i - 1].price) * dir > 0)) problems.push(`${name} not strictly ${dir > 0 ? "ascending" : "descending"} at level ${i + 1}`);
  };
  mono(s.bids, -1, "bids");
  mono(s.asks, 1, "asks");
  for (const l of [...s.bids, ...s.asks]) {
    if (!(l.qty >= 0) || !(l.price > 0)) problems.push(`invalid level ${l.price}/${l.qty}`);
    if (l.orders !== undefined && l.orders > l.qty) problems.push(`more orders than quantity at ${l.price}`);
    if (tick && Math.abs(Math.round(l.price / tick) * tick - l.price) > tick * 1e-6) problems.push(`price ${l.price} off the ${tick} tick grid`);
  }
  if (s.bids[0] && s.asks[0] && s.bids[0].price >= s.asks[0].price) problems.push(`crossed or locked book (${s.bids[0].price} ≥ ${s.asks[0].price})`);
  return { ok: problems.length === 0, problems };
}

export type BookMetrics = {
  bestBid: number | null;
  bestAsk: number | null;
  spread: number | null;
  spreadTicks: number | null;
  mid: number | null;
  /** Size-weighted mid of the touch: (bid·askQty + ask·bidQty) / (bidQty + askQty). */
  microprice: number | null;
  /** (bid − ask) / (bid + ask) of displayed quantity over the first `depth` levels, in [−1, 1]. Resting liquidity only. */
  imbalance: number | null;
  bidQty: number;
  askQty: number;
  depth: number;
  basis: "resting-liquidity";
};

export function bookMetrics(s: DepthSnapshot, depth = 5, tick?: number): BookMetrics {
  const b = s.bids[0], a = s.asks[0];
  const bidQty = s.bids.slice(0, depth).reduce((x, l) => x + l.qty, 0);
  const askQty = s.asks.slice(0, depth).reduce((x, l) => x + l.qty, 0);
  const spread = b && a ? +(a.price - b.price).toFixed(10) : null;
  return {
    bestBid: b?.price ?? null,
    bestAsk: a?.price ?? null,
    spread,
    spreadTicks: spread !== null && tick ? Math.round(spread / tick) : null,
    mid: b && a ? (a.price + b.price) / 2 : null,
    microprice: b && a && b.qty + a.qty > 0 ? (b.price * a.qty + a.price * b.qty) / (b.qty + a.qty) : null,
    imbalance: bidQty + askQty > 0 ? (bidQty - askQty) / (bidQty + askQty) : null,
    bidQty,
    askQty,
    depth,
    basis: "resting-liquidity",
  };
}

export type LevelChange = { side: "bid" | "ask"; price: number; before: number; after: number; delta: number };
export type DepthDiff = {
  changes: LevelChange[];
  /** Always "snapshot-difference": not exchange add/modify/cancel events. */
  derived: "snapshot-difference";
  note: string;
};

/**
 * Per-price quantity differences between two snapshots of the same book. A level that leaves the visible window
 * is reported as `after: 0` with `outOfWindow` meaning it may still rest beyond the displayed depth.
 */
export function diffDepth(prev: DepthSnapshot, next: DepthSnapshot): DepthDiff & { outOfWindow: LevelChange[] } {
  const changes: LevelChange[] = [];
  const outOfWindow: LevelChange[] = [];
  for (const side of ["bid", "ask"] as const) {
    const a = side === "bid" ? prev.bids : prev.asks, b = side === "bid" ? next.bids : next.asks;
    const before = new Map(a.map((l) => [l.price, l.qty])), after = new Map(b.map((l) => [l.price, l.qty]));
    // Prices beyond the deepest displayed level of the next snapshot cannot be called removed.
    const edge = b.length ? b[b.length - 1].price : null;
    const beyond = (p: number) => edge !== null && b.length >= next.levels && (side === "bid" ? p < edge : p > edge);
    for (const p of new Set([...before.keys(), ...after.keys()])) {
      const x = before.get(p) ?? 0, y = after.get(p) ?? 0;
      if (x === y) continue;
      const c = { side, price: p, before: x, after: y, delta: y - x };
      if (!after.has(p) && beyond(p)) outOfWindow.push(c);
      else changes.push(c);
    }
  }
  changes.sort((u, v) => (u.side === v.side ? u.price - v.price : u.side === "bid" ? -1 : 1));
  return { changes, outOfWindow, derived: "snapshot-difference", note: "Differences between displayed snapshots; additions, cancellations, modifications and fills cannot be distinguished." };
}
