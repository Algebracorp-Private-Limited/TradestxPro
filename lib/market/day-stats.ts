// Storage for NSE's daily PR bundle fields (migration 015, `equity_day_stats`). Takes `sql` as a parameter so the
// logic is testable without the server-only db module. Every function is a no-op when the table is absent.
import type { EquityDayStat } from "./nse-pr.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sql = any;

/** Calendar days of PR data kept: enough for 20-session averages with holidays and missed days. */
export const DAY_STATS_KEEP_DAYS = 90;
/**
 * Calendar days a row carrying a corporate-action indicator is kept: longer than the 52-week window, so a split or
 * bonus that distorts NSE's (unadjusted) 52-week range or the candle range is still known when screening 52-week moves.
 */
export const DAY_STATS_CA_KEEP_DAYS = 400;
/** Sessions of PR data the end-of-day job keeps loaded. */
export const DAY_STATS_SESSIONS = 25;

export async function hasDayStats(sql: Sql): Promise<boolean> {
  const [{ t }] = await sql`SELECT to_regclass('public.equity_day_stats')::text AS t`;
  return Boolean(t);
}

/** Replaces one session's rows (keeping any derived atr_ratio already stored) and prunes old sessions. */
export async function storeDayStats(sql: Sql, d: string, rows: EquityDayStat[]): Promise<number> {
  if (!(await hasDayStats(sql))) return 0;
  await sql.begin(async (tx: Sql) => {
    const keep = await tx`SELECT symbol, atr_ratio FROM equity_day_stats WHERE d = ${d} AND atr_ratio IS NOT NULL`;
    const atr = new Map<string, number>(keep.map((r: { symbol: string; atr_ratio: number }) => [r.symbol, r.atr_ratio]));
    await tx`DELETE FROM equity_day_stats WHERE d = ${d}`;
    const full = rows.map((r) => ({ ...r, atr_ratio: atr.get(r.symbol) ?? null }));
    for (let i = 0; i < full.length; i += 1000) {
      await tx`INSERT INTO equity_day_stats ${tx(full.slice(i, i + 1000), "symbol", "d", "series", "prev_close", "turnover", "trades", "high52", "low52", "mcap", "band_hit", "atr_ratio", "is_etf", "corp_ind")}`;
    }
    await tx`DELETE FROM equity_day_stats
             WHERE d < ${d}::date - ${DAY_STATS_KEEP_DAYS}::int
               AND (corp_ind IS NULL OR d < ${d}::date - ${DAY_STATS_CA_KEEP_DAYS}::int)`;
  });
  return rows.length;
}

/** Writes the snapshot build's ATR ratios for session `d` (inserting a row when the PR bundle for `d` is missing). */
export async function storeAtrRatios(sql: Sql, d: string, ratios: Map<string, number>): Promise<number> {
  if (!ratios.size || !(await hasDayStats(sql))) return 0;
  const symbols = [...ratios.keys()];
  const values = symbols.map((s) => ratios.get(s)!);
  await sql`
    INSERT INTO equity_day_stats (symbol, d, atr_ratio)
    SELECT s, ${d}::date, r FROM unnest(${symbols}::text[], ${values}::float8[]) AS t(s, r)
    ON CONFLICT (symbol, d) DO UPDATE SET atr_ratio = EXCLUDED.atr_ratio`;
  return symbols.length;
}

/** ATR(14) on the last bar divided by the mean ATR(14) of the previous `lookback` bars; null without enough bars. */
export function atrRatio(atr: number[], lookback = 50): number | null {
  const n = atr.length;
  const last = atr[n - 1];
  if (n < lookback + 1 || !Number.isFinite(last)) return null;
  let sum = 0;
  for (let i = n - 1 - lookback; i < n - 1; i++) {
    if (!Number.isFinite(atr[i])) return null;
    sum += atr[i];
  }
  const mean = sum / lookback;
  return mean > 0 ? last / mean : null;
}
