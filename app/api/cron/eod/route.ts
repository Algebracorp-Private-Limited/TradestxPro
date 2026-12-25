import { db, isDbConfigured } from "@/lib/db";
import { runMonitoring } from "@/lib/intelligence/monitoring/store";
import { sendNotificationDigest } from "@/lib/mail";
import { backfillFoHistory, runEod } from "@/lib/eod";
import { backupMissingDays } from "@/lib/backup/daily";
import { fail, json } from "@/lib/api";
import { cronAuth, cronDecision } from "@/lib/cron-auth";
import { renewBrokerSessions } from "@/lib/brokers/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Loads missing NSE end-of-day files (daily via Vercel Cron, see vercel.json), rebuilds the
 * screener snapshot and runs trade-plan monitoring (which can send e-mail digests). When CRON_SECRET
 * is set (Vercel Cron then sends it automatically) the bearer token is required; without it the route
 * stays callable as before (idempotent, DB-locked) so a first load can still be triggered after deploy.
 */
export async function GET(req: Request) {
  const gate = cronDecision("eod", req);
  if (gate.action === "reject") return fail(gate.message, gate.status);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  // XI.25A.06: second daily renewal point, about 11.5 hours after the instruments cron (authenticated calls only).
  const renewals = cronAuth(req) === "ok" ? await renewBrokerSessions().catch((e) => [{ error: String(e).slice(0, 200) }]) : null;
  try {
    const r = await runEod(150_000);
    if (r.locked) return fail("An end-of-day load is already running.", 409);
    // Trade-plan and alert monitoring runs on the freshly loaded end-of-day bars (needs migration 005).
    const monitoring = await runMonitoring(await db(), { deadlineMs: 60_000, email: (d) => sendNotificationDigest(d.email, d.name, d.items) }).catch((e) => ({ ok: false as const, note: String(e).slice(0, 200) }));
    // DATA-003/004: fill a few missing history sessions per run (needs migration 021; bounded downloads).
    const foHistory = await backfillFoHistory(await db(), 3).catch((e) => ({ error: String(e).slice(0, 200) }));
    // Daily data-only backups (needs migration 022): the newly loaded session, then missing older days, bounded.
    const backups = await backupMissingDays(await db(), 3).catch((e) => ({ error: String(e).slice(0, 200) }));
    return json({ ok: true, ...r, monitoring, renewals, foHistory, backups });
  } catch (e) {
    console.error("eod run failed", e);
    return fail(`End-of-day load failed: ${String(e).slice(0, 200)}`, 502);
  }
}
