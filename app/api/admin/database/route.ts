import { db } from "@/lib/db";
import { isAdmin } from "@/lib/admin";
import { audit } from "@/lib/auth";
import { fail, json, userHandler } from "@/lib/api";
import { ownerUserId } from "@/lib/agent/store";
import { verifyPassword } from "@/lib/crypto";
import { auditDatabase } from "@/lib/db-audit";
import { applyPending } from "@/lib/migrations/runner";
import { verifyArchive } from "@/lib/agent/archive/verify";

// XI.25A.01 database audit (admins, read-only) and migration apply (the platform owner only). Applying needs the
// owner's password, the plan token the owner reviewed and the typed phrase "APPLY <token>"; the runner refuses if the
// plan changed since. Each migration runs in its own transaction and is recorded in schema_migrations.
export const maxDuration = 60;

export const GET = userHandler(async ({ user }) => {
  if (!isAdmin(user)) return fail("Not found.", 404);
  return json(await auditDatabase(await db()));
});

export const POST = userHandler(async ({ user, body }) => {
  if (!isAdmin(user)) return fail("Not found.", 404);
  const b = (body ?? {}) as { action?: string; token?: string; confirm?: string; password?: string };
  if (b.action !== "apply" && b.action !== "verify-archive") return fail("Unknown action.");
  const owner = await ownerUserId().catch(() => null);
  if (b.action === "verify-archive") {
    // XI.25A.02: every write is made in one transaction that is rolled back; nothing is kept.
    if (!owner || owner.id !== user.id) return fail("Only the platform owner can run the archive verification.", 403);
    const v = await verifyArchive(await db(), owner.id);
    await audit(user.id, "database.archive.verify", { ok: v.ok, checks: v.checks.map((c) => `${c.id}:${c.ok}`) });
    return json(v);
  }
  if (!owner || owner.id !== user.id) {
    await audit(user.id, "database.migrate.denied", { reason: "not the platform owner" });
    return fail("Only the platform owner can apply migrations.", 403);
  }
  const token = String(b.token ?? "");
  if (!/^[0-9a-f]{16}$/.test(token) || String(b.confirm ?? "").trim() !== `APPLY ${token}`) return fail(`Type APPLY followed by the plan token to confirm.`);
  const sql = await db();
  const [u] = await sql<{ password_hash: string }[]>`SELECT password_hash FROM users WHERE id = ${user.id}`;
  if (!b.password || !u || !(await verifyPassword(b.password, u.password_hash))) {
    await audit(user.id, "database.migrate.denied", { reason: "password", token });
    return fail("Password check failed.", 403);
  }
  await audit(user.id, "database.migrate.start", { token });
  const done: string[] = [];
  try {
    const r = await applyPending(sql, token, undefined, (id) => done.push(id));
    await audit(user.id, "database.migrate.applied", { token, applied: r.applied });
    return json({ applied: r.applied, audit: await auditDatabase(sql) });
  } catch (e) {
    const message = ((e as Error).message || "Migration failed.").slice(0, 400);
    // Migrations before the failing one stay applied (each has its own transaction): say which.
    await audit(user.id, "database.migrate.failed", { token, message, applied: done });
    return fail(done.length ? `${message} Applied before the failure: ${done.join(", ")}.` : message, 409);
  }
});
