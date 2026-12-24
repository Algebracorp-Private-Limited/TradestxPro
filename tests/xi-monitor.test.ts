import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ACTIONS, decide, type Evidence, type MonitorInput } from "../lib/intelligence/xi/monitor-decision.ts";
import { backoffMinutes, dueTasks, workerHealth } from "../lib/intelligence/xi/monitor-schedule.ts";
import { cronDecision } from "../lib/cron-auth.ts";

const base: MonitorInput = {
  state: "ACTIVE", side: "LONG", entry: 100, stop: 95, targets: [110, 120], t1Hit: false,
  price: { value: 102, at: "2026-12-21T05:00:00Z", completed: true }, dataAgeSeconds: 30, maxAgeSeconds: 600,
  evidence: [], risk: { exposureBreach: null, lossLimitBreach: null }, events: [], qualifiedSetup: false,
};
const ev = (group: string, lean: Evidence["lean"], completed = true): Evidence => ({ group, lean, detail: `${group} ${lean}`, completed });

test("the 14 actions are the programme's list", () => {
  assert.deepEqual([...ACTIONS], ["ENTER", "HOLD", "ADD", "TRAIL SL", "PARTIAL EXIT", "REDUCE", "HEDGE", "EXIT", "REVERSAL WARNING", "REVERSAL CONFIRMED", "RE-ENTRY WATCH", "WAIT", "NO TRADE", "DATA INTERRUPTED"]);
});

test("stale data interrupts; hard risk acts first and never waits for evidence", () => {
  assert.equal(decide({ ...base, dataAgeSeconds: 3600 }).action, "DATA INTERRUPTED");
  assert.equal(decide({ ...base, price: null }).action, "DATA INTERRUPTED");
  const loss = decide({ ...base, risk: { exposureBreach: null, lossLimitBreach: "Daily loss limit reached." }, evidence: [ev("trend", "bullish")] });
  assert.deepEqual([loss.action, loss.severity], ["EXIT", "L4"]);
  assert.deepEqual([decide({ ...base, risk: { exposureBreach: "Exposure 140%.", lossLimitBreach: null } }).action], ["REDUCE"]);
  // An intrabar trade through the stop exits at once, even with every group still bullish.
  const stop = decide({ ...base, price: { value: 96, low: 94.5, at: "", completed: false }, evidence: [ev("trend", "bullish"), ev("momentum", "bullish")] });
  assert.deepEqual([stop.action, stop.severity], ["EXIT", "L3"]);
  assert.equal(decide({ ...base, side: "SHORT", entry: 100, stop: 105, targets: [90, 80], price: { value: 104, high: 105.5, at: "", completed: false } }).action, "EXIT");
});

test("targets: T1 partial exit, then trail; T2 exit", () => {
  assert.equal(decide({ ...base, price: { value: 111, at: "", completed: true } }).action, "PARTIAL EXIT");
  assert.equal(decide({ ...base, t1Hit: true, price: { value: 112, at: "", completed: true } }).action, "TRAIL SL");
  assert.equal(decide({ ...base, t1Hit: true, price: { value: 121, at: "", completed: true } }).action, "EXIT");
});

test("reversal severity: provisional evidence only warns; several completed groups escalate; never auto-reverse", () => {
  const l1 = decide({ ...base, evidence: [ev("trend", "bearish", false), ev("momentum", "bearish", false), ev("structure", "bearish", false)] });
  assert.deepEqual([l1.action, l1.severity], ["REVERSAL WARNING", "L1"], "an intrabar bar never confirms");
  const l2 = decide({ ...base, evidence: [ev("trend", "bearish"), ev("momentum", "bearish")] });
  assert.deepEqual([l2.action, l2.severity], ["REDUCE", "L2"], "in profit: reduce");
  const l2loss = decide({ ...base, price: { value: 98, at: "", completed: true }, evidence: [ev("trend", "bearish"), ev("momentum", "bearish")] });
  assert.equal(l2loss.action, "REVERSAL WARNING");
  assert.match(l2loss.reasons.join(" "), /Do not add to a losing position/);
  const l3 = decide({ ...base, evidence: [ev("structure", "bearish"), ev("trend", "bearish")] });
  assert.deepEqual([l3.action, l3.severity], ["REVERSAL CONFIRMED", "L3"]);
  assert.equal(l3.autoReverse, false);
  assert.match(l3.reasons.join(" "), /its own qualification/);
});

