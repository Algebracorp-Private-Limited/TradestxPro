/**
 * DATA-003/004 writer for the per-contract history tables (migration 021). Kept free of server-only imports so it
 * can be exercised against a scratch database in tests; the daily ingest (lib/eod.ts) calls it.
 */
import type { Sql } from "postgres";
import { parseFoHistory } from "../eod-parse.ts";

/** Sessions of option history kept (FO_HISTORY_SESSIONS, default 20, at most 750); futures history is kept in full. */
export function foHistorySessions(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.FO_HISTORY_SESSIONS ?? 20);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, 750) : 20;
}

/**
 * Writes one session to fo_option_history and fo_future_history, when migration 021 has been applied (never
 * auto-created). Re-running a session replaces its rows. Option rows older than the kept sessions are pruned.
 */
export async function storeFoHistory(sql: Sql, d: string, text: string): Promise<{ options: number; futures: number } | null> {
  const [{ o, f }] = await sql<{ o: string | null; f: string | null }[]>`SELECT to_regclass('public.fo_option_history')::text AS o, to_regclass('public.fo_future_history')::text AS f`;
  if (!o || !f) return null;
  const { options, futures } = parseFoHistory(text);
  if (!options.length && !futures.length) return { options: 0, futures: 0 };
  const keep = foHistorySessions();
  await sql.begin(async (tx) => {
    await tx`DELETE FROM fo_option_history WHERE d = ${d}`;
    await tx`DELETE FROM fo_future_history WHERE d = ${d}`;
    for (let i = 0; i < options.length; i += 2000) await tx`INSERT INTO fo_option_history ${tx(options.slice(i, i + 2000).map((r) => ({ d, ...r })))}`;
    for (let i = 0; i < futures.length; i += 2000) await tx`INSERT INTO fo_future_history ${tx(futures.slice(i, i + 2000).map((r) => ({ d, ...r })))}`;
    await tx`DELETE FROM fo_option_history WHERE d < (SELECT min(d) FROM (SELECT DISTINCT d FROM fo_option_history ORDER BY d DESC LIMIT ${keep}) k)`;
  });
  return { options: options.length, futures: futures.length };
}

