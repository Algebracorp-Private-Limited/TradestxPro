import { after } from "next/server";
import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { cancelEquityScan, continueEquityScan, startEquityScan } from "@/lib/agent/equity/service";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const SYM = /^[A-Z0-9&-]{1,20}$/;

/**
 * action "run": scan the saved selection (or `symbols`) now. The price-based pass finishes in this
 * request; Claude's reviews of the top picks continue in the background (and on the scheduler).
 * action "cancel": stop the running scan.
 */
export const POST = adminHandler(async ({ user, body }) => {
  const b = (body ?? {}) as { action?: string; symbols?: unknown; send?: unknown; prefilter?: unknown };
  if (b.action === "cancel") {
    await cancelEquityScan(user.id);
    return json({ ok: true });
  }
  if (b.action !== "run") throw new Error("Unknown action.");
  const symbols = Array.isArray(b.symbols) ? b.symbols.map((s) => String(s).trim().toUpperCase()).filter((s) => SYM.test(s)).slice(0, b.prefilter === true ? 600 : 100) : [];
  const job = await startEquityScan(user.id, { scheduled: false, send: b.send === true, symbols: symbols.length ? symbols : undefined, prefilter: b.prefilter === true });
  after(() => continueEquityScan(user.id, 270_000).catch((e) => console.error("equity scan failed", e)));
  return json({ ok: true, total: job.total, rows: job.rows, claudeQueue: job.queue });
});
