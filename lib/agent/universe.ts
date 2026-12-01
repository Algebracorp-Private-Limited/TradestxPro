import "server-only";
import { db } from "../db";
import { getConstituents } from "../constituents";
import { UNDERLYING_INDEX } from "../options/underlyings.ts";
import type { Universe } from "./scanplan.ts";

// The option universe for the agent: index options, and every F&O stock grouped by sector.
// Sector = the stock's NSE industry from the NIFTY 500 constituent file (index_constituents).

const g = globalThis as unknown as { __agentUniverse?: { at: number; v: Universe } };
const OTHER = "Other (not in NIFTY 500)";

export async function getUniverse(): Promise<Universe> {
  const hit = g.__agentUniverse;
  if (hit && Date.now() - hit.at < 3600_000) return hit.v;
  const sql = await db();
  const opts = await sql<{ underlying: string; name: string; is_index: boolean }[]>`
    SELECT underlying, min(underlying_name) AS name, bool_or(instrument_type = 'OPTIDX') AS is_index
      FROM derivative_contracts
     WHERE instrument_type IN ('OPTIDX', 'OPTSTK') AND expiry >= (now() AT TIME ZONE 'Asia/Kolkata')::date
     GROUP BY underlying ORDER BY underlying`;
  await getConstituents("NIFTY 500").catch(() => []); // refreshes industries when stale
  const ind = await sql<{ symbol: string; industry: string; name: string | null }[]>`
    SELECT DISTINCT ON (symbol) symbol, industry, name FROM index_constituents
     WHERE industry IS NOT NULL ORDER BY symbol, (index_key = 'NIFTY 500') DESC`;
  const industry = new Map(ind.map((r) => [r.symbol, r]));

  const order = Object.keys(UNDERLYING_INDEX);
  const indices = opts.filter((o) => o.is_index)
    .sort((a, b) => (order.indexOf(a.underlying) + 1 || 99) - (order.indexOf(b.underlying) + 1 || 99))
    .map((o) => ({ symbol: o.underlying, name: UNDERLYING_INDEX[o.underlying] ?? o.name }));
  const bySector = new Map<string, { symbol: string; name: string }[]>();
  for (const o of opts.filter((x) => !x.is_index)) {
    const meta = industry.get(o.underlying);
    const sector = meta?.industry ?? OTHER;
    if (!bySector.has(sector)) bySector.set(sector, []);
    bySector.get(sector)!.push({ symbol: o.underlying, name: meta?.name ?? o.name });
  }
  const sectors = [...bySector.entries()]
    .sort((a, b) => (a[0] === OTHER ? 1 : b[0] === OTHER ? -1 : a[0].localeCompare(b[0])))
    .map(([sector, stocks]) => ({ sector, stocks }));
  const v = { indices, sectors };
  if (opts.length) g.__agentUniverse = { at: Date.now(), v };
  return v;
}
