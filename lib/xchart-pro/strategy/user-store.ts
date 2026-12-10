/**
 * Server-side store for no-code builder strategies (Phase 4.1B.21) on migration 011. Pure database functions taking a
 * postgres client, so they run against a scratch database in tests; the route (app/api/charts/strategies) adds the
 * session and rate limit. Every write is validated by `checkUserStrategy` (strict shape + resolveStrategy); a user can
 * only ever read or write rows under their own user id. Last writer wins per strategy.
 */
import type postgres from "postgres";
import { MAX_USER_STRATEGIES, USER_PREFIX, checkUserStrategy } from "./builder.ts";
import type { StrategySpec } from "./spec.ts";

type Sql = postgres.Sql;
export type StoredStrategy = { spec: StrategySpec; modifiedAt: number };

export async function userStrategiesAvailable(sql: Sql): Promise<boolean> {
  const [r] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.user_strategies')::text AS t`;
  return Boolean(r?.t);
}

export const validUserStrategyId = (id: unknown): id is string => typeof id === "string" && id.startsWith(USER_PREFIX) && /^u-[a-z0-9-]{1,46}$/.test(id);

export async function listUserStrategies(sql: Sql, userId: number): Promise<StoredStrategy[]> {
  const rows = await sql<{ spec: StrategySpec; modified_at: string }[]>`SELECT spec, modified_at FROM user_strategies WHERE user_id = ${userId} ORDER BY modified_at DESC, strategy_id`;
  return rows.map((r) => ({ spec: r.spec, modifiedAt: Number(r.modified_at) }));
}

export type PutResult = { status: 200; modifiedAt: number; warnings: string[] } | { status: 400; errors: string[] } | { status: 409; error: string };

/** Creates or replaces one strategy. Refused beyond MAX_USER_STRATEGIES distinct strategies per user. */
export async function putUserStrategy(sql: Sql, userId: number, body: unknown, now = Date.now()): Promise<PutResult> {
  const spec = (body as { spec?: unknown } | null)?.spec;
  const c = checkUserStrategy(spec);
  if (!c.ok) return { status: 400, errors: c.errors };
  if (!validUserStrategyId(c.spec.id)) return { status: 400, errors: ["id invalid"] };
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('user_strategies'), ${userId}::int)`;
    const [n] = await tx<{ n: string }[]>`SELECT count(*) AS n FROM user_strategies WHERE user_id = ${userId} AND strategy_id <> ${c.spec.id}`;
    if (Number(n.n) >= MAX_USER_STRATEGIES) return { status: 409 as const, error: `at most ${MAX_USER_STRATEGIES} saved strategies; delete one first` };
    await tx`INSERT INTO user_strategies (user_id, strategy_id, spec, modified_at) VALUES (${userId}, ${c.spec.id}, ${tx.json(c.spec as never)}, ${now})
             ON CONFLICT (user_id, strategy_id) DO UPDATE SET spec = EXCLUDED.spec, modified_at = EXCLUDED.modified_at, updated_at = now()`;
    return { status: 200 as const, modifiedAt: now, warnings: c.warnings };
  }) as Promise<PutResult>;
}

export async function deleteUserStrategy(sql: Sql, userId: number, id: string): Promise<boolean> {
  const r = await sql`DELETE FROM user_strategies WHERE user_id = ${userId} AND strategy_id = ${id}`;
  return r.count > 0;
}
