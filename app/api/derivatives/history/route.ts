import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { FO_HISTORY_SOURCE, FO_IV_MODEL, foBars, foIvSeries, foOiSeries, rollover } from "@/lib/market/fo-history-core";
import { futureHistory, futuresByUnderlying, hasFoHistory, optionHistory } from "@/lib/market/fo-history";

/**
 * DATA-003/004: stored end-of-day history of one NFO contract (`symbol=NFO:<token>`): daily bars and open interest
 * (observed), implied volatility for options (derived, with the model named), and rollover across expiries for
 * futures. Read-only; needs migration 021.
 */
export const GET = userHandler(async ({ req }) => {
  const symbol = new URL(req.url).searchParams.get("symbol") ?? "";
  const m = /^NFO:(\d{1,12})$/.exec(symbol);
  if (!m) return fail("symbol must be NFO:<contract token>.");
  const sql = await db();
  if (!(await hasFoHistory(sql))) return fail("Per-contract F&O history is not configured (migration 021).", 503);
  const [c] = await sql<{ underlying: string; expiry: Date; strike: string | null; option_type: "CE" | "PE" | null }[]>`
    SELECT underlying, expiry, strike, option_type FROM derivative_contracts WHERE exchange = 'NFO' AND token = ${m[1]}`;
  if (!c) return fail("Unknown contract.", 404);
  const expiry = c.expiry.toISOString().slice(0, 10);
  const strike = c.strike === null ? null : Number(c.strike);
  const contract = { underlying: c.underlying, expiry, strike, right: c.option_type };
  if (strike !== null && c.option_type) {
    const rows = await optionHistory(sql, { underlying: c.underlying, expiry, strike, right: c.option_type });
    const { bars, closeOnly } = foBars(rows);
    return json({ ok: true, symbol, contract, source: FO_HISTORY_SOURCE, sessions: rows.length, closeOnly, bars, oi: foOiSeries(rows), iv: { model: FO_IV_MODEL, derived: true, series: foIvSeries(rows, { expiry, strike, right: c.option_type }) } });
  }
  const rows = await futureHistory(sql, { underlying: c.underlying, expiry });
  const { bars, closeOnly } = foBars(rows);
  return json({ ok: true, symbol, contract, source: FO_HISTORY_SOURCE, sessions: rows.length, closeOnly, bars, oi: foOiSeries(rows), rollover: rollover(await futuresByUnderlying(sql, c.underlying)) });
});
