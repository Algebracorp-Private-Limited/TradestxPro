import { db, isDbConfigured } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { rateLimit } from "@/lib/intelligence/http";
import { MAX_BODY_BYTES, drawingsAvailable, readDrawings, validChartKey, writeDrawings } from "@/lib/xchart-pro/drawing-store";

/**
 * Chart drawings of the signed-in user (Phase 4.1B.16).
 * GET  ?chart=<symbol>[&since=<revision>]  → { revision, full, changes }
 * PUT  { chart, ops: [{ id, baseVersion, drawing } | { id, baseVersion, delete: true }] }
 *      → 200 { revision, versions } | 409 { revision, conflicts } | 400 { error }
 * Only the caller's own rows are ever read or written. 503 until migration 010 is applied.
 */
async function store() {
  if (!isDbConfigured()) return null;
  const sql = await db();
  return (await drawingsAvailable(sql)) ? sql : null;
}

export const GET = userHandler(async ({ user, req }) => {
  const limited = await rateLimit("drawings", user.id);
  if (limited) return limited;
  const u = new URL(req.url);
  const chart = u.searchParams.get("chart");
  if (!validChartKey(chart)) return fail("Invalid chart.");
  const sinceRaw = u.searchParams.get("since");
  const since = sinceRaw === null ? undefined : Number(sinceRaw);
  if (since !== undefined && (!Number.isSafeInteger(since) || since < 0)) return fail("Invalid since.");
  const sql = await store();
  if (!sql) return fail("Drawing sync is not configured yet.", 503);
  return json({ ok: true, ...(await readDrawings(sql, user.id, chart, since)) });
});

export const PUT = userHandler(async ({ user, body, req }) => {
  const limited = await rateLimit("drawings", user.id);
  if (limited) return limited;
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY_BYTES || JSON.stringify(body ?? null).length > MAX_BODY_BYTES) return fail("Request too large.", 413);
  const chart = (body as { chart?: unknown } | null)?.chart;
  if (!validChartKey(chart)) return fail("Invalid chart.");
  const sql = await store();
  if (!sql) return fail("Drawing sync is not configured yet.", 503);
  const r = await writeDrawings(sql, user.id, chart, body);
  if (r.status === 400) return fail(r.error);
  if (r.status === 409) return json({ ok: false, error: "conflict", revision: r.revision, conflicts: r.conflicts }, 409);
  return json({ ok: true, revision: r.revision, versions: r.versions });
});
