import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { laneSchedule, LANE_IDS, LANE_PACE_MS, LANE_FAILURE_BREAK, fromEquity } from "../lib/intelligence/xi/discovery.ts";
import { discoveryHealth, nextDue, workerHealth } from "../lib/intelligence/xi/monitor-schedule.ts";
import { cronDecision } from "../lib/cron-auth.ts";
import { legacyCover, activeDiscoveryRecs, discoverySchedulerBeat, heartbeat } from "../lib/intelligence/xi/discovery-store.ts";
import { recordRecommendation } from "../lib/agent/archive/store.ts";
import type { NewRecommendation } from "../lib/agent/archive/model.ts";
import { makeUser, noDbReason, scratchDb } from "./helpers/test-db.ts";

const SAT = new Date("2026-12-26T06:00:00Z"); // Saturday 11:30 IST
const MON = new Date("2026-12-28T06:00:00Z"); // Monday 11:30 IST

test("lane schedule: NSE lanes run on trading days only and name the next one; crypto runs every day", () => {
  for (const id of LANE_IDS.filter((l) => l !== "crypto")) {
    const s = laneSchedule(id, SAT);
    assert.equal(s.open, false, id);
    assert.equal(s.next, "2026-12-28");
    assert.match(s.note!, /Market closed on 2026-12-26.*resumes on 2026-12-28/);
    assert.equal(laneSchedule(id, MON).open, true);
  }
  assert.deepEqual(laneSchedule("crypto", SAT), { open: true, sessionDate: "2026-12-26", note: null, next: null });
  assert.equal(laneSchedule("equity", MON).sessionDate, "2026-12-28", "one run per IST session");
});

test("rate limits: option lanes respect the broker's chain limit and crypto is paced; failures pause a lane", () => {
  assert.ok(LANE_PACE_MS.index_option >= 3_000 && LANE_PACE_MS.stock_option >= 3_000);
  assert.ok(LANE_PACE_MS.crypto >= 1_000);
  assert.equal(LANE_PACE_MS.equity, 0, "stored data is not paced");
  assert.equal(LANE_FAILURE_BREAK, 3);
  assert.ok(typeof fromEquity === "function");
});

test("next scan: tasks due on a weekend are named for the next session", () => {
  const n = nextDue(SAT, {});
  assert.equal(n.crypto?.getTime(), SAT.getTime(), "crypto is due now");
  // Monday 09:15 IST = 03:45 UTC; probing steps are 5 minutes after the first hour, so within 5 minutes of the open.
  const open = new Date("2026-12-28T03:45:00Z").getTime();
  for (const id of ["positions", "wider-scan", "priority-scan"] as const) {
    assert.ok(n[id] && n[id]!.getTime() >= open && n[id]!.getTime() - open <= 5 * 60_000, `${id} ${n[id]?.toISOString()}`);
  }
  assert.ok(n["pre-market"] && n["pre-market"]!.toISOString().startsWith("2026-12-28T03:0"), "pre-market 08:30 IST Monday");
  const last = { positions: Math.floor(MON.getTime() / 1000) };
  assert.equal(nextDue(MON, last).positions?.getTime(), MON.getTime() + 60_000, "every minute in session");
});

test("worker health: no heartbeat is reported as not running, never as fine", () => {
  assert.equal(discoveryHealth(null, MON).level, "error");
  assert.equal(discoveryHealth(MON.getTime() - 4 * 60_000, MON).level, "ok");
  assert.equal(discoveryHealth(MON.getTime() - 15 * 60_000, MON).level, "warn");
  assert.equal(discoveryHealth(MON.getTime() - 60 * 60_000, MON).level, "error");
  assert.equal(workerHealth(null, MON).level, "error");
});

test("the monitor lock expires in minutes after a crash (seconds, not milliseconds added to seconds)", async () => {
  process.env.DATABASE_URL ??= "postgres://unused";
  const src = readFileSync("lib/intelligence/xi/monitor-server.ts", "utf8");
  assert.match(src, /export const lockUntil = \(now: number, ms: number\) => now \+ Math\.ceil\(ms \/ 1000\)/);
  assert.match(src, /until: lockUntil\(now, ms\)/);
  assert.match(src, />\s*\$\{now \+ 3600\}/, "a lock written by the old bug is recovered");
});

test("scheduler endpoints: discovery needs the secret like the monitor; a wrong token is refused", () => {
  const req = (h?: string) => new Request("http://x/api/cron/xi-discovery", { headers: h ? { authorization: h } : {} });
  assert.deepEqual(cronDecision("discovery", req(), undefined), { action: "reject", status: 503, message: "Set CRON_SECRET to enable the agent scheduler." });
  assert.equal(cronDecision("discovery", req("Bearer nope"), "s3cret").action, "reject");
  assert.deepEqual(cronDecision("discovery", req("Bearer s3cret"), "s3cret"), { action: "run" });
  const route = readFileSync("app/api/cron/xi-discovery/route.ts", "utf8");
  assert.match(route, /cronDecision\("discovery", req\)/);
  assert.match(route, /agentsEnabled\(\)/, "stays off while actionable recommendations are off");
  assert.match(route, /role: "scheduler"/);
  assert.doesNotMatch(route, /placeOrder|broker\./);
});

test("the monitor's wider scan leaves discovery to its own scheduler when that is running", () => {
  const src = readFileSync("lib/intelligence/xi/monitor-server.ts", "utf8");
  assert.match(src, /discoverySchedulerBeat\(sql\)/);
  assert.match(src, /20 \* 60_000/);
  assert.match(src, /role: "monitor"/);
});

