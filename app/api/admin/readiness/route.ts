import { db, isDbConfigured } from "@/lib/db";
import { isAdmin } from "@/lib/admin";
import { fail, json, userHandler } from "@/lib/api";
import { CONSTITUENT_FILES } from "@/lib/constituents";
import { runReadiness, summarise } from "@/lib/readiness";

export const dynamic = "force-dynamic";

/** Production readiness checks (administrators only; everyone else gets 404). No secret values are returned. */
export const GET = userHandler(async ({ user }) => {
  if (!isAdmin(user)) return fail("Not found.", 404);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  const checks = await runReadiness(await db(), { constituentIndexCount: Object.keys(CONSTITUENT_FILES).length + 1 });
  return json({ ok: true, checkedAt: new Date().toISOString(), summary: summarise(checks), checks }, 200);
});
