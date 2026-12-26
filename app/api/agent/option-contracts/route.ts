import { db } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { underlyingChartSymbol } from "@/lib/options/chart-links";

export const dynamic = "force-dynamic";

/**
 * Listed option contracts of one underlying, for the contract dropdowns: live expiries, and for one expiry its
 * strikes with the CE/PE tokens and lot size, from the contract master (no prices). `close` is the underlying's last
 * end-of-day close (official NSE file), only to mark the strikes nearest the money; null when there is none.
 */
export const GET = adminHandler(async ({ req }) => {
  const sp = new URL(req.url).searchParams;
  const u = (sp.get("u") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9&-]{1,20}$/.test(u)) return fail("Choose an F&O underlying.");
  const expiry = sp.get("expiry");
  if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return fail("Bad expiry date.");
  const sql = await db();
  const expiries = (await sql<{ e: string }[]>`
    SELECT DISTINCT to_char(expiry, 'YYYY-MM-DD') AS e FROM derivative_contracts
     WHERE underlying = ${u} AND instrument_type IN ('OPTIDX', 'OPTSTK') AND expiry >= (now() AT TIME ZONE 'Asia/Kolkata')::date
     ORDER BY e`).map((r) => r.e);
  if (!expiries.length) return fail("No listed options for that underlying.", 404);
  const e = expiry && expiries.includes(expiry) ? expiry : expiries[0];
  const rows = await sql<{ strike: string; option_type: string; token: string; exchange: string; lot_size: number | null }[]>`
    SELECT strike::text AS strike, option_type, token, exchange, lot_size FROM derivative_contracts
     WHERE underlying = ${u} AND instrument_type IN ('OPTIDX', 'OPTSTK') AND expiry = ${e}
     ORDER BY strike, option_type`;
  const by = new Map<number, { strike: number; ce: string | null; pe: string | null }>();
  for (const r of rows) {
    const k = Number(r.strike);
    const s = by.get(k) ?? { strike: k, ce: null, pe: null };
    if (r.option_type === "CE") s.ce = r.token; else if (r.option_type === "PE") s.pe = r.token;
    by.set(k, s);
  }
  const [c] = await sql<{ c: string; d: string }[]>`
    SELECT c::text AS c, to_char(d, 'YYYY-MM-DD') AS d FROM candles WHERE series = ${underlyingChartSymbol(u, rows[0]?.exchange ?? "NFO")} ORDER BY d DESC LIMIT 1`;
  return json({
    ok: true, underlying: u, expiries, expiry: e, exchange: rows[0]?.exchange ?? "NFO", lot: rows[0]?.lot_size ?? null,
    close: c ? Number(c.c) : null, closeDate: c?.d ?? null, strikes: [...by.values()],
  });
});
