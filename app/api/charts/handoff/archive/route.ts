import { db, isDbConfigured } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { intParam, rateLimit, requireFlag } from "@/lib/intelligence/http";
import { HandoffError, archiveAvailable, archiveSource, deleteArchive, listArchive } from "@/lib/xchart-pro/handoff/store";

export const dynamic = "force-dynamic";

/**
 * Chart research archive (S.06, migration 013): signals, patterns and consensus rules the user chose to keep, with the
 * server's end-of-day evaluation at save time.
 * GET → { items } · POST { source, instrument, timeframe, note? } → { id, snapshot } · DELETE ?id= → { ok }
 * Only the caller's rows are read or written. 503 until migration 013 is applied.
 */
async function store() {
  if (!isDbConfigured()) return null;
  const sql = await db();
  return (await archiveAvailable(sql)) ? sql : null;
}
const NOT_CONFIGURED = "The chart research archive needs database migration 013 (not applied yet).";

export const GET = userHandler(async ({ user }) => {
  const off = await requireFlag("MARKET_ANALYTICS");
  if (off) return off;
  const limited = await rateLimit("handoffArchive", user.id);
  if (limited) return limited;
  const sql = await store();
  if (!sql) return fail(NOT_CONFIGURED, 503);
  return json({ ok: true, items: await listArchive(sql, user.id) });
});

export const POST = userHandler(async ({ user, body }) => {
  const off = await requireFlag("MARKET_ANALYTICS");
  if (off) return off;
  const limited = await rateLimit("handoffArchive", user.id);
  if (limited) return limited;
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  if (!b) return fail("JSON body required");
  if (JSON.stringify(b).length > 60_000) return fail("Request too large.", 413);
  const sql = await store();
  if (!sql) return fail(NOT_CONFIGURED, 503);
  try {
    return json({ ok: true, ...(await archiveSource(sql, user.id, { source: b.source, instrument: b.instrument, timeframe: b.timeframe, note: b.note })) });
  } catch (e) {
    if (e instanceof HandoffError) return fail(e.message, e.status);
    throw e;
  }
});

export const DELETE = userHandler(async ({ user, req }) => {
  const off = await requireFlag("MARKET_ANALYTICS");
  if (off) return off;
  const limited = await rateLimit("handoffArchive", user.id);
  if (limited) return limited;
  const sql = await store();
  if (!sql) return fail(NOT_CONFIGURED, 503);
  const id = intParam(new URL(req.url).searchParams.get("id"));
  if (!id) return fail("id required");
  return (await deleteArchive(sql, user.id, id)) ? json({ ok: true }) : fail("Not found", 404);
});
