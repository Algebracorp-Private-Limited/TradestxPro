import { isAdmin } from "@/lib/admin";
import { fail, json, userHandler } from "@/lib/api";
import { quantConfigFromEnv } from "@/lib/quant/client";
import { verifyEngine } from "@/lib/quant/verify";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Runs the end-to-end engine verification from this server (administrators only; everyone else gets 404).
 * The engine token stays server-side; the report holds statuses, latencies and the engine revision only.
 */
export const POST = userHandler(async ({ user }) => {
  if (!isAdmin(user)) return fail("Not found.", 404);
  const cfg = quantConfigFromEnv();
  if (!cfg) return fail("The quant engine is not configured (QUANT_ENGINE_URL / QUANT_ENGINE_TOKEN).", 409);
  const report = await verifyEngine(cfg);
  console.warn(JSON.stringify({ component: "quant-verify", passed: report.passed, failed: report.failed, failedChecks: report.checks.filter((c) => !c.pass).map((c) => c.id) }));
  return json({ ok: true, report }, 200);
});
