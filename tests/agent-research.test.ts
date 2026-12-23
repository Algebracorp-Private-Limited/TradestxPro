// XI.01: research tiers, thresholds and Agent Health. Synthetic fixtures only (no market data).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_THRESHOLDS, classifyRow, classifyRows, researchSummary, ruleStrength, stageOf, type ResearchRowInput } from "../lib/agent/research.ts";
import { buildHealth, type HealthInput } from "../lib/agent/health.ts";
import { agentWindow, conviction, IDEA_MIN_CONVICTION } from "../lib/agent/scanplan.ts";

const row = (o: Partial<ResearchRowInput>): ResearchRowInput => ({ symbol: "SYNTH", style: "intraday", action: "WAIT", score: 0, summary: "", claude: null, signal: false, conviction: 0, ...o });

test("thresholds are separated and the qualification bar is not lowered", () => {
  assert.equal(AGENT_THRESHOLDS.qualify, IDEA_MIN_CONVICTION);
  assert.equal(IDEA_MIN_CONVICTION, 80);
  assert.equal(AGENT_THRESHOLDS.research, 0);
  assert.ok(AGENT_THRESHOLDS.developing < AGENT_THRESHOLDS.signal);
  // The engine's own BUY threshold stays the source of truth for "signal".
  assert.match(readFileSync("lib/agent/engine.ts", "utf8"), /threshold = 22\)/);
  // ruleStrength is the no-Claude conviction formula.
  for (const s of [-100, -40, 0, 22, 71, 72, 100]) assert.equal(ruleStrength(s), conviction(s, null));
});

test("root cause: a rules-only signal needs |bias| ≥ 71 to reach conviction 80, far above the BUY threshold of 22", () => {
  assert.ok(conviction(70, null) < 80);
  assert.ok(conviction(71, null) >= 80);
  assert.ok(conviction(22, null) < 30);
});

test("every analysed row gets a tier and a reason; nothing is hidden", () => {
  const rows = [
    row({ symbol: "A", action: "BUY", signal: true, score: 80, conviction: 86, claude: "TAKE", ideas: { contract: {}, strategies: [] }, stage: "signal" }),
    row({ symbol: "B", action: "BUY", signal: true, score: 40, conviction: 45, stage: "signal" }),
    row({ symbol: "C", action: "BUY", signal: false, score: 50, claude: "WAIT", stage: "claude_wait" }),
    row({ symbol: "D", action: "BUY", signal: false, score: 50, claude: "AVOID", stage: "claude_avoid" }),
    row({ symbol: "E", score: 18, summary: "No clear edge (score 18).", stage: "no_edge" }),
    row({ symbol: "F", score: 5, summary: "No clear edge (score 5).", stage: "no_edge" }),
    row({ symbol: "G", action: "ERROR", summary: "No live option prices", error: "No live option prices", stage: "error" }),
    row({ symbol: "H", score: 30, summary: "Bias found but no liquid contract in the delta band.", stage: "no_contract" }),
  ];
  const tiers = Object.fromEntries(rows.map((r) => [r.symbol, classifyRow(r).tier]));
  assert.deepEqual(tiers, { A: "qualified", B: "awaiting", C: "awaiting", D: "rejected", E: "developing", F: "rejected", G: "rejected", H: "rejected" });
  const b = classifyRow(rows[1]);
  assert.ok(b.unmet.some((u) => u.includes("Conviction 80+ (now 45)")));
  assert.ok(b.unmet.some((u) => u.includes("Claude TAKE")));
  const s = researchSummary(rows);
  assert.equal(s.analysed + s.failed, rows.length);
  assert.equal(s.failed, 1);
  assert.equal(s.tiers.qualified + s.tiers.awaiting + s.tiers.developing + s.tiers.rejected, rows.length);
  assert.equal(s.reasons.reduce((a, r) => a + r.count, 0), rows.length - s.tiers.qualified);
  assert.deepEqual(classifyRows(rows).map((r) => r.symbol).slice(0, 3), ["A", "B", "C"]);
});

test("a conviction-80 signal without a priced contract or strategy is not qualified", () => {
  const c = classifyRow(row({ action: "BUY", signal: true, score: 90, conviction: 85, claude: "TAKE", stage: "signal" }));
  assert.equal(c.tier, "awaiting");
  assert.ok(c.unmet.includes("A priced contract or defined-risk strategy"));
});

