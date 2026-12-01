import { isDbConfigured } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { cronRun } from "@/lib/agent/service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Options Agent heartbeat: checks open positions (exit rules, trailing SL, alerts) and runs the
 * scheduled watchlist scan when its slot is due. Call it every minute on weekdays 09:15-15:30 IST
 * from an external scheduler (cron-job.org), since the Vercel Hobby plan only allows daily crons.
 * Always requires `Authorization: Bearer $CRON_SECRET` (it can spend Claude credit and send alerts).
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return fail("Set CRON_SECRET to enable the Options Agent scheduler.", 503);
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return fail("Unauthorized", 401);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  try {
    return json(await cronRun(60_000));
  } catch (e) {
    console.error("options agent cron failed", e);
    return fail(`Agent run failed: ${String(e).slice(0, 200)}`, 500);
  }
}
