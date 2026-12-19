// Listed option underlyings for the finder (OSC-02). Pure: the SQL client and "today" (India) are passed in.
// The universe comes from the broker contract master (derivative_contracts), never from a hardcoded list,
// and only underlyings with at least one live expiry (expiry >= today) are returned. For each: the nearest
// live expiry, the number of live expiries and the lot size of the nearest expiry's contracts.
import type postgres from "postgres";
import { UNDERLYING_INDEX } from "./underlyings.ts";
import type { FinderItem } from "./finder.ts";

type Sql = postgres.Sql;

export type UnderlyingList = { indices: FinderItem[]; stocks: FinderItem[] };

export async function listOptionUnderlyings(sql: Sql, today: string): Promise<UnderlyingList> {
  const rows = await sql<{ underlying: string; exchange: string; name: string; is_index: boolean; nearest: string; expiries: number; lot: number | null }[]>`
    SELECT underlying, exchange, min(underlying_name) AS name, bool_or(instrument_type = 'OPTIDX') AS is_index,
           to_char(min(expiry), 'YYYY-MM-DD') AS nearest, count(DISTINCT expiry)::int AS expiries,
           -- lot size of the nearest live expiry (one pass; the largest if that expiry lists more than one)
           (array_agg(lot_size ORDER BY expiry, lot_size DESC))[1]::int AS lot
      FROM derivative_contracts
     WHERE instrument_type IN ('OPTIDX', 'OPTSTK') AND expiry >= ${today}::date
     GROUP BY underlying, exchange ORDER BY underlying, exchange`;
  const order = Object.keys(UNDERLYING_INDEX);
  const item = (r: (typeof rows)[number]): FinderItem => ({
    symbol: r.underlying, name: r.name, exchange: r.exchange, kind: r.is_index ? "index" : "stock",
    nearestExpiry: r.nearest, expiries: r.expiries, lotSize: r.lot,
    ...(r.is_index ? { hasMembers: Boolean(UNDERLYING_INDEX[r.underlying]) } : {}),
  });
  return {
    indices: rows.filter((r) => r.is_index)
      .sort((a, b) => (order.indexOf(a.underlying) + 1 || 99) - (order.indexOf(b.underlying) + 1 || 99) || a.underlying.localeCompare(b.underlying))
      .map(item),
    stocks: rows.filter((r) => !r.is_index).map(item),
  };
}
