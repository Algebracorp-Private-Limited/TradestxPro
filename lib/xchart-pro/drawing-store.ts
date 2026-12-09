/**
 * Server-side drawing store (Phase 4.1B.16) on migration 010. Pure database functions taking a postgres client, so
 * they run against a scratch database in tests; the route (app/api/charts/drawings) adds the session and rate limit.
 *
 * Protocol (per user and chart):
 * - read: the full live set, or with `since` only the rows (live or tombstone) whose version is greater. When
 *   tombstones newer than `since` have been purged, the full set is returned with `full: true`.
 * - write: a batch of upserts and deletes, each with the version the client last saw (0 = new). All or nothing: if any
 *   row's current version differs, nothing is written and 409 returns the server's copy of every conflicting row.
 *   Otherwise the chart revision goes up by one and every written row gets that revision as its version.
 * Every instance is validated (schema and drawing geometry); ownership, chart and instrument are rewritten by the
 * server. A user can only ever read or write rows under their own user id.
 *
 * Methodology: docs/project/XCHART_PERSISTENCE_SYNC_METHODOLOGY.md.
 */
import type postgres from "postgres";
import { MAX_DRAWINGS, validateInstance, type DrawingInstance, type InstrumentRef } from "./instance.ts";

type Sql = postgres.Sql;

export const MAX_OPS = 200;
export const MAX_BODY_BYTES = 1_000_000;
export const TOMBSTONE_TTL_MS = 30 * 86_400_000;
export const CHART_ID = "xchart-pro";

export async function drawingsAvailable(sql: Sql): Promise<boolean> {
  const [r] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.chart_drawings')::text AS t`;
  return Boolean(r?.t);
}

/** Chart key = the /charts symbol, e.g. "NSEIDX:NIFTY 50". */
export function validChartKey(k: unknown): k is string {
  return typeof k === "string" && k.length >= 1 && k.length <= 128 && /^[A-Z0-9_]{1,16}:[^\u0000-\u001f\u007f]{1,110}$/.test(k);
}
export const instrumentOfKey = (k: string): InstrumentRef => ({ exchange: k.split(":")[0], symbol: k.split(":").slice(1).join(":") });
export const ownerOf = (userId: number) => `user-${userId}`;

/** A row as clients see it; tombstones carry `deletedAt` (ms) so clients can compare it with their own edits. */
export type ChangeRow = { id: string; version: number; deleted: boolean; data: DrawingInstance | null; deletedAt?: number };
type Row = { drawing_id: string; version: string; deleted: boolean; data: DrawingInstance | null; modified_at: string };
const toChange = (r: Row): ChangeRow => ({ id: r.drawing_id, version: Number(r.version), deleted: r.deleted, data: r.data, ...(r.deleted ? { deletedAt: Number(r.modified_at) } : {}) });
export type ReadResult = { revision: number; full: boolean; changes: ChangeRow[] };

export async function readDrawings(sql: Sql, userId: number, chart: string, since?: number): Promise<ReadResult> {
  const [set] = await sql<{ revision: string; purged_revision: string }[]>`SELECT revision, purged_revision FROM chart_drawing_sets WHERE user_id = ${userId} AND chart_key = ${chart}`;
  if (!set) return { revision: 0, full: true, changes: [] };
  const revision = Number(set.revision), purged = Number(set.purged_revision);
  const full = since === undefined || since < purged || since > revision;
  const rows = full
    ? await sql<Row[]>`
        SELECT drawing_id, version, deleted, data, modified_at FROM chart_drawings WHERE user_id = ${userId} AND chart_key = ${chart} AND NOT deleted ORDER BY (data->>'layerOrder')::float, drawing_id`
    : await sql<Row[]>`
        SELECT drawing_id, version, deleted, data, modified_at FROM chart_drawings WHERE user_id = ${userId} AND chart_key = ${chart} AND version > ${since} ORDER BY version, drawing_id`;
  return { revision, full, changes: rows.map(toChange) };
}

export type WriteOp = { id: string; baseVersion: number; drawing?: DrawingInstance; delete?: boolean };
export type WriteBody = { ops: WriteOp[] };
export type WriteResult =
  | { status: 200; revision: number; versions: Record<string, number> }
  | { status: 409; revision: number; conflicts: ChangeRow[] }
  | { status: 400; error: string };

