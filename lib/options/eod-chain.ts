// End-of-day option chain legs (OSC-04). Pure: takes the SQL client. When no broker supplies a live chain,
// the Options page pairs the listed strikes with the newest NSE F&O end-of-day session (fo_contracts) for
// that underlying and expiry: closing price, change against the previous close, open interest, its change
// and traded quantity. Nothing is estimated: bid/ask and depth do not exist in an end-of-day file and stay
// empty; a strike the session does not list stays empty.
import type postgres from "postgres";

type Sql = postgres.Sql;

export type EodLeg = {
  ltp: number; change: number | null; changePct: number | null;
  oi: number; oiChange: number; volume: number;
};
export type EodChain = {
  /** Session date (YYYY-MM-DD) of the rows, or null when the session has none for this expiry. */
  session: string | null;
  /** The session's underlying close (consistent with the option closes, used for model IV). */
  spot: number | null;
  /** Keyed `${strike}|${CE|PE}`, matching the live chain's leg keys. */
  legs: Map<string, EodLeg>;
};

export async function eodChainLegs(sql: Sql, underlying: string, expiry: string): Promise<EodChain> {
  const rows = await sql<{ d: Date; strike: number; opt: "CE" | "PE"; close: number; prev_close: number | null; underlying_px: number | null; oi_qty: number; oi_chg_qty: number; contracts: number; lot: number }[]>`
    SELECT d, strike, opt, close, prev_close, underlying_px, oi_qty, oi_chg_qty, contracts, lot
      FROM fo_contracts
     WHERE underlying = ${underlying} AND expiry = ${expiry}::date AND opt IN ('CE', 'PE')
       AND d = (SELECT max(d) FROM fo_contracts WHERE underlying = ${underlying} AND expiry = ${expiry}::date)
     ORDER BY strike, opt`;
  const legs = new Map<string, EodLeg>();
  let spot: number | null = null;
  for (const r of rows) {
    const change = r.prev_close !== null ? r.close - r.prev_close : null;
    legs.set(`${Number(r.strike)}|${r.opt}`, {
      ltp: r.close, change, changePct: r.prev_close ? (r.close / r.prev_close - 1) * 100 : null,
      oi: r.oi_qty, oiChange: r.oi_chg_qty,
      // Traded quantity (contracts × lot), the unit the live chains report.
      volume: r.contracts * r.lot,
    });
    if (spot === null && r.underlying_px) spot = r.underlying_px;
  }
  const d = rows[0]?.d;
  return { session: d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : null, spot, legs };
}
