import { db } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { LANE_IDS, REPLAYABLE_LANES, replayRefusal, type Lane } from "@/lib/intelligence/xi/discovery";
import { discoveryReady, heartbeats, itemsFor, runsFor } from "@/lib/intelligence/xi/discovery-store";
import { discoveryTick } from "@/lib/intelligence/xi/discovery-server";

// XI.25A.03 autonomous discovery: coverage (admins, read-only) and a bounded manual batch (the platform owner only).
// The scheduler (XI.25A.05) runs the same tick; nothing here places an order.
export const maxDuration = 60;

export const GET = adminHandler(async ({ user, req }) => {
  const sql = await db();
  const ready = await discoveryReady(sql);
  const acct = (await ownerUserId())?.id ?? user.id;
  const run = Number(new URL(req.url).searchParams.get("run"));
  if (!ready.jobs) return json({ ready, runs: [], items: [], heartbeats: [] });
  const runs = await runsFor(sql, acct, 60);
  return json({ ready, runs, items: Number.isFinite(run) && runs.some((r) => r.id === run) ? await itemsFor(sql, run) : [], heartbeats: await heartbeats(sql) });
});

export const POST = adminHandler(async ({ user, body }) => {
  const b = (body ?? {}) as { action?: string; lanes?: unknown; at?: unknown; perLane?: unknown };
  if (b.action !== "run" && b.action !== "replay") return fail("Unknown action.");
  const owner = await ownerUserId();
  if (!owner || owner.id !== user.id) return fail("Only the platform owner can run discovery.", 403);
  const lanes = Array.isArray(b.lanes) ? b.lanes.filter((l): l is Lane => LANE_IDS.includes(l as Lane)) : undefined;
  if (b.action === "replay") {
    // XI.25A.10 labelled historical replay: test environments only, never before the newest stored session's close.
    const at = new Date(typeof b.at === "string" ? b.at : NaN);
    const sql = await db();
    const [{ d }] = await sql<{ d: string | null }[]>`SELECT max(d)::text AS d FROM eod_days WHERE exchange = 'NSE' AND status = 'ok'`;
    const refused = replayRefusal(at, d, process.env);
    if (refused) return fail(refused, 403);
    const perLane = Math.min(25, Math.max(1, Number(b.perLane) || 5));
    const replayLanes = (lanes?.length ? lanes : REPLAYABLE_LANES).filter((l) => REPLAYABLE_LANES.includes(l));
    if (!replayLanes.length) return fail("Crypto cannot be replayed: its prices come only from Delta's live endpoints.", 400);
    return json({ replay: { at: at.toISOString(), latestSession: d, excluded: LANE_IDS.filter((l) => !replayLanes.includes(l)) }, ...(await discoveryTick(owner.id, `replay-${user.id}`, { lanes: replayLanes, perLane, budgetMs: 50_000, now: at, role: "replay" })) });
  }
  const r = await discoveryTick(owner.id, `manual-${user.id}`, { lanes: lanes?.length ? lanes : undefined, perLane: 2, budgetMs: 45_000, role: "manual" });
  return json(r);
});
