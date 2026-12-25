/**
 * XI.25A.03/05 durable discovery state on the migration 020 tables. Takes the client as a parameter (testable on a
 * scratch database). Every run is resumable: items are checkpoints; a crashed worker's claims expire and are retried;
 * failures back off; a lease stops two workers running the same job.
 */
import type { Sql } from "postgres";
import { TERMINAL_KINDS } from "../../agent/archive/store.ts";
import type { Lane, Outcome } from "./discovery.ts";

export type Readiness = { archive: boolean; multiAsset: boolean; jobs: boolean; missing: string[] };

/** Which migrations the pipeline needs are present (017 archive, 019 multi-asset archive, 020 job tables). */
export async function discoveryReady(sql: Sql): Promise<Readiness> {
  const [r] = await sql<{ a: string | null; i: string | null; j: string | null; l: string | null }[]>`
    SELECT to_regclass('public.agent_recommendations')::text AS a, to_regclass('public.agent_recommendations_once_per_day')::text AS i,
           to_regclass('public.xi_scan_items')::text AS j, to_regclass('public.xi_job_leases')::text AS l`;
  const missing = [!r.a && "017-recommendation-archive", !r.i && "019-archive-multi-asset", !(r.j && r.l) && "020-xi-discovery-jobs"].filter(Boolean) as string[];
  return { archive: Boolean(r.a), multiAsset: Boolean(r.i), jobs: Boolean(r.j && r.l), missing };
}

/** Takes or renews the lease `name` for `ms`; false when another holder's lease is still valid. */
export async function acquireLease(sql: Sql, name: string, holder: string, ms: number, now = new Date()): Promise<boolean> {
  const until = new Date(now.getTime() + ms);
  const r = await sql`INSERT INTO xi_job_leases (name, holder, acquired_at, expires_at) VALUES (${name}, ${holder}, ${now}, ${until})
    ON CONFLICT (name) DO UPDATE SET holder = EXCLUDED.holder, acquired_at = EXCLUDED.acquired_at, expires_at = EXCLUDED.expires_at
    WHERE xi_job_leases.expires_at < ${now} OR xi_job_leases.holder = ${holder}`;
  return r.count > 0;
}
export async function releaseLease(sql: Sql, name: string, holder: string): Promise<void> {
  await sql`DELETE FROM xi_job_leases WHERE name = ${name} AND holder = ${holder}`;
}
export async function heartbeat(sql: Sql, worker: string, info: unknown, now = new Date()): Promise<void> {
  await sql`INSERT INTO xi_worker_heartbeats (worker, at, info) VALUES (${worker}, ${now}, ${sql.json((info ?? {}) as never)})
    ON CONFLICT (worker) DO UPDATE SET at = EXCLUDED.at, info = EXCLUDED.info`;
}

export type RunRow = { id: number; lane: Lane; sessionDate: string; universe: string; status: string; blockedReason: string | null; startedAt: string; finishedAt: string | null;
  queued: number; scanned: number; qualified: number; rejected: number; watch: number; failed: number; note: string };
const toRun = (r: Record<string, unknown>): RunRow => ({
  id: Number(r.id), lane: r.lane as Lane, sessionDate: r.session_date instanceof Date ? r.session_date.toISOString().slice(0, 10) : String(r.session_date).slice(0, 10),
  universe: String(r.universe), status: String(r.status), blockedReason: (r.blocked_reason as string | null) ?? null,
  startedAt: (r.started_at as Date).toISOString(), finishedAt: r.finished_at ? (r.finished_at as Date).toISOString() : null,
  queued: Number(r.queued), scanned: Number(r.scanned), qualified: Number(r.qualified), rejected: Number(r.rejected), watch: Number(r.watch), failed: Number(r.failed), note: String(r.note ?? ""),
});

/** The run of `lane` for one session, created once; new universe members are added as queued items. */
export async function openRun(sql: Sql, userId: number, lane: Lane, sessionDate: string, universe: string, instruments: string[], note = ""): Promise<RunRow> {
  const key = `${lane}:${sessionDate}`;
  const [row] = await sql`INSERT INTO xi_scan_runs (user_id, run_key, lane, asset_class, session_date, universe, note) VALUES (${userId}, ${key}, ${lane}, ${lane}, ${sessionDate}, ${universe}, ${note})
    ON CONFLICT (user_id, run_key) DO UPDATE SET universe = EXCLUDED.universe, note = EXCLUDED.note RETURNING *`;
  const id = Number(row.id);
  if (instruments.length) {
    await sql`INSERT INTO xi_scan_items (run_id, instrument) SELECT ${id}, x FROM unnest(${instruments}::text[]) AS x ON CONFLICT DO NOTHING`;
  }
  return refreshCounts(sql, id);
}