test("rows stored before XI.01 (no stage) are classified from their existing fields", () => {
  assert.equal(stageOf(row({ action: "ERROR", error: "x" })), "error");
  assert.equal(stageOf(row({ action: "BUY", signal: true })), "signal");
  assert.equal(stageOf(row({ action: "BUY", claude: "WAIT" })), "claude_wait");
  assert.equal(stageOf(row({ action: "BUY", claude: "AVOID" })), "claude_avoid");
  assert.equal(stageOf(row({ action: "BUY" })), "cutoff");
  assert.equal(stageOf(row({ summary: "Bias found but no liquid contract in the delta band." })), "no_contract");
  assert.equal(stageOf(row({ summary: "No clear edge (score 3)." })), "no_edge");
});

test("scan rows carry stage, strength and data time from the service", () => {
  const src = readFileSync("lib/agent/service.ts", "utf8");
  assert.match(src, /stage, strength: ruleStrength\(plan\.biasScore\), asOf: a\.raw\?\.asOf \?\? null/);
  assert.match(src, /stage: "error", strength: 0, asOf: null/);
  // The qualification and notification filters are unchanged.
  assert.match(src, /signal && conv >= IDEA_MIN_CONVICTION/);
  assert.match(src, /r\.conviction >= tg\.minConviction/);
});

// ------------------------------------------------------------------ health
const NOW = new Date("2026-12-21T05:30:00Z"); // Monday 11:00 IST
const base = (o: Partial<HealthInput> = {}): HealthInput => ({
  now: NOW, flagOn: true, claudeKey: true, model: "claude-x", owner: { email: "owner@example.test" }, cronSecret: true,
  lastCron: { at: NOW.getTime() - 60_000, note: "monitor 0 position(s); scan not due" },
  lastScan: null, job: null, run: { state: "running", label: "Running" }, nextScan: "11:15", selection: 10, styles: 1,
  session: { state: "regular", label: "Market open", day: "unknown", dayNote: "", nextOpen: null },
  brokers: [{ broker: "icici", status: "connected", expiresAt: null, lastError: null }], positions: { open: 0, lastUpdate: null }, ...o,
});
const item = (h: ReturnType<typeof buildHealth>, k: string) => h.items.find((i) => i.key === k)!;

test("health: healthy setup has no actions and reports every required item", () => {
  const h = buildHealth(base({ lastScan: { at: NOW.getTime() - 5 * 60_000, scheduled: true, total: 2, rows: [row({ symbol: "A", stage: "no_edge", score: 3 }), row({ symbol: "B", stage: "error", error: "x", action: "ERROR" })] } }));
  for (const k of ["flag", "owner", "session", "heartbeat", "scans", "selection", "lastScan", "broker", "freshness", "ai", "monitor"]) assert.ok(item(h, k), k);
  assert.equal(item(h, "heartbeat").level, "ok");
  assert.deepEqual(h.actions, []);
  assert.equal(h.research?.selected, 2);
  assert.equal(h.research?.failed, 1);
  assert.equal(h.rows.length, 2);
  assert.equal(h.emptyReason, null);
});

test("health: missing scheduler, broker, flag and owner each produce an administrator action", () => {
  const h = buildHealth(base({ flagOn: false, owner: null, cronSecret: false, lastCron: null, brokers: [], selection: 0, run: { state: "stopped", label: "Stopped" } }));
  assert.equal(item(h, "heartbeat").level, "error");
  assert.equal(item(h, "broker").level, "error");
  assert.ok(h.actions.length >= 6);
  assert.ok(h.emptyReason?.includes("switched off"));
});

test("health: a stale heartbeat is an error during market hours and only a warning when closed", () => {
  const stale = { at: NOW.getTime() - 30 * 60_000, note: "x" };
  assert.equal(item(buildHealth(base({ lastCron: stale })), "heartbeat").level, "error");
  assert.equal(item(buildHealth(base({ lastCron: stale, session: { state: "closed", label: "Market closed", day: "non-trading", dayNote: "Weekend", nextOpen: null } })), "heartbeat").level, "warn");
});

test("health: never empty without a reason, and all-failed scans ask for a broker reconnect", () => {
  const h = buildHealth(base({ session: { state: "closed", label: "Market closed", day: "trading", dayNote: "", nextOpen: null } }));
  assert.ok(h.emptyReason && h.emptyReason.length > 10);
  const f = buildHealth(base({ lastScan: { at: NOW.getTime(), scheduled: true, total: 1, rows: [row({ action: "ERROR", error: "No live option prices", stage: "error" })] } }));
  assert.ok(f.actions.some((a) => a.includes("reconnect your broker")));
  assert.equal(item(f, "freshness").value, "Not recorded");
});

test("health: chain retrieval time is not presented as exchange freshness", () => {
  const asOf = new Date(NOW.getTime() - 3 * 60_000).toISOString();
  const h = buildHealth(base({ lastScan: { at: NOW.getTime(), scheduled: true, total: 1, rows: [{ ...row({ stage: "no_edge" }), asOf } as ResearchRowInput] } }));
  assert.equal(item(h, "freshness").level, "info");
  assert.match(item(h, "freshness").value, /Retrieved 3 min ago/);
  assert.match(item(h, "freshness").detail ?? "", /freshness is unknown/);
});