test("worker: drives the monitor and discovery endpoints with the secret, without a browser, and backs off on errors", async () => {
  const hits: { path: string; auth: string | undefined }[] = [];
  let fail = true;
  const srv = createServer((req, res) => {
    hits.push({ path: req.url!, auth: req.headers.authorization });
    if (req.url === "/api/cron/xi-discovery" && fail) { fail = false; res.writeHead(503, { "content-type": "application/json" }); res.end('{"error":"busy"}'); return; }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(req.url === "/api/cron/xi-monitor" ? '{"ok":true,"ran":[{"task":"crypto","ok":true}],"skipped":null}' : '{"ok":true,"lanes":[{"lane":"crypto","note":"1/4 scanned"}]}');
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as { port: number }).port;
  const w = spawn(process.execPath, ["scripts/xi-monitor-worker.mjs"], { env: { ...process.env, XI_MONITOR_URL: `http://127.0.0.1:${port}`, CRON_SECRET: "test-secret", TICK_SECONDS: "30", DISCOVERY_SECONDS: "60" } });
  let out = "";
  w.stdout.on("data", (d) => (out += d));
  try {
    const t0 = Date.now();
    while (Date.now() - t0 < 15_000 && hits.filter((h) => h.path === "/api/cron/xi-discovery").length < 2) await new Promise((r) => setTimeout(r, 100));
    assert.ok(hits.some((h) => h.path === "/api/cron/xi-monitor"), "monitor called");
    assert.equal(hits.filter((h) => h.path === "/api/cron/xi-discovery").length, 2, "discovery retried after a 503");
    assert.ok(hits.every((h) => h.auth === "Bearer test-secret"));
    assert.match(out, /"job":"discovery".*"retryInMs":5000/);
    assert.match(out, /"job":"discovery".*crypto:1\/4 scanned/);
  } finally {
    w.kill("SIGTERM");
    await new Promise((r) => w.once("exit", r));
    srv.close();
  }
});

test("database: legacy overlap, the monitor's query and the scheduler heartbeat", { skip: noDbReason }, async () => {
  const { sql } = await scratchDb("xisched");
  try {
    const uid = await makeUser(sql, "owner@example.test");
    const at = new Date("2026-12-28T05:00:00Z");
    const base = { agent: "equity", assetClass: "equity", instrument: "NSE:INFY", underlying: "INFY", strategy: "s", strategyVersion: "v", horizon: "swing", action: "BUY", entry: 1500, stopLoss: 1450, targets: [1600], underlyingStop: null, conviction: null, reason: "r", original: {}, dataSnapshot: {} } as Omit<NewRecommendation, "source" | "dedupeKey">;
    assert.equal(await legacyCover(sql, uid, { agent: "equity", underlying: "INFY", action: "BUY" }, "2026-12-28"), null);
    const legacy = await recordRecommendation(sql, uid, { ...base, source: "scan_equity", dedupeKey: "equity|INFY|swing#BUY" }, { at });
    assert.equal(await legacyCover(sql, uid, { agent: "equity", underlying: "INFY", action: "BUY" }, "2026-12-28"), legacy.id, "the legacy scan already recorded it today");
    assert.equal(await legacyCover(sql, uid, { agent: "equity", underlying: "INFY", action: "SELL" }, "2026-12-28"), null, "a different direction is not covered");
    assert.equal(await legacyCover(sql, uid, { agent: "equity", underlying: "INFY", action: "BUY" }, "2026-12-29"), null, "only the same day");
    const disc = await recordRecommendation(sql, uid, { ...base, source: "xi_discovery", dedupeKey: "xi|equity|NSE:TCS|swing#LONG", instrument: "NSE:TCS", underlying: "TCS" }, { at });
    assert.equal(await legacyCover(sql, uid, { agent: "equity", underlying: "TCS", action: "BUY" }, "2026-12-28", ["xi_discovery"]), disc.id, "the reverse question: the legacy scan sees discovery's record");
    assert.equal(await legacyCover(sql, uid, { agent: "equity", underlying: "TCS", action: "BUY" }, "2026-12-28"), null, "discovery's own record is not a legacy one");
    assert.match(readFileSync("lib/agent/archive/hooks.ts", "utf8"), /if \(!sent && \(await legacyCover\(/, "the legacy Equity Agent skips it unless it alerted it");
    const mon = await activeDiscoveryRecs(sql, uid, at);
    assert.deepEqual(mon.map((r) => Number(r.id)), [disc.id], "the monitor follows discovery recommendations, not legacy ones (those have their own cron)");
    await sql`INSERT INTO agent_recommendation_events (rec_id, user_id, version, event_date, kind, reason) VALUES (${disc.id}, ${uid}, 2, '2026-12-28', 'STOP_HIT', 't')`;
    assert.equal((await activeDiscoveryRecs(sql, uid, at)).length, 0, "closed ones stop being monitored");
    assert.equal(await discoverySchedulerBeat(sql), null);
    await heartbeat(sql, "discovery:monitor", {}, at);
    assert.equal(await discoverySchedulerBeat(sql), null, "only the dedicated scheduler counts");
    await heartbeat(sql, "discovery:scheduler", {}, at);
    assert.equal(await discoverySchedulerBeat(sql), at.getTime());
  } finally {
    await sql.end();
  }
});