/** Marks a run that cannot start (no universe, missing data source) with the reason; nothing is scanned. */
export async function blockRun(sql: Sql, userId: number, lane: Lane, sessionDate: string, universe: string, reason: string): Promise<RunRow> {
  const [row] = await sql`INSERT INTO xi_scan_runs (user_id, run_key, lane, asset_class, session_date, universe, status, blocked_reason, finished_at)
    VALUES (${userId}, ${`${lane}:${sessionDate}`}, ${lane}, ${lane}, ${sessionDate}, ${universe}, 'blocked', ${reason}, now())
    ON CONFLICT (user_id, run_key) DO UPDATE SET status = 'blocked', blocked_reason = EXCLUDED.blocked_reason, finished_at = now()
      WHERE xi_scan_runs.status IN ('running', 'blocked') AND xi_scan_runs.scanned = 0 RETURNING *`;
  if (row) return toRun(row);
  const [cur] = await sql`SELECT * FROM xi_scan_runs WHERE user_id = ${userId} AND run_key = ${`${lane}:${sessionDate}`}`;
  return toRun(cur);
}

export const MAX_ATTEMPTS = 3;

/** Failed items back off 1, 2, 4… minutes (at most an hour) and are retried up to MAX_ATTEMPTS times. */
/** Claims up to `n` due items: queued ones, retryable failures whose backoff has passed, and claims that expired (a crashed worker). */
export async function claimItems(sql: Sql, runId: number, holder: string, n: number, leaseMs: number, now = new Date()): Promise<{ instrument: string; attempts: number }[]> {
  const until = new Date(now.getTime() + leaseMs);
  // The selection is MATERIALIZED so it runs exactly once: as an IN (subquery) the planner may rescan it per row, and
  // each rescan would skip the rows the previous one locked, claiming far more than n.
  const rows = await sql<{ instrument: string; attempts: number }[]>`
    WITH picked AS MATERIALIZED (
      SELECT instrument FROM xi_scan_items
       WHERE run_id = ${runId} AND (status = 'queued'
          OR (status = 'failed' AND attempts < ${MAX_ATTEMPTS} AND next_attempt_at <= ${now})
          OR (status = 'scanning' AND claimed_until < ${now} AND attempts < ${MAX_ATTEMPTS}))
       ORDER BY attempts, instrument LIMIT ${n} FOR UPDATE SKIP LOCKED)
    UPDATE xi_scan_items i SET status = 'scanning', claimed_by = ${holder}, claimed_until = ${until}, attempts = i.attempts + 1
      FROM picked WHERE i.run_id = ${runId} AND i.instrument = picked.instrument
    RETURNING i.instrument, i.attempts`;
  return rows.map((r) => ({ instrument: r.instrument, attempts: Number(r.attempts) }));
}

const ITEM_STATUS: Record<Outcome, string> = { qualified: "qualified", withheld: "watch", watch: "watch", rejected: "rejected", insufficient: "rejected" };

export async function finishItem(sql: Sql, runId: number, instrument: string, r: { outcome: Outcome; reason: string; recIds: number[]; detail?: unknown }, now = new Date()): Promise<void> {
  await sql`UPDATE xi_scan_items SET status = ${ITEM_STATUS[r.outcome]}, scanned_at = ${now}, claimed_by = NULL, claimed_until = NULL, next_attempt_at = NULL,
      reason = ${r.reason.slice(0, 500)}, rec_id = ${r.recIds[0] ?? null}, detail = ${sql.json({ outcome: r.outcome, recIds: r.recIds, ...(r.detail ? { detail: r.detail } : {}) } as never)}
    WHERE run_id = ${runId} AND instrument = ${instrument}`;
}

export async function failItem(sql: Sql, runId: number, instrument: string, error: string, now = new Date()): Promise<void> {
  await sql`UPDATE xi_scan_items SET status = 'failed', claimed_by = NULL, claimed_until = NULL, reason = ${error.slice(0, 500)},
      next_attempt_at = ${now}::timestamptz + make_interval(secs => LEAST(3600, 60 * power(2, GREATEST(attempts - 1, 0)))::int)
    WHERE run_id = ${runId} AND instrument = ${instrument}`;
}

/** Returns a claimed item to the queue without spending an attempt (the batch ran out of time before reaching it). */
export async function releaseItem(sql: Sql, runId: number, instrument: string): Promise<void> {
  await sql`UPDATE xi_scan_items SET status = 'queued', claimed_by = NULL, claimed_until = NULL, attempts = GREATEST(attempts - 1, 0)
    WHERE run_id = ${runId} AND instrument = ${instrument} AND status = 'scanning'`;
}

