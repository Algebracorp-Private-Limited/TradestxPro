import { db, isDbConfigured } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { rateLimit } from "@/lib/intelligence/http";
import { MAX_SPEC_BYTES } from "@/lib/xchart-pro/strategy/builder";
import { deleteUserStrategy, listUserStrategies, putUserStrategy, userStrategiesAvailable, validUserStrategyId } from "@/lib/xchart-pro/strategy/user-store";

/**
 * No-code builder strategies of the signed-in user (Phase 4.1B.21).
 * GET               → { strategies: [{ spec, modifiedAt }] }
 * PUT { spec }      → 200 { modifiedAt, warnings } | 400 { error, errors } | 409 { error } (limit)
 * DELETE ?id=u-...  → { deleted }
 * Specs are declarative JSON validated on every write; nothing is executed on the server. Only the caller's own rows
 * are read or written. 503 until migration 011 is applied.
 */
async function store() {
  if (!isDbConfigured()) return null;
  const sql = await db();
  return (await userStrategiesAvailable(sql)) ? sql : null;
}
const NOT_CONFIGURED = "Saving strategies to your account is not configured yet.";

export const GET = userHandler(async ({ user }) => {
  const limited = await rateLimit("strategies", user.id);
  if (limited) return limited;
  const sql = await store();
  if (!sql) return fail(NOT_CONFIGURED, 503);
  return json({ ok: true, strategies: await listUserStrategies(sql, user.id) });
});

export const PUT = userHandler(async ({ user, body, req }) => {
  const limited = await rateLimit("strategies", user.id);
  if (limited) return limited;
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_SPEC_BYTES + 1000 || JSON.stringify(body ?? null).length > MAX_SPEC_BYTES + 1000) return fail("Request too large.", 413);
  const sql = await store();
  if (!sql) return fail(NOT_CONFIGURED, 503);
  const r = await putUserStrategy(sql, user.id, body);
  if (r.status === 400) return json({ ok: false, error: "Strategy is not valid.", errors: r.errors }, 400);
  if (r.status === 409) return json({ ok: false, error: r.error }, 409);
  return json({ ok: true, modifiedAt: r.modifiedAt, warnings: r.warnings });
});

export const DELETE = userHandler(async ({ user, req }) => {
  const limited = await rateLimit("strategies", user.id);
  if (limited) return limited;
  const id = new URL(req.url).searchParams.get("id");
  if (!validUserStrategyId(id)) return fail("Invalid id.");
  const sql = await store();
  if (!sql) return fail(NOT_CONFIGURED, 503);
  return json({ ok: true, deleted: await deleteUserStrategy(sql, user.id, id) });
});
