/**
 * XI.09 futures positioning helpers (pure): the price/OI matrix per contract, rollover share and basis change.
 * Shared by the futures research page and the XI.04 Futures and Options agents.
 */
import type { EodFutureRow } from "../market-data/data.ts";

const r2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

export type Positioning = "long buildup" | "short buildup" | "short covering" | "long unwinding" | "no change";

export const POSITIONING_NOTE = "A positioning inference from price and open-interest changes, not proof of any participant's intention: every contract has a buyer and a seller.";

/** The programme's matrix: price up + OI up = long buildup, down + up = short buildup, up + down = short covering, down + down = long unwinding. */
export function positioning(priceChangePct: number | null, oiChange: number): { label: Positioning; lean: "bullish" | "bearish" | "neutral"; text: string } | null {
  if (priceChangePct === null || !Number.isFinite(oiChange)) return null;
  if (priceChangePct === 0 || oiChange === 0) return { label: "no change", lean: "neutral", text: `Price ${priceChangePct === 0 ? "unchanged" : priceChangePct > 0 ? "up" : "down"}, OI ${oiChange === 0 ? "unchanged" : oiChange > 0 ? "up" : "down"}: no classification.` };
  const up = priceChangePct > 0, oiUp = oiChange > 0;
  const label: Positioning = up ? (oiUp ? "long buildup" : "short covering") : oiUp ? "short buildup" : "long unwinding";
  // Buildups carry the stronger lean; covering and unwinding are positions closing, so they lean only weakly.
  const lean = up ? "bullish" : "bearish";
  return { label, lean, text: `Price ${up ? "up" : "down"} ${Math.abs(priceChangePct).toFixed(2)}%, OI ${oiUp ? "up" : "down"} ${Math.abs(oiChange).toLocaleString("en-IN")}: ${label}.` };
}

export type ContractRow = {
  id: string; expiry: string; inst: "IDF" | "STF"; lot: number; price: number; priceChangePct: number | null;
  oi: number; oiChange: number; contracts: number; basis: number | null; positioning: ReturnType<typeof positioning>;
};

/** Every listed expiry of the underlying, near first, with its own positioning. */
export function contractRows(underlying: string, rows: readonly EodFutureRow[], spot: number | null, today: string): ContractRow[] {
  return rows.filter((r) => r.underlying === underlying && r.expiry >= today).sort((a, b) => (a.expiry < b.expiry ? -1 : 1)).map((r) => {
    const chg = r.prevClose ? r2(((r.close - r.prevClose) / r.prevClose) * 100) : null;
    return {
      id: `NFO:FUT:${underlying}:${r.expiry}`, expiry: r.expiry, inst: r.inst, lot: r.lot, price: r.close, priceChangePct: chg, oi: r.oi, oiChange: r.oiChange, contracts: r.contracts,
      basis: spot ? r2(r.close - spot) : null, positioning: positioning(chg, r.oiChange),
    };
  });
}

/** Share of open interest beyond the near month (the usual rollover measure), and the aggregate positioning. */
export function rollover(rows: readonly ContractRow[]): { pct: number | null; totalOi: number; note: string; aggregate: ReturnType<typeof positioning> } {
  const total = rows.reduce((s, r) => s + r.oi, 0);
  const later = rows.slice(1).reduce((s, r) => s + r.oi, 0);
  const pct = total > 0 && rows.length > 1 ? r2((later / total) * 100) : null;
  const near = rows[0];
  const agg = near ? positioning(near.priceChangePct, rows.reduce((s, r) => s + r.oiChange, 0)) : null;
  return {
    pct, totalOi: total, aggregate: agg,
    note: pct === null ? "Only one listed expiry: rollover is not measurable." : `${pct}% of futures open interest is in later expiries. The previous rollover is not stored, so the pace of the roll is not compared.`,
  };
}

/** Basis now against the previous session's basis (previous futures close minus the underlying's previous close). */
export function basisChange(near: { price: number; prevClose: number | null } | null, spot: number | null, prevSpot: number | null): { now: number | null; prev: number | null; change: number | null; state: "expanding" | "contracting" | "unchanged" | null; note: string } {
  const now = near && spot ? r2(near.price - spot) : null;
  const prev = near?.prevClose && prevSpot ? r2(near.prevClose - prevSpot) : null;
  if (now === null || prev === null) return { now, prev, change: null, state: null, note: "The previous session's basis needs the previous futures close and underlying close." };
  const change = r2(Math.abs(now) - Math.abs(prev));
  const state = change === null || Math.abs(change) < 0.005 ? "unchanged" : change > 0 ? "expanding" : "contracting";
  const flipped = Math.sign(now) !== Math.sign(prev) && now !== 0 && prev !== 0;
  return { now, prev, change, state, note: `Basis ${now} (${now >= 0 ? "premium" : "discount"}) against ${prev} the session before: ${state}${flipped ? `, and it flipped to a ${now >= 0 ? "premium" : "discount"}` : ""}.` };
}