test("never adds to a loser; adds only in profit with a separately qualified setup", () => {
  assert.equal(decide({ ...base, price: { value: 98, at: "", completed: true }, qualifiedSetup: true }).action, "HOLD");
  assert.equal(decide({ ...base, qualifiedSetup: true }).action, "ADD");
  assert.equal(decide({ ...base, events: ["RBI policy"] }).action, "HEDGE");
});

test("watching and closed states: enter only on a completed candle in the zone; invalidation; re-entry watch", () => {
  const w: MonitorInput = { ...base, state: "WATCHING", entryZone: { low: 99, high: 101 }, qualifiedSetup: true, price: { value: 100.5, at: "", completed: true } };
  assert.equal(decide(w).action, "ENTER");
  assert.equal(decide({ ...w, price: { value: 100.5, at: "", completed: false } }).action, "WAIT");
  assert.equal(decide({ ...w, price: { value: 96, low: 94, at: "", completed: true } }).action, "NO TRADE");
  assert.equal(decide({ ...w, state: "CLOSED" }).action, "RE-ENTRY WATCH");
  assert.equal(decide({ ...w, state: "CLOSED", qualifiedSetup: false }).action, "NO TRADE");
});

test("the schedule follows the NSE session; crypto runs on weekends; missed daily tasks catch up", () => {
  const mon = (h: number, m: number) => new Date(Date.UTC(2026, 11, 21, h, m) - 19_800_000); // Monday 21 Dec 2026, IST
  const ids = (d: Date, last = {}) => dueTasks(d, last).due.map((x) => x.id);
  assert.deepEqual(ids(mon(8, 45)), ["pre-market", "crypto"]);
  assert.ok(ids(mon(10, 0)).includes("positions") && ids(mon(10, 0)).includes("initial-scan"));
  const t = Math.floor(mon(10, 0).getTime() / 1000);
  assert.ok(!ids(mon(10, 2), { "priority-scan": t, positions: t, "initial-scan": t, "wider-scan": t, crypto: t }).includes("priority-scan"));
  assert.ok(ids(mon(10, 5), { "priority-scan": t, "initial-scan": t, "wider-scan": t }).includes("priority-scan"));
  assert.ok(ids(mon(18, 0)).includes("eod"), "a missed EOD review runs later the same day");
  const sat = new Date(Date.UTC(2026, 11, 26, 6, 0));
  assert.deepEqual(ids(sat), ["crypto"]);
});

test("backoff, health and the cron route's secret", () => {
  assert.deepEqual([0, 1, 2, 3, 6, 10].map(backoffMinutes), [0, 1, 2, 4, 30, 30]);
  const now = new Date("2026-12-21T05:00:00Z"), t = now.getTime() / 1000;
  assert.equal(workerHealth(null, now).level, "error");
  assert.equal(workerHealth(t - 60, now).level, "ok");
  assert.equal(workerHealth(t - 600, now).level, "warn");
  assert.equal(workerHealth(t - 3600, now).level, "error");
  const req = (h?: string) => new Request("http://x/api/cron/xi-monitor", { headers: h ? { authorization: h } : {} });
  assert.equal(cronDecision("monitor", req(), undefined).action, "reject");
  assert.equal(cronDecision("monitor", req("Bearer s"), "s").action, "run");
  assert.equal(cronDecision("monitor", req("Bearer x"), "s").action, "reject");
  const route = readFileSync("app/api/cron/xi-monitor/route.ts", "utf8"), worker = readFileSync("scripts/xi-monitor-worker.mjs", "utf8");
  assert.match(route, /cronDecision\("monitor"/);
  assert.doesNotMatch(route + worker + readFileSync("lib/intelligence/xi/monitor-server.ts", "utf8"), /placeOrder|executeOrder|orders\//);
});
