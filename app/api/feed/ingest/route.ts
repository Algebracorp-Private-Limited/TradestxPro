import { db, isDbConfigured } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { FEED_SOURCES, MAX_INGEST_MINUTES, flowKeepDays, pruneMinutes, recorderTokenOk, saveHeartbeat, saveMinutes, type FeedSource, type RecorderInfo } from "@/lib/feed/store";

export const dynamic = "force-dynamic";

/**
 * The feed recorder sends finished minutes and its heartbeat here (Bearer RECORDER_TOKEN; anything else is 404).
 * Body: `{ source: "dhan-feed", minutes: FlowMinute[], status?: {...} }`. Invalid minutes are rejected one by one and
 * listed; a resent minute replaces the stored one. Old minutes are pruned (FLOW_KEEP_DAYS) on the way.
 */
export async function POST(req: Request) {
  if (!recorderTokenOk(req)) return fail("Not found.", 404);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  const body = (await req.json().catch(() => null)) as { source?: string; minutes?: unknown; status?: RecorderInfo } | null;
  if (!body || !FEED_SOURCES.includes(body.source as FeedSource)) return fail("source must be dhan-feed or icici-feed.");
  const minutes = Array.isArray(body.minutes) ? body.minutes : [];
  if (minutes.length > MAX_INGEST_MINUTES) return fail(`At most ${MAX_INGEST_MINUTES} minutes per request.`, 413);
  const sql = await db();
  const source = body.source as FeedSource;
  const r = await saveMinutes(sql, source, minutes);
  if (body.status && typeof body.status === "object") await saveHeartbeat(sql, source, body.status);
  if (Math.random() < 0.05) await pruneMinutes(sql, flowKeepDays());
  return json({ ok: true, ...r });
}