test("agent window uses the NSE calendar: weekends closed, weekday hours open, holidays reported unverified", () => {
  assert.equal(agentWindow(new Date("2026-12-19T05:30:00Z")).open, false); // Saturday
  const mon = agentWindow(NOW);
  assert.equal(mon.open, true);
  assert.match(mon.note, /holidays unverified/);
  assert.equal(agentWindow(new Date("2026-12-21T03:30:00Z")).open, false); // 09:00 IST
  assert.equal(agentWindow(new Date("2026-12-21T10:02:00Z")).open, true); // 15:32 IST
  assert.equal(agentWindow(new Date("2026-12-21T10:03:00Z")).open, false); // 15:33 IST
});

test("scheduler records a heartbeat outside market hours and when the agents are off; health API is admin-only", () => {
  const cron = readFileSync("app/api/cron/agent/route.ts", "utf8");
  assert.match(cron, /recordHeartbeat\("agents disabled/);
  assert.match(cron, /recordHeartbeat\(win\.note\)/);
  assert.match(cron, /cronDecision\("agent", req\)/);
  const api = readFileSync("app/api/agent/health/route.ts", "utf8");
  assert.match(api, /export const GET = adminHandler\(/);
  assert.match(api, /lastScan: flagOn && last/);
});

test("minBiasFor is the exact rules-only bias for a conviction", async () => {
  const { minBiasFor } = await import("../lib/agent/research.ts");
  assert.equal(minBiasFor(80), 71);
  assert.equal(ruleStrength(minBiasFor(80) - 1) < 80, true);
});

test("a qualifying defined-risk strategy qualifies the row even when the single option did not", () => {
  const strat = { contract: null, strategies: [{ conviction: 84 }] };
  for (const stage of ["signal", "claude_wait", "claude_avoid", "no_edge"] as const) {
    const c = classifyRow(row({ action: "BUY", score: 60, conviction: 40, stage, ideas: strat }));
    assert.equal(c.tier, "qualified", stage);
    assert.match(c.reason, /strategy at conviction 84/);
  }
  assert.equal(classifyRow(row({ stage: "error", error: "x", ideas: strat })).tier, "rejected");
  assert.equal(classifyRow(row({ stage: "signal", signal: true, conviction: 40, ideas: { contract: null, strategies: [{ conviction: 70 }] } })).tier, "awaiting");
});

test("health report reads the agent owner's account for every part", () => {
  const api = readFileSync("app/api/agent/health/route.ts", "utf8");
  assert.match(api, /const acct = owner\?\.id \?\? user\.id/);
  for (const call of ["getSettings(acct)", "listConnections(acct)", "listPositions(acct, \"OPEN\")"]) assert.ok(api.includes(call), call);
  assert.ok(!/getSettings\(user\.id\)/.test(api));
});

test("health: monitoring is judged by successful position checks, not the heartbeat", () => {
  const fresh = new Date(NOW.getTime() - 60_000).toISOString();
  const stale = new Date(NOW.getTime() - 40 * 60_000).toISOString();
  assert.equal(item(buildHealth(base({ positions: { open: 2, lastUpdate: fresh, oldestCheck: fresh, unchecked: 0 } })), "monitor").level, "ok");
  const bad = buildHealth(base({ positions: { open: 2, lastUpdate: fresh, oldestCheck: stale, unchecked: 0 } }));
  assert.equal(item(bad, "monitor").level, "error"); // heartbeat is 1 min old, checks are failing
  assert.ok(bad.actions.some((a) => a.includes("not being checked")));
  assert.equal(item(buildHealth(base({ positions: { open: 1, lastUpdate: null, oldestCheck: null, unchecked: 1 } })), "monitor").level, "error");
});

test("health: observed Claude errors downgrade the AI item; the route supplies them", () => {
  assert.equal(item(buildHealth(base()), "ai").level, "ok");
  const h = buildHealth(base({ lastLlmError: "Invalid ANTHROPIC_API_KEY." }));
  assert.equal(item(h, "ai").level, "warn");
  assert.match(item(h, "ai").detail ?? "", /Invalid ANTHROPIC_API_KEY/);
  const api = readFileSync("app/api/agent/health/route.ts", "utf8");
  assert.match(api, /lastLlmError: scanLlm \?\? posLlm\?\.error \?\? null/);
  assert.match(readFileSync("lib/agent/service.ts", "utf8"), /isLlmError\(claude\) \? \{ llmError: claude\.error \}/);
});