/** Validates a write batch; returns the problem or the normalised ops (ownership and chart rewritten). */
export function checkOps(body: unknown, userId: number, chart: string): { error: string } | { ops: WriteOp[] } {
  const ops = (body as WriteBody | null)?.ops;
  if (!Array.isArray(ops) || !ops.length) return { error: "ops must be a non-empty list" };
  if (ops.length > MAX_OPS) return { error: `at most ${MAX_OPS} changes per request` };
  const seen = new Set<string>(), out: WriteOp[] = [];
  for (const [k, op] of ops.entries()) {
    if (!op || typeof op !== "object" || typeof op.id !== "string" || !/^[A-Za-z0-9_.:-]{1,64}$/.test(op.id)) return { error: `change ${k}: invalid drawing id` };
    if (seen.has(op.id)) return { error: `change ${k}: drawing ${op.id} appears twice` };
    seen.add(op.id);
    if (!Number.isSafeInteger(op.baseVersion) || op.baseVersion < 0) return { error: `change ${k}: baseVersion must be a non-negative integer` };
    if (op.delete === true) {
      out.push({ id: op.id, baseVersion: op.baseVersion, delete: true });
      continue;
    }
    const d = op.drawing;
    if (!d || typeof d !== "object" || d.id !== op.id) return { error: `change ${k}: drawing missing or id mismatch` };
    const inst: DrawingInstance = { ...d, owner: ownerOf(userId), chartId: CHART_ID, instrument: instrumentOfKey(chart) };
    const problems = validateInstance(inst);
    if (problems.length) return { error: `change ${k}: ${problems.join("; ").slice(0, 300)}` };
    out.push({ id: op.id, baseVersion: op.baseVersion, drawing: inst });
  }
  return { ops: out };
}

export async function writeDrawings(sql: Sql, userId: number, chart: string, body: unknown, now = Date.now()): Promise<WriteResult> {
  const checked = checkOps(body, userId, chart);
  if ("error" in checked) return { status: 400, error: checked.error };
  const ops = checked.ops;
  return sql.begin(async (tx) => {
    await tx`INSERT INTO chart_drawing_sets (user_id, chart_key) VALUES (${userId}, ${chart}) ON CONFLICT DO NOTHING`;
    // Serialise writers of this chart.
    const [set] = await tx<{ revision: string }[]>`SELECT revision FROM chart_drawing_sets WHERE user_id = ${userId} AND chart_key = ${chart} FOR UPDATE`;
    const revision = Number(set.revision);
    const ids = ops.map((o) => o.id);
    const cur = await tx<Row[]>`
      SELECT drawing_id, version, deleted, data, modified_at FROM chart_drawings WHERE user_id = ${userId} AND chart_key = ${chart} AND drawing_id = ANY(${ids})`;
    const byId = new Map(cur.map((r) => [r.drawing_id, r]));
    const conflicts: ChangeRow[] = [];
    for (const op of ops) {
      const row = byId.get(op.id);
      const v = row ? Number(row.version) : 0;
      if (v !== op.baseVersion) conflicts.push(row ? toChange(row) : { id: op.id, version: 0, deleted: true, data: null });
    }
    if (conflicts.length) return { status: 409 as const, revision, conflicts };
    // Live-drawing limit after this batch.
    const [{ live }] = await tx<{ live: number }[]>`SELECT count(*)::int AS live FROM chart_drawings WHERE user_id = ${userId} AND chart_key = ${chart} AND NOT deleted AND NOT (drawing_id = ANY(${ids}))`;
    const after = live + ops.filter((o) => !o.delete).length;
    if (after > MAX_DRAWINGS) return { status: 400 as const, error: `a chart holds at most ${MAX_DRAWINGS} drawings` };
    const next = revision + 1, versions: Record<string, number> = {};
    for (const op of ops) {
      if (op.delete) {
        // Deleting a drawing the server never had leaves nothing to tombstone.
        if (!byId.has(op.id)) continue;
        await tx`UPDATE chart_drawings SET data = NULL, deleted = true, version = ${next}, modified_at = ${now}, updated_at = now() WHERE user_id = ${userId} AND chart_key = ${chart} AND drawing_id = ${op.id}`;
      } else {
        const d = op.drawing!;
        await tx`
          INSERT INTO chart_drawings (user_id, chart_key, drawing_id, data, deleted, version, modified_at)
          VALUES (${userId}, ${chart}, ${op.id}, ${tx.json(d as never)}, false, ${next}, ${d.modifiedAt})
          ON CONFLICT (user_id, chart_key, drawing_id) DO UPDATE SET data = EXCLUDED.data, deleted = false, version = EXCLUDED.version, modified_at = EXCLUDED.modified_at, updated_at = now()`;
      }
      versions[op.id] = next;
    }
    // Purge old tombstones; readers older than the purge horizon get a full set.
    const purged = await tx<{ version: string }[]>`
      DELETE FROM chart_drawings WHERE user_id = ${userId} AND chart_key = ${chart} AND deleted AND modified_at < ${now - TOMBSTONE_TTL_MS} RETURNING version`;
    const maxPurged = purged.reduce((m, r) => Math.max(m, Number(r.version)), 0);
    await tx`UPDATE chart_drawing_sets SET revision = ${next}, purged_revision = GREATEST(purged_revision, ${maxPurged}), updated_at = now() WHERE user_id = ${userId} AND chart_key = ${chart}`;
    return { status: 200 as const, revision: next, versions };
  }) as Promise<WriteResult>;
}
