/**
 * DATA-003/004 pure helpers over stored per-contract F&O history (migration 021). Observed values pass through
 * unchanged; implied volatility is derived with a named model and labelled as derived.
 */
import { impliedVol, type Right } from "../options/bs.ts";
import { RISK_FREE_RATE, yearsToExpiryAt } from "../options/conventions.ts";

export type FoHistoryRow = {
  d: string; open: number | null; high: number | null; low: number | null; close: number; settle: number | null;
  underlying_px: number | null; oi_qty: number; oi_chg_qty: number; contracts: number; lot: number;
};
export type FoBar = { t: number; o: number; h: number; l: number; c: number; v: number };

export const FO_HISTORY_SOURCE = "NSE F&O bhavcopy (end of day, stored per contract)";
export const FO_IV_MODEL = `Black-Scholes, lib/options/bs.ts; r ${(RISK_FREE_RATE * 100).toFixed(1)}%, q 0; spot = the bhavcopy's underlying price; time from the 15:30 IST session close to 15:30 IST on expiry`;

/** Session close at 15:30 IST (10:00 UTC) of an ISO date, as the bar time. */
export const sessionClose = (d: string) => new Date(`${d}T10:00:00Z`);

/**
 * Daily bars from sessions with a published range. Sessions with no trades carry a close (often the settlement)
 * but no range; they are left out of the bars and counted, never drawn as invented flat bars. Volume is contracts
 * times lot size (quantity). Bar times are the session date at 00:00 UTC, as for the stored equity candles.
 */
export function foBars(rows: FoHistoryRow[]): { bars: FoBar[]; closeOnly: number } {
  const bars: FoBar[] = [];
  let closeOnly = 0;
  for (const r of [...rows].sort((a, b) => a.d.localeCompare(b.d))) {
    if (r.open === null || r.high === null || r.low === null || !(r.contracts > 0)) { closeOnly++; continue; }
    bars.push({ t: Math.floor(Date.parse(`${r.d}T00:00:00Z`) / 1000), o: r.open, h: r.high, l: r.low, c: r.close, v: r.contracts * (r.lot || 1) });
  }
  return { bars, closeOnly };
}

/** Open interest by session, observed. */
export const foOiSeries = (rows: FoHistoryRow[]) => [...rows].sort((a, b) => a.d.localeCompare(b.d)).map((r) => ({ d: r.d, oi: r.oi_qty, change: r.oi_chg_qty }));

/** Implied volatility of each traded session's close, derived (null where no traded price or out of bounds). */
export function foIvSeries(rows: FoHistoryRow[], c: { expiry: string; strike: number; right: Right }): { d: string; iv: number | null }[] {
  return [...rows].sort((a, b) => a.d.localeCompare(b.d)).map((r) => {
    if (!(r.contracts > 0) || !(r.close > 0) || !(r.underlying_px && r.underlying_px > 0)) return { d: r.d, iv: null };
    const T = yearsToExpiryAt(c.expiry, sessionClose(r.d));
    const v = impliedVol(r.close, { S: r.underlying_px, K: c.strike, T, r: RISK_FREE_RATE, right: c.right });
    return { d: r.d, iv: Number.isFinite(v) ? v : null };
  });
}

/**
 * Futures rollover: for each session, the near contract (earliest unexpired expiry) and the next, with the
 * calendar spread and the share of open interest in the next contract. Uses observed closes and OI only.
 */
export function rollover(rows: (FoHistoryRow & { expiry: string })[]): { d: string; near: string; next: string | null; spread: number | null; nextOiShare: number | null }[] {
  const byDay = new Map<string, (FoHistoryRow & { expiry: string })[]>();
  for (const r of rows) byDay.set(r.d, [...(byDay.get(r.d) ?? []), r]);
  return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, rs]) => {
    const live = rs.filter((r) => r.expiry >= d).sort((a, b) => a.expiry.localeCompare(b.expiry));
    const [n, x] = live;
    if (!n) return { d, near: "", next: null, spread: null, nextOiShare: null };
    const tot = (n.oi_qty || 0) + (x?.oi_qty || 0);
    return { d, near: n.expiry, next: x?.expiry ?? null, spread: x ? x.close - n.close : null, nextOiShare: x && tot > 0 ? x.oi_qty / tot : null };
  });
}
