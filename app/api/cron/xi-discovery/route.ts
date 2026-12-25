import { isDbConfigured } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { cronDecision } from "@/lib/cron-auth";
import { agentsEnabled } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { discoveryTick } from "@/lib/intelligence/xi/discovery-server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * XI.25A.05 autonomous discovery tick. Called every few minutes by the persistent worker
 * (scripts/xi-monitor-worker.mjs) or an external scheduler such as cron-job.org; it is not a Vercel cron (the Hobby
 * plan allows only daily crons). Always needs `Authorization: Bearer $CRON_SECRET`. Bounded (240 s), leased (one
 * discovery worker per owner) and resumable from its per-instrument checkpoints, so overlapping or missed calls are
 * harmless. Research only: it places no orders.
 */
export async function GET(req: Request) {
  const gate = cronDecision("discovery", req);
  if (gate.action === "reject") return fail(gate.message, gate.status);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  if (!agentsEnabled()) return json({ ok: true, note: "agents disabled (ACTIONABLE_RECOMMENDATIONS is off)" });
  const owner = await ownerUserId().catch(() => null);
  if (!owner) return fail("No platform owner is configured.", 503);
  const by = req.headers.get("x-monitor-worker")?.slice(0, 40) || "scheduler";
  const r = await discoveryTick(owner.id, by, { budgetMs: 240_000, role: "scheduler" });
  return json({ ok: r.ok, missing: r.missing, skipped: r.skipped, lanes: r.lanes.map((l) => ({ lane: l.lane, claimed: l.claimed, archived: l.archived, failed: l.failed, note: l.note })) });
}
