/**
 * XI.18 monitoring schedule (pure). Which tasks are due now, from the NSE trading calendar (weekends and the loaded
 * holiday list), the session times and each task's last completed run. Crypto runs around the clock.
 */
import { TradingCalendar } from "../../xchart-sdk/calendar/index.ts";

export type TaskId = "pre-market" | "initial-scan" | "priority-scan" | "wider-scan" | "positions" | "eod" | "crypto";
export const TASKS: { id: TaskId; label: string; every: string }[] = [
  { id: "pre-market", label: "Pre-market analysis", every: "once, 08:30–09:15 IST" },
  { id: "initial-scan", label: "Initial opportunity scan", every: "once, after 09:20 IST" },
  { id: "priority-scan", label: "Priority instruments (positions and watchlist)", every: "every 5 min in session" },
  { id: "wider-scan", label: "Wider market scan", every: "every 15 min in session" },
  { id: "positions", label: "Active positions", every: "every minute in session" },
  { id: "eod", label: "End-of-day review", every: "once, after 15:35 IST" },
  { id: "crypto", label: "Crypto (Delta perpetuals)", every: "every 5 min, around the clock" },
];

export type ScheduleConfig = { priorityMinutes: number; widerMinutes: number; positionsMinutes: number; cryptoMinutes: number };
export const DEFAULT_SCHEDULE: ScheduleConfig = { priorityMinutes: 5, widerMinutes: 15, positionsMinutes: 1, cryptoMinutes: 5 };

export type Due = { id: TaskId; reason: string };

const IST = 19_800;
const minuteOfDay = (t: number) => Math.floor(((t + IST) % 86_400) / 60);

/** In run order: market context and evidence first, so the position pass uses this tick's readings.
 * `last`: epoch seconds of each task's last completed run. A missed once-a-day task catches up later that day. */
export function dueTasks(now: Date, last: Partial<Record<TaskId, number>>, cfg: ScheduleConfig = DEFAULT_SCHEDULE, cal = new TradingCalendar("NSE")): { due: Due[]; tradingDay: boolean; session: string; dayNote: string | null } {
  const t = Math.floor(now.getTime() / 1000);
  const date = cal.localDate(t);
  const day = cal.dayStatus(date);
  const tradingDay = cal.isTradingDay(date);
  const m = minuteOfDay(t);
  const sameDay = (x: number | undefined) => x !== undefined && cal.localDate(x) === date;
  const since = (x: number | undefined) => (x === undefined ? Infinity : (t - x) / 60);
  const due: Due[] = [];
  const inSession = tradingDay && m >= 555 && m <= 930; // 09:15–15:30
  if (tradingDay && m >= 510 && m < 555 && !sameDay(last["pre-market"])) due.push({ id: "pre-market", reason: "pre-market window" });
  if (tradingDay && m >= 560 && m <= 930 && !sameDay(last["initial-scan"])) due.push({ id: "initial-scan", reason: "first scan of the session" });
  if (inSession && since(last["wider-scan"]) >= cfg.widerMinutes - 0.05) due.push({ id: "wider-scan", reason: `every ${cfg.widerMinutes} min` });
  if (inSession && since(last["priority-scan"]) >= cfg.priorityMinutes - 0.05) due.push({ id: "priority-scan", reason: `every ${cfg.priorityMinutes} min` });
  if (inSession && since(last["positions"]) >= cfg.positionsMinutes - 0.05) due.push({ id: "positions", reason: `every ${cfg.positionsMinutes} min` });
  if (tradingDay && m >= 935 && !sameDay(last["eod"])) due.push({ id: "eod", reason: "after the close" });
  if (since(last["crypto"]) >= cfg.cryptoMinutes - 0.05) due.push({ id: "crypto", reason: "crypto trades around the clock" });
  return { due, tradingDay, session: cal.sessionAt(t), dayNote: day.status === "unknown" ? "Holiday list not loaded: a weekday holiday cannot be ruled out." : day.reason ?? null };
}

/** Exponential backoff after consecutive failures of a task: 1, 2, 4… minutes, at most 30. */
export function backoffMinutes(failures: number): number {
  return failures <= 0 ? 0 : Math.min(30, 2 ** (failures - 1));
}

/** Worker health from its last heartbeat. */
export function workerHealth(lastBeat: number | null, now: Date): { level: "ok" | "warn" | "error"; label: string } {
  if (lastBeat === null) return { level: "error", label: "No monitor heartbeat recorded: the worker has never run." };
  const age = (now.getTime() / 1000 - lastBeat) / 60;
  if (age <= 3) return { level: "ok", label: `Heartbeat ${Math.round(age * 60)} s ago.` };
  if (age <= 15) return { level: "warn", label: `Heartbeat ${Math.round(age)} min ago: the worker may be restarting.` };
  return { level: "error", label: `Heartbeat ${Math.round(age)} min ago: the worker is down.` };
}

/**
 * XI.25A.05: when each task is next due, by probing the schedule forward (minute steps for the first hour, then
 * five-minute steps, up to four days). A task due now reads `now`; null means not due within four days.
 */
export function nextDue(now: Date, last: Partial<Record<TaskId, number>>, cfg: ScheduleConfig = DEFAULT_SCHEDULE, cal = new TradingCalendar("NSE")): Record<TaskId, Date | null> {
  const out = Object.fromEntries(TASKS.map((t) => [t.id, null])) as Record<TaskId, Date | null>;
  let left = TASKS.length;
  for (let m = 0; m <= 4 * 1440 && left > 0; m += m < 60 ? 1 : 5) {
    const at = new Date(now.getTime() + m * 60_000);
    for (const d of dueTasks(at, last, cfg, cal).due) if (out[d.id] === null) { out[d.id] = at; left--; }
  }
  return out;
}

/** Discovery scheduler health: it is called every few minutes, so the thresholds are wider than the monitor's. */
export function discoveryHealth(lastBeat: number | null, now: Date, everyMinutes = 5): { level: "ok" | "warn" | "error"; label: string } {
  if (lastBeat === null) return { level: "error", label: "No discovery scheduler heartbeat: /api/cron/xi-discovery has never been called by a worker or scheduler." };
  const age = (now.getTime() - lastBeat) / 60_000;
  if (age <= everyMinutes + 3) return { level: "ok", label: `Last discovery tick ${Math.max(0, Math.round(age))} min ago.` };
  if (age <= 4 * everyMinutes) return { level: "warn", label: `Last discovery tick ${Math.round(age)} min ago: the scheduler may be late.` };
  return { level: "error", label: `Last discovery tick ${Math.round(age)} min ago: the discovery scheduler is not running.` };
}
