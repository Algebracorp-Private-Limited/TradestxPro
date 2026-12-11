import { fail, json, userHandler } from "@/lib/api";
import { isDbConfigured } from "@/lib/db";
import { rateLimit } from "@/lib/intelligence/http";
import { brokerSession } from "@/lib/brokers/store";
import { runDhanProbe } from "@/lib/xchart-pro/dhan-probe-run";

export const maxDuration = 60;

/**
 * Read-only Dhan data probe (B.32).
 * POST → { ok, report } where report holds shapes and counts only (no prices).
 * Uses the caller's own connected Dhan session; calls only market-data endpoints (lib/xchart-pro/dhan-probe.ts).
 */
export const POST = userHandler(async ({ user }) => {
  const limited = await rateLimit("dataProbe", user.id);
  if (limited) return limited;
  if (!isDbConfigured()) return fail("Broker connections are not configured.", 503);
  const session = await brokerSession(user.id, "dhan");
  if (!session) return fail("Connect Dhan on the Brokers page first. The probe uses only your own Dhan session.", 409);
  return json({ ok: true, report: await runDhanProbe(session) });
});
