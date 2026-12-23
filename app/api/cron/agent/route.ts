import { after } from "next/server";
import { isDbConfigured } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { cronDecision } from "@/lib/cron-auth";
import { agentsEnabled } from "@/lib/agent/http";
import { cronRun, recordHeartbeat } from "@/lib/agent/service";
import { ownerUserId } from "@/lib/agent/store";
import { equityCron } from "@/lib/agent/equity/service";
import { agentWindow } from "@/lib/agent/scanplan";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Agents heartbeat (Options Agent + Equity Agent): checks open positions and holdings (exit rules,
 * trailing SL, alerts) and runs the scheduled scans when due. Call it every minute on weekdays
 * 09:15-15:30 IST from an external scheduler (cron-job.org), since the Vercel Hobby plan only allows
 * daily crons. It answers immediately and does the work afterwards, so the scheduler's ~30 s timeout
 * never cuts a run short (Claude research can take a minute or two).
 * Always requires `Authorization: Bearer $CRON_SECRET` (it can spend Claude credit and send alerts).
 */
export async function GET(req: Request) {
  const gate = cronDecision("agent", req);
  if (gate.action === "reject") return fail(gate.message, gate.status);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  if (!agentsEnabled()) {
    await recordHeartbeat("agents disabled (ACTIONABLE_RECOMMENDATIONS is off)");
    return json({ ok: true, note: "agents disabled (ACTIONABLE_RECOMMENDATIONS is off)" });
  }
  // NSE trading calendar (weekends and any loaded holiday list) and 09:15–15:32 IST.
  const win = agentWindow(new Date());
  if (!win.open) {
    await recordHeartbeat(win.note);
    return json({ ok: true, note: win.note });
  }
  after(async () => {
    const owner = await ownerUserId().catch(() => null);
    await Promise.allSettled([
      cronRun(60_000).catch((e) => console.error("options agent cron failed", e)),
      owner ? equityCron(owner.id, 240_000).catch((e) => console.error("equity agent cron failed", e)) : Promise.resolve(),
    ]);
  });
  return json({ ok: true, note: "started" });
}