/** Recomputes a run's counters from its items; the run completes when nothing is queued, in flight or retryable. */
export async function refreshCounts(sql: Sql, runId: number, now = new Date()): Promise<RunRow> {
  const [row] = await sql`
    WITH c AS (
      SELECT count(*) FILTER (WHERE status = 'queued' OR status = 'scanning' OR (status = 'failed' AND attempts < ${MAX_ATTEMPTS})) AS open,
             count(*) AS total,
             count(*) FILTER (WHERE status IN ('qualified', 'rejected', 'watch', 'skipped')) AS scanned,
             count(*) FILTER (WHERE status = 'qualified') AS qualified, count(*) FILTER (WHERE status = 'rejected') AS rejected,
             count(*) FILTER (WHERE status = 'watch') AS watch, count(*) FILTER (WHERE status = 'failed') AS failed
        FROM xi_scan_items WHERE run_id = ${runId})
    UPDATE xi_scan_runs r SET queued = c.total, scanned = c.scanned, qualified = c.qualified, rejected = c.rejected, watch = c.watch, failed = c.failed,
           status = CASE WHEN r.status IN ('blocked', 'cancelled') THEN r.status WHEN c.open = 0 AND c.total > 0 THEN 'completed' ELSE 'running' END,
           finished_at = CASE WHEN r.status NOT IN ('blocked', 'cancelled') AND c.open = 0 AND c.total > 0 THEN COALESCE(r.finished_at, ${now}) ELSE r.finished_at END
      FROM c WHERE r.id = ${runId} RETURNING r.*`;
  return toRun(row);
}

export async function runsFor(sql: Sql, userId: number, limit = 60): Promise<RunRow[]> {
  return (await sql`SELECT * FROM xi_scan_runs WHERE user_id = ${userId} ORDER BY started_at DESC LIMIT ${limit}`).map(toRun);
}

/** Items of a run, for drill-down (rejected and watch reasons included). */
export async function itemsFor(sql: Sql, runId: number, limit = 500) {
  return sql<{ instrument: string; status: string; attempts: number; reason: string | null; rec_id: string | null; scanned_at: Date | null }[]>`
    SELECT instrument, status, attempts, reason, rec_id, scanned_at FROM xi_scan_items WHERE run_id = ${runId} ORDER BY status, instrument LIMIT ${limit}`;
}

export type ActiveRec = { id: string; agent: string; instrument: string; underlying: string; horizon: string; action: string; entry: number | null; stop_loss: number | null; targets: number[];
  original: { entryZone?: { low: number; high: number } | null; contract?: { expiry?: string | null } | null }; research_date: Date; kinds: string[] | null };

/**
 * The archived discovery recommendations the live monitor follows: from the last 45 days and not closed. Shared by
 * the monitor and the archive verification, so the verification checks the monitor's own query.
 */
export async function activeDiscoveryRecs(sql: Sql, userId: number, now = new Date()): Promise<ActiveRec[]> {
  return sql<ActiveRec[]>`
    SELECT r.id, r.agent, r.instrument, r.underlying, r.horizon, r.action, r.entry, r.stop_loss, r.targets, r.original, r.research_date,
           (SELECT array_agg(e.kind ORDER BY e.version) FROM agent_recommendation_events e WHERE e.rec_id = r.id) AS kinds
      FROM agent_recommendations r
     WHERE r.user_id = ${userId} AND r.source = 'xi_discovery' AND r.research_date >= ${new Date(now.getTime() - 45 * 86_400_000)}
       AND NOT EXISTS (SELECT 1 FROM agent_recommendation_events e WHERE e.rec_id = r.id AND e.kind IN ('POSITION_CLOSED', 'NOT_TRIGGERED', 'EXPIRED', 'CANCELLED', 'FAILED', 'SUPERSEDED', 'EXIT', 'STOP_HIT'))
     ORDER BY r.id DESC LIMIT 200`;
}

export const LEGACY_SOURCES = ["scan_signal", "scan_strategy", "scan_equity"];

/**
 * XI.25A.05: an active recommendation the legacy agent cron (the Options Agent and Equity Agent scans) already
 * recorded today for the same agent, underlying and direction. Discovery does not record the idea a second time.
 * With `sources: ["xi_discovery"]` the legacy Equity Agent asks the reverse question.
 */
export async function legacyCover(sql: Sql, userId: number, c: { agent: string; underlying: string; action: string }, day: string, sources: string[] = LEGACY_SOURCES): Promise<number | null> {
  const verb = c.action.split(" ")[0];
  const [r] = await sql<{ id: number }[]>`SELECT r.id FROM agent_recommendations r
    WHERE r.user_id = ${userId} AND r.agent = ${c.agent} AND r.underlying = ${c.underlying} AND r.research_date = ${day}
      AND r.source IN ${sql(sources)} AND split_part(r.action, ' ', 1) = ${verb}
      AND NOT EXISTS (SELECT 1 FROM agent_recommendation_events e WHERE e.rec_id = r.id AND e.kind IN ${sql(TERMINAL_KINDS)})
    ORDER BY r.id LIMIT 1`;
  return r ? Number(r.id) : null;
}

/** Epoch ms of the dedicated discovery scheduler's last tick, or null when it has never run. */
export async function discoverySchedulerBeat(sql: Sql): Promise<number | null> {
  const [r] = await sql<{ at: Date }[]>`SELECT at FROM xi_worker_heartbeats WHERE worker = 'discovery:scheduler'`.catch(() => []);
  return r ? new Date(r.at).getTime() : null;
}

export async function heartbeats(sql: Sql) {
  return sql<{ worker: string; at: Date; info: unknown }[]>`SELECT worker, at, info FROM xi_worker_heartbeats ORDER BY at DESC LIMIT 20`;
}
