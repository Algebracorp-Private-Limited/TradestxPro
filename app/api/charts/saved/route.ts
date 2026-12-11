import { db, isDbConfigured } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { rateLimit } from "@/lib/intelligence/http";
import { MAX_SETUP_BYTES, validSavedId } from "@/lib/xchart-pro/chart-grid";
import { deleteSavedChart, listSavedCharts, putSavedChart, savedChartsAvailable } from "@/lib/xchart-pro/chart-store";

/**
 * Named saved charts of the signed-in user (added with B.31).
 * GET               → { charts: [{ id, name, setup, modifiedAt }] }
 * PUT { chart }     → 200 { modifiedAt } | 400 { error, errors } | 409 { error } (name taken or limit)
 * DELETE ?id=c-...  → { deleted }
 * Charts are declarative JSON validated on every write. Only the caller's own rows are read or written. 503 until
 * migration 012 is applied.
 */
async function store() {
  if (!isDbConfigured()) return null;
  const sql = await db();
  return (await savedChartsAvailable(sql)) ? sql : null;
}
const NOT_CONFIGURED = "Saving charts to your account is not configured yet.";

export const GET = userHandler(async ({ user }) => {
  const limited = await rateLimit("savedCharts", user.id);
  if (limited) return limited;
  const sql = await store();
  if (!sql) return fail(NOT_CONFIGURED, 503);
  return json({ ok: true, charts: await listSavedCharts(sql, user.id) });
});

export const PUT = userHandler(async ({ user, body, req }) => {
  const limited = await rateLimit("savedCharts", user.id);
  if (limited) return limited;
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_SETUP_BYTES + 1000 || JSON.stringify(body ?? null).length > MAX_SETUP_BYTES + 1000) return fail("Request too large.", 413);
  const sql = await store();
  if (!sql) return fail(NOT_CONFIGURED, 503);
  const r = await putSavedChart(sql, user.id, body);
  if (r.status === 400) return json({ ok: false, error: "Chart is not valid.", errors: r.errors }, 400);
  if (r.status === 409) return json({ ok: false, error: r.error }, 409);
  return json({ ok: true, modifiedAt: r.modifiedAt });
});

export const DELETE = userHandler(async ({ user, req }) => {
  const limited = await rateLimit("savedCharts", user.id);
  if (limited) return limited;
  const id = new URL(req.url).searchParams.get("id");
  if (!validSavedId(id)) return fail("Invalid id.");
  const sql = await store();
  if (!sql) return fail(NOT_CONFIGURED, 503);
  return json({ ok: true, deleted: await deleteSavedChart(sql, user.id, id) });
});
