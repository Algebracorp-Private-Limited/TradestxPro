/**
 * Server-side store for named saved charts (added with B.31) on migration 012. Pure database functions taking a
 * postgres client, so they run against a scratch database in tests; the route (app/api/charts/saved) adds the session
 * and rate limit. Every write is validated by `checkSavedChart`; a user only ever reads or writes their own rows.
 * Names are unique per user, ignoring case. Last writer wins per chart.
 */
import type postgres from "postgres";
import { MAX_SAVED_CHARTS, checkSavedChart, type ChartSetup, type SavedChart } from "./chart-grid.ts";

type Sql = postgres.Sql;

export async function savedChartsAvailable(sql: Sql): Promise<boolean> {
  const [r] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.saved_charts')::text AS t`;
  return Boolean(r?.t);
}

export async function listSavedCharts(sql: Sql, userId: number): Promise<SavedChart[]> {
  const rows = await sql<{ chart_id: string; name: string; setup: ChartSetup; modified_at: string }[]>`
    SELECT chart_id, name, setup, modified_at FROM saved_charts WHERE user_id = ${userId} ORDER BY lower(name), chart_id`;
  return rows.map((r) => ({ id: r.chart_id, name: r.name, setup: r.setup, modifiedAt: Number(r.modified_at) }));
}

export type PutChartResult = { status: 200; modifiedAt: number } | { status: 400; errors: string[] } | { status: 409; error: string };

/** Creates or replaces one saved chart. Refused beyond MAX_SAVED_CHARTS charts, or when another chart has the name. */
export async function putSavedChart(sql: Sql, userId: number, body: unknown, now = Date.now()): Promise<PutChartResult> {
  const c = checkSavedChart((body as { chart?: unknown } | null)?.chart);
  if (!c.ok) return { status: 400, errors: c.errors };
  const { id, name, setup } = c.chart;
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('saved_charts'), ${userId}::int)`;
    const [clash] = await tx<{ n: string }[]>`SELECT count(*) AS n FROM saved_charts WHERE user_id = ${userId} AND chart_id <> ${id} AND lower(name) = lower(${name})`;
    if (Number(clash.n) > 0) return { status: 409 as const, error: `A saved chart named "${name}" already exists` };
    const [n] = await tx<{ n: string }[]>`SELECT count(*) AS n FROM saved_charts WHERE user_id = ${userId} AND chart_id <> ${id}`;
    if (Number(n.n) >= MAX_SAVED_CHARTS) return { status: 409 as const, error: `At most ${MAX_SAVED_CHARTS} saved charts; delete one first` };
    await tx`INSERT INTO saved_charts (user_id, chart_id, name, setup, modified_at) VALUES (${userId}, ${id}, ${name}, ${tx.json(setup as never)}, ${now})
             ON CONFLICT (user_id, chart_id) DO UPDATE SET name = EXCLUDED.name, setup = EXCLUDED.setup, modified_at = EXCLUDED.modified_at, updated_at = now()`;
    return { status: 200 as const, modifiedAt: now };
  }) as Promise<PutChartResult>;
}

export async function deleteSavedChart(sql: Sql, userId: number, id: string): Promise<boolean> {
  const r = await sql`DELETE FROM saved_charts WHERE user_id = ${userId} AND chart_id = ${id}`;
  return r.count > 0;
}
