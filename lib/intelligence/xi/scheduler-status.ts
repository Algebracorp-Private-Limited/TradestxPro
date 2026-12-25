import "server-only";
/**
 * XI.25A.05 scheduler status for the owner: is anything actually calling the scheduler endpoints, when did each
 * last run and succeed, what runs next, and how far each lane's scan got. Read only; it reports what the database
 * shows and never assumes a scheduler is configured. CRON_SECRET is reported as set or not set, never shown.
 */
import { db } from "../../db";
import { getSettings } from "../../agent/store";
import { monitorState } from "./monitor-server.ts";
import { DEFAULT_SCHEDULE, TASKS, discoveryHealth, nextDue, workerHealth, type TaskId } from "./monitor-schedule.ts";
import { LANE_IDS, LANES, laneSchedule, type Lane } from "./discovery.ts";
import { discoveryReady, heartbeats, runsFor, type RunRow } from "./discovery-store.ts";

export type LaneStatus = {
  lane: Lane; label: string; session: string; open: boolean; run: RunRow | null; lastCompleted: string | null;
  coverage: "complete" | "partial" | "not started" | "blocked" | "closed"; next: string;
};
export type SchedulerStatus = {
  cronSecret: boolean; ready: { missing: string[] };
  legacy: { at: string | null; note: string | null };
  monitor: { health: { level: string; label: string }; beat: string | null; lock: string | null; tasks: { id: TaskId; label: string; every: string; last: string | null; next: string | null; failures: number; lastNote: string | null; lastOk: boolean | null }[] };
  discovery: { health: { level: string; label: string }; beats: { worker: string; at: string; info: unknown }[]; lease: { holder: string; expires: string } | null; lanes: LaneStatus[]; complete: number };
};

const iso = (x: Date | number | null | undefined) => (x === null || x === undefined ? null : new Date(x).toISOString());

export async function schedulerStatus(userId: number, now = new Date()): Promise<SchedulerStatus> {
  const sql = await db();
  const ready = await discoveryReady(sql).catch(() => ({ missing: ["017", "019", "020"], jobs: false }));
  const settings = await getSettings(userId).catch(() => null);
  const lc = settings?.state?.lastCron ?? null;
  const ms = await monitorState(userId).catch(() => null);
  const last = (ms?.last ?? {}) as Partial<Record<TaskId, number>>;
  const nd = nextDue(now, last, DEFAULT_SCHEDULE);
  const tasks = TASKS.map((t) => {
    const r = ms?.runs?.find((x) => x.task === t.id) ?? null;
    return { id: t.id, label: t.label, every: t.every, last: last[t.id] ? iso(last[t.id]! * 1000) : null, next: iso(nd[t.id]), failures: ms?.failures?.[t.id] ?? 0, lastNote: r?.note ?? null, lastOk: r ? r.ok : null };
  });
  const beats = ready.jobs ? (await heartbeats(sql).catch(() => [])).map((b) => ({ worker: b.worker, at: new Date(b.at).toISOString(), info: b.info })) : [];
  const sched = beats.find((b) => b.worker === "discovery:scheduler");
  const [lease] = ready.jobs ? await sql<{ holder: string; expires_at: Date }[]>`SELECT holder, expires_at FROM xi_job_leases WHERE name = ${`xi-discovery:${userId}`} AND expires_at > ${now}`.catch(() => []) : [];
  const runs = ready.jobs ? await runsFor(sql, userId, 200).catch(() => [] as RunRow[]) : [];
  const lanes: LaneStatus[] = LANE_IDS.map((lane) => {
    const sch = laneSchedule(lane, now);
    const mine = runs.filter((r) => r.lane === lane);
    const cur = mine.find((r) => r.sessionDate === sch.sessionDate) ?? null;
    const done = mine.find((r) => r.status === "completed") ?? null;
    const coverage: LaneStatus["coverage"] = !sch.open ? "closed" : !cur ? "not started" : cur.status === "blocked" ? "blocked" : cur.status === "completed" && cur.scanned >= cur.queued && cur.queued > 0 ? "complete" : "partial";
    const next = !sch.open ? `Next trading day ${sch.next ?? "(unknown)"}`
      : coverage === "complete" ? (lane === "crypto" ? "Tomorrow (new daily run)" : "Next trading session")
      : coverage === "blocked" ? "When the blocking reason is fixed"
      : sched ? `Next discovery tick (about ${iso(new Date(new Date(sched.at).getTime() + 5 * 60_000))})` : "When a scheduler calls /api/cron/xi-discovery (none has yet)";
    return { lane, label: LANES[lane].label, session: sch.sessionDate, open: sch.open, run: cur, lastCompleted: done?.finishedAt ?? null, coverage, next };
  });
  return {
    cronSecret: Boolean(process.env.CRON_SECRET), ready: { missing: ready.missing },
    legacy: { at: lc ? iso(lc.at) : null, note: lc?.note ?? null },
    monitor: { health: workerHealth(ms?.beat ?? null, now), beat: ms?.beat ? iso(ms.beat * 1000) : null, lock: ms?.lock ? `${ms.lock.by} until ${iso(ms.lock.until * 1000)}` : null, tasks },
    discovery: { health: discoveryHealth(sched ? new Date(sched.at).getTime() : null, now), beats, lease: lease ? { holder: lease.holder, expires: new Date(lease.expires_at).toISOString() } : null, lanes, complete: lanes.filter((l) => l.coverage === "complete").length },
  };
}
