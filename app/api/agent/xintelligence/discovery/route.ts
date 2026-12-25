import { db } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { LANE_IDS, type Lane } from "@/lib/intelligence/xi/discovery";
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
  const b = (body ?? {}) as { action?: string; lanes?: unknown };
  if (b.action !== "run") return fail("Unknown action.");
  const owner = await ownerUserId();
  if (!owner || owner.id !== user.id) return fail("Only the platform owner can run discovery.", 403);
  const lanes = Array.isArray(b.lanes) ? b.lanes.filter((l): l is Lane => LANE_IDS.includes(l as Lane)) : undefined;
  const r = await discoveryTick(owner.id, `manual-${user.id}`, { lanes: lanes?.length ? lanes : undefined, perLane: 2, budgetMs: 45_000, role: "manual" });
  return json(r);
});
