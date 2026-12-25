import { isDbConfigured } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { cronDecision } from "@/lib/cron-auth";
import { agentsEnabled } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { monitorTick } from "@/lib/intelligence/xi/monitor-server";
import { renewBrokerSessions } from "@/lib/brokers/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * XI.18 monitor tick. Driven every minute by the persistent worker (scripts/xi-monitor-worker.mjs), or by an
 * external scheduler as a fallback. It is not a Vercel cron: the Hobby plan only allows daily crons. Always needs
 * `Authorization: Bearer $CRON_SECRET`. The tick is locked, bounded (240 s) and resumable, so overlapping or
 * missed calls are harmless. It places no orders.
 */
export async function GET(req: Request) {
  const gate = cronDecision("monitor", req);
  if (gate.action === "reject") return fail(gate.message, gate.status);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  // XI.25A.06: renew broker sessions (Dhan) with less than three hours left. Kept here, outside lib/intelligence/xi,
  // so the research code never imports broker credentials; it runs whether or not the agents are enabled.
  await renewBrokerSessions(new Date(), 3).catch((e) => console.error("broker renewal", (e as Error).message));
  if (!agentsEnabled()) return json({ ok: true, note: "agents disabled (ACTIONABLE_RECOMMENDATIONS is off)" });
  const owner = await ownerUserId().catch(() => null);
  if (!owner) return fail("No platform owner is configured.", 503);
  const r = await monitorTick(owner.id, req.headers.get("x-monitor-worker")?.slice(0, 40) || "scheduler");
  return json({ ok: true, skipped: r.skipped, ran: r.ran, beat: r.state.beat });
}
