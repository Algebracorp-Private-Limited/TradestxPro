import { after } from "next/server";
import { isDbConfigured } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { cronAuth } from "@/lib/cron-auth";
import { agentsEnabled } from "@/lib/agent/http";
import { cronRun } from "@/lib/agent/service";
import { ownerUserId } from "@/lib/agent/store";
import { equityCron } from "@/lib/agent/equity/service";
import { istHm } from "@/lib/agent/payoff";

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
  const auth = cronAuth(req);
  if (auth === "missing-secret") return fail("Set CRON_SECRET to enable the agent scheduler.", 503);
  if (auth !== "ok") return fail("Unauthorized", 401);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  if (!agentsEnabled()) return json({ ok: true, note: "agents disabled (ACTIONABLE_RECOMMENDATIONS is off)" });
  const { h, m, dow } = istHm(new Date());
  const mins = h * 60 + m;
  if (dow === 0 || dow === 6 || mins < 9 * 60 + 15 || mins > 15 * 60 + 32) return json({ ok: true, note: "market closed" });
  after(async () => {
    const owner = await ownerUserId().catch(() => null);
    await Promise.allSettled([
      cronRun(60_000).catch((e) => console.error("options agent cron failed", e)),
      owner ? equityCron(owner.id, 240_000).catch((e) => console.error("equity agent cron failed", e)) : Promise.resolve(),
    ]);
  });
  return json({ ok: true, note: "started" });
}
