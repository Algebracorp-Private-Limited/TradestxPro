import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  activeLogged, archiveScope, correctionConflict, daySummaries, runStatus, derive, exitOutcome, followUp, parseFilter, parseRecCode, performance, recCode, sweepKind,
  type NewRecommendation, type StoredEvent,
} from "../lib/agent/archive/model.ts";
import {
  appendEvent, archiveReady, calendarDays, chronology, linkPosition, listArchive, recordRecommendation, recordRun, runsBetween, sweepUntriggered,
} from "../lib/agent/archive/store.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";
import { freshDb, makeUser, noDbReason, scratchDb } from "./helpers/test-db.ts";

const rec = (over: Partial<NewRecommendation> = {}): NewRecommendation => ({
  agent: "options", source: "scan_signal", dedupeKey: "options|NIFTY|intraday|signal#2026-12-29|25800|CE", assetClass: "option",
  instrument: "OPT:NIFTY:2026-12-29:25800:CE", underlying: "NIFTY", strategy: "long_call", strategyVersion: "t", horizon: "intraday", action: "BUY",
  entry: 100, stopLoss: 90, targets: [115, 125], underlyingStop: 25480, conviction: 86, reason: "Initial confirmed technical setup.",
  original: { pick: "25800 CE" }, dataSnapshot: { spot: 25700 }, marketDataAt: "2026-12-23T04:05:00Z", aiProvider: "anthropic", aiModel: "m", ...over,
});
const at = (hhmm: string, d = "2026-12-23") => new Date(`${d}T${hhmm}:00+05:30`);

// ---------------- pure rules ----------------
test("recommendation codes", () => {
  assert.equal(recCode(42, "2026-12-23"), "R20261223-42");
  assert.equal(parseRecCode("R20261223-42"), 42);
  assert.equal(parseRecCode("42"), 42);
  assert.equal(parseRecCode("x; drop"), null);
});

test("follow-ups: a decision is recorded only when the action or the stop changes", () => {
  assert.equal(followUp({ action: "HOLD", stopLoss: 90 }, { action: "HOLD", stopLoss: 90 }, []), null);
  assert.equal(followUp(null, { action: "HOLD", stopLoss: 90 }, [])!.kind, "HOLD");
  assert.equal(followUp({ action: "HOLD", stopLoss: 90 }, { action: "BOOK_PARTIAL", stopLoss: 90 }, ["T1 hit"])!.kind, "PARTIAL_EXIT");
  const trail = followUp({ action: "TRAIL_SL", stopLoss: 100 }, { action: "TRAIL_SL", stopLoss: 108 }, [])!;
  assert.equal(trail.kind, "TRAIL_SL");
  assert.deepEqual(trail.prevLevels, { stopLoss: 100 });
  assert.deepEqual(trail.newLevels, { stopLoss: 108 });
  assert.equal(followUp({ action: "TRAIL_SL", stopLoss: 108 }, { action: "EXIT", stopLoss: 108 }, ["reversal"])!.kind, "EXIT");
});

test("untriggered ideas: windows and expiry; never a trade", () => {
  assert.equal(sweepKind({ agent: "options", horizon: "intraday", researchDate: "2026-12-22" }, "2026-12-29", "2026-12-23", 0), "NOT_TRIGGERED");
  assert.equal(sweepKind({ agent: "options", horizon: "positional", researchDate: "2026-12-22" }, "2026-12-29", "2026-12-23", 0), null);
  assert.equal(sweepKind({ agent: "options", horizon: "positional", researchDate: "2026-12-22" }, "2026-12-29", "2026-12-24", 1), "NOT_TRIGGERED");
  assert.equal(sweepKind({ agent: "options", horizon: "positional", researchDate: "2026-12-22" }, "2026-12-22", "2026-12-23", 0), "EXPIRED");
  assert.equal(sweepKind({ agent: "equity", horizon: "3m", researchDate: "2026-12-15" }, null, "2026-12-22", 4), null);
  assert.equal(sweepKind({ agent: "equity", horizon: "3m", researchDate: "2026-12-15" }, null, "2026-12-23", 5), "NOT_TRIGGERED");
  const p = performance([
    derive({ entry: 100, stopLoss: 90, targets: [], underlyingStop: null, conviction: 80, createdAt: "x" }, [ev({ version: 1, kind: "ORIGINAL" }), ev({ version: 2, kind: "NOT_TRIGGERED", outcome: "not_triggered" })]),
  ]);
  assert.deepEqual([p.total, p.triggered, p.untriggered, p.closed, p.winRate], [1, 0, 1, 0, null]);
  assert.equal(exitOutcome(100, 120), "profit");
  assert.equal(exitOutcome(100, 80), "loss");
  assert.equal(exitOutcome(100, 100), "breakeven");
});

function ev(o: Partial<StoredEvent>): StoredEvent {
  return { id: o.version ?? 1, recId: 1, version: 1, at: "2026-12-23T04:05:00Z", eventDate: "2026-12-23", kind: "ORIGINAL", prevLevels: null, newLevels: null, prevConviction: null, newConviction: null, reason: "", indicatorSnapshot: null, marketDataAt: null, aiProvider: null, aiModel: null, notification: null, execution: "none", positionRef: null, fills: null, outcome: null, correctsEventId: null, details: null, ...o };
}

test("filters parse only known values; daily summary marks no-opportunity days", () => {
  const f = parseFilter({ from: "2026-12-01", asset: "option", horizon: "bogus", instrument: "nifty", status: "closed", result: "successful", mode: "paper", strategy: "x'; --" }, "2026-12-23");
  assert.deepEqual([f.from, f.assetClass, f.horizon, f.instrument, f.status, f.result, f.mode, f.strategy, f.month], ["2026-12-01", "option", null, "NIFTY", "closed", "successful", "paper", null, "2026-12"]);
  const s = daySummaries([{ researchDate: "2026-12-22", status: "completed", agent: "options", total: 40, errors: 1, signals: 0, recommendations: 0 }, { researchDate: "2026-12-23", status: "failed", agent: "options", total: 0, errors: 0, signals: 0, recommendations: 0 }], []);
  assert.equal(s.find((x) => x.date === "2026-12-22")!.noOpportunity, true);
  assert.equal(s.find((x) => x.date === "2026-12-23")!.noOpportunity, false, "a day with only failed runs is a failed day, not a no-opportunity day");
  const run = { researchDate: "2026-12-24", status: "completed" as const, agent: "options" as const, total: 40, errors: 0, signals: 0, recommendations: 0 };
  assert.equal(daySummaries([run], [], new Map([["2026-12-24", 2]]))[0].noOpportunity, false, "re-affirmed setups are opportunities");
  assert.equal(daySummaries([{ ...run, signals: 1 }], [])[0].noOpportunity, false, "a day with signals is not a no-opportunity day");
});

// ---------------- database ----------------
const db = { skip: noDbReason };

test("migration 017 is registered and the archive is detected", db, async () => {
  assert.ok(MIGRATIONS.some((m) => m.id === "017-recommendation-archive"));
  const { sql } = await scratchDb("archive_none", { migrate: false });
  try { assert.equal(await archiveReady(sql), false); } finally { await sql.end(); }
  const sql2 = await freshDb("archive_ready");
  try { assert.equal(await archiveReady(sql2), true); } finally { await sql2.end(); }
});

test("the spec's example history: five separately recorded versions; the original never changes", db, async () => {
  const sql = await freshDb("archive_history");
  try {
    const u = await makeUser(sql, "owner@example.test");
    const { id, created } = await recordRecommendation(sql, u, rec(), { at: at("09:35"), notification: "sent" });
    assert.equal(created, true);
    await appendEvent(sql, u, id, { kind: "HOLD", reason: "Trend and original thesis remain valid." }, at("10:05"));
    await appendEvent(sql, u, id, { kind: "PARTIAL_EXIT", reason: "First target condition met." }, at("10:30"));
    await appendEvent(sql, u, id, { kind: "TRAIL_SL", reason: "Validated trailing stop rule.", prevLevels: { stopLoss: 90 }, newLevels: { stopLoss: 108 } }, at("10:45"));
    await appendEvent(sql, u, id, { kind: "EXIT", reason: "Confirmed reversal and thesis invalidation." }, at("11:15"));
    const c = (await chronology(sql, u, id))!;
    assert.deepEqual(c.events.map((e) => [e.version, e.kind]), [[1, "ORIGINAL"], [2, "HOLD"], [3, "PARTIAL_EXIT"], [4, "TRAIL_SL"], [5, "EXIT"]]);
    assert.equal(c.events[0].notification, "sent");
    assert.deepEqual([c.rec.entry, c.rec.stopLoss, c.rec.targets, c.rec.conviction], [100, 90, [115, 125], 86], "original levels unchanged");
    assert.equal(c.d.levels.stopLoss, 108, "latest status shows the revised stop");
    assert.equal(c.d.status, "open", "advice to exit is not a recorded execution");
    assert.equal(c.d.execution, "none");
  } finally { await sql.end(); }
});

test("the database refuses UPDATE, DELETE and TRUNCATE; user deletion and an explicit purge still work", db, async () => {
  const sql = await freshDb("archive_immutable");
  try {
    const u = await makeUser(sql, "owner@example.test");
    const { id } = await recordRecommendation(sql, u, rec());
    await assert.rejects(sql`UPDATE agent_recommendations SET entry = 1 WHERE id = ${id}`, /append-only/);
    await assert.rejects(sql`UPDATE agent_recommendation_events SET reason = 'x' WHERE rec_id = ${id}`, /append-only/);
    await assert.rejects(sql`DELETE FROM agent_recommendations WHERE id = ${id}`, /append-only/);
    await assert.rejects(sql`DELETE FROM agent_recommendation_events WHERE rec_id = ${id}`, /append-only/);
    await assert.rejects(sql`TRUNCATE agent_recommendation_events CASCADE`, /append-only/);
    await recordRun(sql, u, { agent: "options", status: "completed", scheduled: true, total: 3, errors: 0, signals: 1, recommendations: 1 });
    await assert.rejects(sql`UPDATE agent_research_runs SET total = 9`, /append-only/);
    await sql.begin(async (tx) => {
      await tx`SELECT set_config('txp.archive_purge', 'on', true)`;
      await tx`DELETE FROM agent_research_runs WHERE user_id = ${u}`;
    });
    assert.equal((await sql`SELECT 1 FROM agent_research_runs WHERE user_id = ${u}`).length, 0, "authorised retention purge");
    await sql`DELETE FROM users WHERE id = ${u}`;
    assert.equal((await sql`SELECT 1 FROM agent_recommendations`).length, 0, "account deletion cascades");
  } finally { await sql.end(); }
});

test("same idea re-affirmed (not duplicated); a new idea supersedes an untriggered one and links to it", db, async () => {
  const sql = await freshDb("archive_dedupe");
  try {
    const u = await makeUser(sql, "owner@example.test");
    const a = await recordRecommendation(sql, u, rec(), { at: at("09:35") });
    const b = await recordRecommendation(sql, u, rec(), { at: at("09:50") });
    assert.deepEqual([b.id, b.created], [a.id, false]);
    assert.equal((await chronology(sql, u, a.id))!.events.length, 1, "same conviction, same day: nothing new to record");
    await recordRecommendation(sql, u, rec({ conviction: 90 }), { at: at("10:20") });
    const c1 = (await chronology(sql, u, a.id))!;
    assert.deepEqual(c1.events.map((e) => e.kind), ["ORIGINAL", "REAFFIRMED"]);
    assert.deepEqual([c1.events[1].prevConviction, c1.events[1].newConviction, c1.rec.conviction], [86, 90, 86]);
    const flip = await recordRecommendation(sql, u, rec({ dedupeKey: "options|NIFTY|intraday|signal#2026-12-29|25600|PE", instrument: "OPT:NIFTY:2026-12-29:25600:PE", strategy: "long_put" }), { at: at("11:00") });
    assert.equal(flip.created, true);
    const old = (await chronology(sql, u, a.id))!;
    assert.equal(old.d.status, "superseded");
    assert.deepEqual(old.children.map((x) => x.id), [flip.id]);
    assert.equal((await chronology(sql, u, flip.id))!.rec.parentId, a.id);
    assert.equal(await appendEvent(sql, u, a.id, { kind: "HOLD", reason: "late" }), null, "no ordinary decisions after a terminal event");
  } finally { await sql.end(); }
});

test("multi-day idea keeps its original ID; positions link to it; closes record the outcome; corrections never overwrite", db, async () => {
  const sql = await freshDb("archive_link");
  try {
    const u = await makeUser(sql, "owner@example.test");
    const pos = rec({ dedupeKey: "options|NIFTY|positional|signal#2026-12-29|25800|CE", horizon: "positional" });
    const a = await recordRecommendation(sql, u, pos, { at: at("10:00", "2026-12-22") });
    const b = await recordRecommendation(sql, u, pos, { at: at("10:00", "2026-12-23") });
    assert.equal(b.id, a.id);
    assert.deepEqual((await chronology(sql, u, a.id))!.events.map((e) => e.kind), ["ORIGINAL", "REAFFIRMED"], "cross-day update linked to the original");
    const owner = rec({ source: "owner_position", dedupeKey: "owner|opt:7#x", reason: "Owner logged", horizon: "positional" });
    const linked = await linkPosition(sql, u, { ref: "opt:7", instrument: pos.instrument, owner, levels: { entry: 101, stopLoss: 91, targets: [116, 126] }, qty: 75, price: 101 }, 10);
    assert.equal(linked, a.id);
    assert.equal(await linkPosition(sql, u, { ref: "opt:7", instrument: pos.instrument, owner, levels: {}, qty: 75, price: 101 }), a.id, "idempotent");
    await appendEvent(sql, u, a.id, { kind: "POSITION_CLOSED", reason: "Owner closed", execution: "owner_recorded", positionRef: "opt:7", outcome: "profit", details: { exitPrice: 120 } });
    let c = (await chronology(sql, u, a.id))!;
    assert.deepEqual([c.d.status, c.d.execution, c.d.outcome, c.d.exitPrice, c.d.pnlPct, c.rec.entry], ["closed", "owner_recorded", "profit", 120, 18.81, 100]);
    const closedEv = c.events.at(-1)!;
    await appendEvent(sql, u, a.id, { kind: "CORRECTION", reason: "Exit was 95, not 120 (typo).", correctsEventId: closedEv.id, outcome: "loss", details: { exitPrice: 95 } });
    c = (await chronology(sql, u, a.id))!;
    assert.deepEqual([c.d.outcome, c.d.exitPrice, c.d.corrected], ["loss", 95, true]);
    assert.equal(c.events.find((e) => e.id === closedEv.id)!.outcome, "profit", "the corrected event itself is unchanged");
    const orphan = await linkPosition(sql, u, { ref: "opt:8", instrument: "OPT:BANKNIFTY:2026-12-30:59000:PE", owner: rec({ source: "owner_position", dedupeKey: "owner|opt:8#x", instrument: "OPT:BANKNIFTY:2026-12-30:59000:PE", underlying: "BANKNIFTY" }), levels: {}, qty: 30, price: 200 });
    assert.notEqual(orphan, a.id);
    assert.equal((await chronology(sql, u, orphan))!.rec.source, "owner_position");
  } finally { await sql.end(); }
});

test("sweep archives untriggered and expired setups; failed and no-opportunity days stay; filters and calendar", db, async () => {
  const sql = await freshDb("archive_sweep");
  try {
    const u = await makeUser(sql, "owner@example.test");
    const intr = await recordRecommendation(sql, u, rec(), { at: at("10:00", "2026-12-22") });
    const exp = await recordRecommendation(sql, u, rec({ dedupeKey: "options|NIFTY|positional|signal#2026-12-22|25000|CE", instrument: "OPT:NIFTY:2026-12-22:25000:CE", horizon: "positional" }), { at: at("10:00", "2026-12-21") });
    const fresh = await recordRecommendation(sql, u, rec({ dedupeKey: "options|BANKNIFTY|positional|signal#2026-12-30|59000|CE", instrument: "OPT:BANKNIFTY:2026-12-30:59000:CE", underlying: "BANKNIFTY", horizon: "positional" }), { at: at("10:00", "2026-12-22") });
    assert.equal(await sweepUntriggered(sql, u, at("09:20")), 2);
    assert.equal(await sweepUntriggered(sql, u, at("09:21")), 0, "idempotent");
    assert.equal((await chronology(sql, u, intr.id))!.d.status, "not_triggered");
    assert.equal((await chronology(sql, u, exp.id))!.d.status, "expired");
    assert.equal((await chronology(sql, u, fresh.id))!.d.status, "open");
    await recordRun(sql, u, { agent: "options", status: "failed", scheduled: true, total: 0, errors: 0, signals: 0, recommendations: 0, note: "broker session expired", at: at("09:30", "2026-12-19") });
    await recordRun(sql, u, { agent: "options", status: "completed", scheduled: true, total: 40, errors: 0, signals: 0, recommendations: 0, at: at("09:30", "2026-12-18") });
    const runs = await runsBetween(sql, u, "2026-12-01", "2026-12-31");
    const days = daySummaries(runs, (await listArchive(sql, u, parseFilter({}, "2026-12-23"))).map((x) => ({ researchDate: x.rec.researchDate, d: x.d })));
    assert.equal(days.find((d) => d.date === "2026-12-18")!.noOpportunity, true);
    assert.equal(days.find((d) => d.date === "2026-12-19")!.failedRuns, 1);
    const cal = await calendarDays(sql, u, "2026-12");
    assert.deepEqual(cal.get("2026-12-22"), { runs: 0, recs: 2, failed: 0, reaffirmed: 0 });
    assert.equal((await listArchive(sql, u, parseFilter({ instrument: "BANKNIFTY" }, "2026-12-23"))).length, 1);
    assert.equal((await listArchive(sql, u, parseFilter({ status: "not_triggered" }, "2026-12-23"))).length, 1);
    assert.equal((await listArchive(sql, u, parseFilter({ date: "2026-12-21" }, "2026-12-23"))).length, 1);
    const other = await makeUser(sql, "other@example.test");
    assert.equal((await listArchive(sql, other, parseFilter({}, "2026-12-23"))).length, 0, "rows belong to one user");
    assert.equal(await chronology(sql, other, intr.id), null);
  } finally { await sql.end(); }
});

test("archive SQL only inserts", () => {
  const s = readFileSync("lib/agent/archive/store.ts", "utf8");
  assert.doesNotMatch(s, /\bUPDATE\s+agent_(recommendations|recommendation_events|research_runs)\b/i);
  assert.doesNotMatch(s, /\bDELETE\s+FROM\s+agent_(recommendations|recommendation_events|research_runs)\b/i);
});

test("builders: a scan row becomes its original recommendations, keyed like the Telegram ideas digest", async () => {
  const { optionsRowRecs, equityRowRec, ideaKeyOf } = await import("../lib/agent/archive/build.ts");
  const { ideaKeys } = await import("../lib/agent/opportunities.ts");
  const contract = { symbol: "NIFTY", style: "intraday", right: "CE", strike: 25800, expiry: "2026-12-29", premium: 101, stopLoss: 91, target1: 116, target2: 126, underlyingStop: 25480, summary: ["Breakout."], source: "rules" };
  const strat = { id: "bull_call_spread", name: "Bull call spread", symbol: "NIFTY", style: "intraday", expiry: "2026-12-29", view: "Bullish", conviction: 82, netPremium: 60,
    legs: [{ side: "BUY", right: "CE", strike: 25800 }, { side: "SELL", right: "CE", strike: 26000 }], analysis: ["Defined risk."], maxProfit: 1, maxLoss: 1, breakevens: [25860], rewardRisk: 1, risks: [], exitPlan: [], disclosures: [], greekPnl: null, source: "rules" };
  const row = {
    symbol: "NIFTY", style: "intraday", action: "BULLISH", score: 74, summary: "Bullish bias.", claude: null, signal: true, status: "SIGNAL", conviction: 86, pick: "25800 CE",
    spot: 25700, pcr: 1.1, support: 25500, resistance: 26000, dayChangePct: 0.4, probProfit: null, expiry: "2026-12-29", asOf: "2026-12-23T04:05:00Z",
    signalLevels: { strike: 25800, right: "CE", premium: 100, stopLoss: 90, target1: 115, target2: 125, underlyingStop: 25480, source: "rules" },
    ideas: { contract, strategies: [strat] },
  } as never;
  const recs = optionsRowRecs(row, "m");
  assert.deepEqual(recs.map((r) => r.source), ["scan_signal", "scan_strategy"]);
  assert.deepEqual([recs[0].entry, recs[0].stopLoss, recs[0].targets, recs[0].instrument], [101, 91, [116, 126], "OPT:NIFTY:2026-12-29:25800:CE"], "the matching idea's levels");
  assert.equal(recs[0].aiModel, null, "no Claude review, no AI model recorded");
  assert.deepEqual(recs.map(ideaKeyOf).sort(), ideaKeys(row).sort());
  assert.deepEqual(optionsRowRecs({ ...(row as object), error: "chain failed" } as never, null), []);
  assert.equal(equityRowRec({ symbol: "TCS", name: "TCS", sector: null, price: 4000, score: 1, action: "WATCH", conviction: 60, ret6m: null, rs6m: null, fromHigh52: 0, summary: "" }, null), null, "only BUY rows are recommendations");
  const eq = equityRowRec({ symbol: "TCS", name: "TCS", sector: "IT", price: 4000, score: 1, action: "BUY", conviction: 81, ret6m: null, rs6m: null, fromHigh52: 0, summary: "Trend.", entryHigh: 4010, stopLoss: 3800, target1: 4400 }, null)!;
  assert.deepEqual([eq.instrument, eq.entry, eq.stopLoss, eq.targets, eq.dedupeKey], ["NSE:TCS", 4010, 3800, [4400], "equity|TCS|3m#BUY"]);
});

test("the agents archive through best-effort hooks, and the page and correction API are owner only", () => {
  const svc = readFileSync("lib/agent/service.ts", "utf8");
  for (const h of ["archiveOptionsScan", "archiveFailedRun", "archiveOpenPosition", "archiveTick", "archiveClosePosition", "archiveSweep"]) assert.match(svc, new RegExp(`archive\\.${h}\\(`), h);
  // Every path that clears a scan in progress archives it as cancelled; manual level edits are archived.
  for (const f of ["app/api/agent/scan/route.ts", "app/api/agent/settings/route.ts"]) {
    const src = readFileSync(f, "utf8");
    assert.doesNotMatch(src, /scanJob: null/, f);
    assert.match(src, /cancelScanJob\(/, f);
  }
  assert.match(readFileSync("lib/agent/service.ts", "utf8"), /archive\.archivePositionEdit\(userId, before, after\)/, "web and Telegram edits share one archived helper");
  const eqSvc = readFileSync("lib/agent/equity/service.ts", "utf8");
  assert.equal((eqSvc.match(/patchEquityState\(userId, \{ job: null \}\)/g) ?? []).length, 1, "only cancelEquityScan clears the equity job, so every cancel is archived");
  assert.match(readFileSync("app/api/agent/archive/correct/route.ts", "utf8"), /exitPrice >= 0/, "an option that expired worthless can be corrected to 0");
  const eq = readFileSync("lib/agent/equity/service.ts", "utf8");
  for (const h of ["archiveEquityScan", "archiveBuyStock", "archiveHoldingEdit", "archiveStockDecision", "archiveSellStock"]) assert.match(eq, new RegExp(`archive\\.${h}\\(`), h);
  const hooks = readFileSync("lib/agent/archive/hooks.ts", "utf8");
  assert.match(hooks, /catch/);
  assert.doesNotMatch(hooks, /\bthrow\b/, "archiving never breaks the agent");
  const page = readFileSync("app/(terminal)/agent/archive/page.tsx", "utf8");
  assert.match(page, /if \(!isAdmin\(user\)\) notFound\(\)/);
  assert.match(page, /agentAccess\(user\)[\s\S]*access === "hidden"\) notFound\(\)/);
  assert.match(page, /migration 017/);
  const api = readFileSync("app/api/agent/archive/correct/route.ts", "utf8");
  assert.match(api, /adminHandler/);
  assert.match(api, /kind: "CORRECTION"/);
  assert.doesNotMatch(api, /user\.email/, "no email stored in the archive");
});

test("a same-day revision of levels is kept as an event; a historical purchase is not linked to a later idea", { skip: noDbReason }, async () => {
  const sql = await freshDb("archive_revise");
  try {
    const u = await makeUser(sql, "revise@example.test");
    const first = await recordRecommendation(sql, u, rec(), { at: at("09:35") });
    const again = await recordRecommendation(sql, u, rec({ entry: 104, stopLoss: 94, targets: [118, 128] }), { at: at("10:35") });
    assert.equal(again.id, first.id);
    const c = (await chronology(sql, u, first.id))!;
    assert.deepEqual([c.rec.entry, c.rec.stopLoss, c.rec.targets], [100, 90, [115, 125]], "the original stays as recorded");
    const ev = c.events.at(-1)!;
    assert.equal(ev.kind, "REAFFIRMED");
    assert.deepEqual([ev.prevLevels?.entry, ev.newLevels?.entry, ev.newLevels?.stopLoss], [100, 104, 94]);
    assert.match(ev.reason, /revised levels/);
    assert.deepEqual([c.d.levels.entry, c.d.levels.stopLoss], [104, 94], "the latest view follows the revision");
    await recordRecommendation(sql, u, rec({ entry: 104, stopLoss: 94, targets: [118, 128] }), { at: at("11:35") });
    assert.equal((await chronology(sql, u, first.id))!.events.length, 2, "an identical repeat adds nothing");
    // Realised P&L is from the recorded fill (100), not the later research entry (104 → 120).
    const ev0 = (await chronology(sql, u, first.id))!;
    const fake = [...ev0.events,
      { ...ev0.events[0], id: 900, version: 3, kind: "POSITION_LOGGED" as const, newLevels: { entry: 100 }, fills: [{ side: "BUY", qty: 75, price: 100 }], execution: "owner_recorded" as const },
      { ...ev0.events[0], id: 901, version: 4, kind: "REAFFIRMED" as const, newLevels: { entry: 120 }, fills: null },
      { ...ev0.events[0], id: 902, version: 5, kind: "POSITION_CLOSED" as const, newLevels: null, fills: null, outcome: "profit" as const, details: { exitPrice: 110 } }];
    assert.equal(derive(ev0.rec, fake).pnlPct, 10);
    const corr = { ...ev0.events[0], id: 903, version: 6, kind: "CORRECTION" as const, newLevels: null, fills: null, outcome: null, details: { exitPrice: 90 } };
    assert.deepEqual([derive(ev0.rec, [...fake, corr]).outcome, derive(ev0.rec, [...fake, corr]).pnlPct], ["loss", -10], "a corrected exit price re-derives the outcome");
    const eqRec = rec({ agent: "equity", source: "scan_equity", assetClass: "equity", dedupeKey: "equity|INFY|3m#BUY", instrument: "NSE:INFY", underlying: "INFY", strategy: "equity_trend", horizon: "3m", entry: 1500 });
    const idea = await recordRecommendation(sql, u, eqRec, { at: at("15:40") });
    const owner = { ...eqRec, source: "owner_holding" as const, dedupeKey: "owner|eq:77", conviction: null };
    const linked = await linkPosition(sql, u, { ref: "eq:77", instrument: "NSE:INFY", owner, levels: { entry: 1490 }, qty: 10, price: 1490, at: at("10:00", "2026-12-22") }, 30);
    assert.notEqual(linked, idea.id, "bought before the idea: an owner-recorded recommendation, not a trigger of the later one");
    const sameDay = await linkPosition(sql, u, { ref: "eq:78", instrument: "NSE:INFY", owner, levels: { entry: 1500 }, qty: 5, price: 1500, entryDate: "2026-12-23" }, 30);
    assert.equal(sameDay, idea.id, "a date-only purchase on the research day links to that day's idea");
    const fill = (await chronology(sql, u, idea.id))!.events.find((e) => e.kind === "POSITION_LOGGED")!.fills as { date?: string; at?: string }[];
    assert.deepEqual([fill[0].date, fill[0].at], ["2026-12-23", undefined], "no invented time of day");
    const pos = await recordRecommendation(sql, u, rec({ dedupeKey: "options|NIFTY|positional|signal#2026-12-29|25800|CE", horizon: "positional" }), { at: at("12:00") });
    const ownerOpt = { ...rec(), source: "owner_position" as const, dedupeKey: "owner|opt:5", horizon: "intraday", conviction: null };
    const intraLink = await linkPosition(sql, u, { ref: "opt:5", instrument: "OPT:NIFTY:2026-12-29:25800:CE", owner: ownerOpt, levels: { entry: 100 }, qty: 75, price: 100, at: at("12:30") });
    assert.equal(intraLink, first.id, "an intraday position triggers the intraday idea, not the newer positional one");
    assert.notEqual(intraLink, pos.id);
  } finally { await sql.end(); }
});

test("concurrent re-affirmation and owner events never lose an event", { skip: noDbReason }, async () => {
  const sql = await freshDb("archive_race");
  try {
    const u = await makeUser(sql, "race@example.test");
    const { id } = await recordRecommendation(sql, u, rec(), { at: at("09:35", "2026-12-21") });
    const days = ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"];
    const settled = await Promise.allSettled(days.flatMap((d, i) => [
      recordRecommendation(sql, u, rec({ conviction: 80 + i }), { at: at("09:40", d) }),
      appendEvent(sql, u, id, { kind: "AI_REVIEW", reason: `review ${i}` }, at("09:40", d)),
    ]));
    assert.deepEqual(settled.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason)), [], "no writer lost its event");
    const c = (await chronology(sql, u, id))!;
    assert.equal(c.events.filter((e) => e.kind === "AI_REVIEW").length, 5);
    assert.equal(c.events.filter((e) => e.kind === "REAFFIRMED").length, 5);
    assert.deepEqual(c.events.map((e) => e.version), Array.from({ length: 11 }, (_, k) => k + 1));
  } finally { await sql.end(); }
});

test("under the row lock: a traded idea is never swept, and one idea is claimed by one position", { skip: noDbReason }, async () => {
  const sql = await freshDb("archive_claim");
  try {
    const u = await makeUser(sql, "claim@example.test");
    const { id } = await recordRecommendation(sql, u, rec(), { at: at("09:35") });
    const owner = (ref: string) => ({ ...rec(), source: "owner_position" as const, dedupeKey: `owner|${ref}`, conviction: null });
    const [a, b] = await Promise.all(["opt:1", "opt:2"].map((ref) => linkPosition(sql, u, { ref, instrument: rec().instrument, owner: owner(ref), levels: { entry: 100 }, qty: 75, price: 100, at: at("09:50") })));
    assert.equal([a, b].filter((x) => x === id).length, 1, "exactly one position claims the agent idea");
    assert.notEqual(a, b, "the other gets its own owner-recorded recommendation");
    assert.equal(await appendEvent(sql, u, id, { kind: "NOT_TRIGGERED", reason: "late sweep" }), null, "a traded idea is not swept as untriggered");
    assert.equal((await chronology(sql, u, id))!.d.status, "triggered");
  } finally { await sql.end(); }
});

test("the sweep pages past ideas still inside their window", { skip: noDbReason }, async () => {
  const sql = await freshDb("archive_sweep_page");
  try {
    const u = await makeUser(sql, "sweep@example.test");
    const { TradingCalendar } = await import("../lib/xchart-sdk/calendar/index.ts");
    // Three equity ideas inside their 5-session window, then one intraday idea from yesterday that is overdue.
    for (const s of ["A", "B", "C"]) await recordRecommendation(sql, u, rec({ agent: "equity", source: "scan_equity", assetClass: "equity", dedupeKey: `equity|${s}|3m#BUY`, instrument: `NSE:${s}`, underlying: s, horizon: "3m" }), { at: at("15:40", "2026-12-22") });
    const late = await recordRecommendation(sql, u, rec({ dedupeKey: "options|NIFTY|intraday|signal#2026-12-31|26000|CE", instrument: "OPT:NIFTY:2026-12-31:26000:CE" }), { at: at("10:00", "2026-12-22") });
    const n = await sweepUntriggered(sql, u, at("15:30", "2026-12-23"), new TradingCalendar("NSE"), 2);
    assert.equal(n, 1);
    assert.equal((await chronology(sql, u, late.id))!.d.status, "not_triggered", "found on the second page");
  } finally { await sql.end(); }
});

test("a retention purge of an old recommendation keeps the newer one that superseded it", { skip: noDbReason }, async () => {
  const sql = await freshDb("archive_purge_chain");
  try {
    const u = await makeUser(sql, "purge@example.test");
    const old = await recordRecommendation(sql, u, rec(), { at: at("09:35", "2026-12-01") });
    const next = await recordRecommendation(sql, u, rec({ dedupeKey: "options|NIFTY|intraday|signal#2026-12-29|25900|CE", instrument: "OPT:NIFTY:2026-12-29:25900:CE" }), { at: at("10:35", "2026-12-01") });
    assert.equal((await chronology(sql, u, next.id))!.rec.parentId, old.id);
    await sql.begin(async (tx) => {
      await tx`SELECT set_config('txp.archive_purge', 'on', true)`;
      await tx`DELETE FROM agent_recommendations WHERE id = ${old.id}`;
    });
    const kept = (await chronology(sql, u, next.id))!;
    assert.equal(kept.rec.parentId, old.id, "the newer recommendation is untouched and still names its (purged) parent");
    assert.equal(kept.events[0].kind, "ORIGINAL");
    assert.equal(await chronology(sql, u, old.id), null);
  } finally { await sql.end(); }
});

test("an active idea older than any window is re-affirmed, not duplicated", { skip: noDbReason }, async () => {
  const sql = await freshDb("archive_old_active");
  try {
    const u = await makeUser(sql, "old@example.test");
    const eq = rec({ agent: "equity", source: "scan_equity", assetClass: "equity", dedupeKey: "equity|TCS|12m#BUY", instrument: "NSE:TCS", underlying: "TCS", horizon: "12m" });
    const first = await recordRecommendation(sql, u, eq, { at: at("15:40", "2026-08-03") });
    await linkPosition(sql, u, { ref: "eq:9", instrument: "NSE:TCS", owner: { ...eq, source: "owner_holding", dedupeKey: "owner|eq:9" }, levels: { entry: 100 }, qty: 1, price: 100, at: at("10:00", "2026-08-04") }, 30);
    const later = await recordRecommendation(sql, u, eq, { at: at("15:40", "2026-12-23") });
    assert.equal(later.id, first.id, "four months on, the same open setup keeps its one history");
    assert.equal((await chronology(sql, u, first.id))!.events.at(-1)!.kind, "REAFFIRMED");
  } finally { await sql.end(); }
});

test("a correction cannot turn a logged trade into a non-trade, or the reverse", { skip: noDbReason }, async () => {
  const open = { logged: true, closed: false }, closed = { logged: true, closed: true }, none = { logged: false, closed: false };
  assert.equal(correctionConflict("not_triggered", null, closed)?.includes("profit, loss or breakeven"), true);
  assert.equal(correctionConflict("profit", null, none)?.includes("No position was logged"), true);
  assert.equal(correctionConflict("loss", null, closed), null);
  assert.equal(correctionConflict(null, 95, closed), null);
  assert.equal(correctionConflict(null, null, open), null, "a reason-only correction is always allowed");
  assert.match(correctionConflict("profit", null, open) ?? "", /has not been closed/);
  assert.match(correctionConflict(null, 110, open) ?? "", /has not been closed/, "no exit price on an open position");
  const sql = await freshDb("archive_correction_conflict");
  try {
    const u = await makeUser(sql, "conflict@example.test");
    const a = await recordRecommendation(sql, u, rec(), { at: at("09:35", "2026-12-22") });
    await appendEvent(sql, u, a.id, { kind: "POSITION_LOGGED", reason: "Bought", positionRef: "opt:5", execution: "owner_recorded", fills: [{ price: 100, qty: 1 }] });
    await appendEvent(sql, u, a.id, { kind: "POSITION_CLOSED", reason: "Sold", outcome: "profit", details: { exitPrice: 110 } });
    assert.equal(await appendEvent(sql, u, a.id, { kind: "CORRECTION", reason: "Never traded", outcome: "not_triggered" }), null);
    const kept = (await chronology(sql, u, a.id))!;
    assert.equal(kept.d.status, "closed");
    assert.equal(kept.d.outcome, "profit");
    const b = await recordRecommendation(sql, u, rec({ dedupeKey: "options|BANKNIFTY|intraday|signal#2026-12-29|60000|CE", instrument: "OPT:BANKNIFTY:2026-12-29:60000:CE", underlying: "BANKNIFTY" }), { at: at("09:40", "2026-12-22") });
    assert.equal(await appendEvent(sql, u, b.id, { kind: "CORRECTION", reason: "Made money", outcome: "profit" }), null, "no position, no profit");
    await appendEvent(sql, u, b.id, { kind: "POSITION_LOGGED", reason: "Bought", positionRef: "opt:6", execution: "owner_recorded", fills: [{ price: 100, qty: 1 }] });
    assert.equal(await appendEvent(sql, u, b.id, { kind: "CORRECTION", reason: "Sold at 110", outcome: "profit", details: { exitPrice: 110 } }), null, "an open position gets no realised result");
    assert.equal((await chronology(sql, u, b.id))!.d.pnlPct, null);
  } finally { await sql.end(); }
  const hooks = readFileSync("lib/agent/archive/hooks.ts", "utf8");
  assert.match(hooks, /summary->>'jobId' = \$\{jobId\}/, "runs are deduplicated by job identity");
  assert.match(readFileSync("app/api/agent/archive/correct/route.ts", "utf8"), /correctionConflict\(outcome/);
});

test("a scan where every instrument failed is a failed run, not a day with no opportunity", () => {
  assert.equal(runStatus(5, 5), "failed");
  assert.equal(runStatus(5, 4), "completed");
  assert.equal(runStatus(0, 0), "completed");
  const days = daySummaries([{ researchDate: "2026-12-22", agent: "options", status: runStatus(3, 3), total: 3, analysed: 0, errors: 3, signals: 0, recommendations: 0 },
    { researchDate: "2026-12-22", agent: "options", status: "cancelled", total: 40, analysed: 10, errors: 0, signals: 0, recommendations: 0 }], []);
  assert.equal(days[0].noOpportunity, false);
  assert.equal(days[0].analysed, 10, "failed and never-reached instruments are not counted as analysed");
  assert.equal(days[0].failedRuns, 2);
});

test("a position deleted as entered in error is retracted: kept in history, no longer a trade, sweepable again", { skip: noDbReason }, async () => {
  const sql = await freshDb("archive_retract");
  try {
    const u = await makeUser(sql, "retract@example.test");
    const a = await recordRecommendation(sql, u, rec(), { at: at("09:35", "2026-12-22") });
    await appendEvent(sql, u, a.id, { kind: "POSITION_LOGGED", reason: "Bought", positionRef: "opt:7", execution: "owner_recorded", fills: [{ price: 100, qty: 1 }] });
    await appendEvent(sql, u, a.id, { kind: "TRAIL_SL", reason: "monitor", positionRef: "opt:7", newLevels: { stopLoss: 95 } });
    assert.equal((await chronology(sql, u, a.id))!.d.status, "triggered");
    assert.equal(await appendEvent(sql, u, a.id, { kind: "POSITION_RETRACTED", reason: "wrong", positionRef: "opt:99" }), null, "only a position logged here can be retracted");
    assert.ok(await appendEvent(sql, u, a.id, { kind: "POSITION_RETRACTED", reason: "entered in error", positionRef: "opt:7" }));
    const c = (await chronology(sql, u, a.id))!;
    assert.deepEqual(c.events.map((e) => e.kind), ["ORIGINAL", "POSITION_LOGGED", "TRAIL_SL", "POSITION_RETRACTED"], "nothing is deleted from the history");
    assert.equal(c.d.status, "open");
    assert.equal(c.d.execution, "none");
    assert.equal(c.d.levels.stopLoss, rec().stopLoss, "levels from the retracted position are not derived");
    assert.equal(activeLogged(c.events).length, 0);
    // Another position can now claim it, and an untriggered one is swept.
    const n = await sweepUntriggered(sql, u, at("15:30", "2026-12-24"));
    assert.equal(n, 1);
    assert.equal((await chronology(sql, u, a.id))!.d.status, "not_triggered");
    // A closed trade is never retracted.
    const b = await recordRecommendation(sql, u, rec({ dedupeKey: "options|BANKNIFTY|intraday|signal#2026-12-29|60000|CE", instrument: "OPT:BANKNIFTY:2026-12-29:60000:CE", underlying: "BANKNIFTY" }), { at: at("09:40", "2026-12-23") });
    await appendEvent(sql, u, b.id, { kind: "POSITION_LOGGED", reason: "Bought", positionRef: "opt:8", execution: "owner_recorded", fills: [{ price: 100, qty: 1 }] });
    await appendEvent(sql, u, b.id, { kind: "POSITION_CLOSED", reason: "Sold", outcome: "profit", details: { exitPrice: 110 }, positionRef: "opt:8" });
    assert.equal(await appendEvent(sql, u, b.id, { kind: "POSITION_RETRACTED", reason: "oops", positionRef: "opt:8" }), null);
  } finally { await sql.end(); }
  const bot = readFileSync("lib/agent/bot.ts", "utf8");
  assert.doesNotMatch(bot, /store\.(updatePosition|deletePosition)\(/, "Telegram edits and /undo go through the archived service helpers");
  assert.match(bot, /removePosition\(userId, last\.id/);
  const route = readFileSync("app/api/agent/positions/[id]/route.ts", "utf8");
  assert.match(route, /editPosition\(user\.id/);
  assert.match(route, /removePosition\(user\.id/);
  assert.match(readFileSync("lib/agent/equity/service.ts", "utf8"), /archivePositionRetracted\(userId, "equity"/);
});

test("recommendations, runs and re-affirmations share one date scope, open-ended ranges included", () => {
  const base = parseFilter({ month: "2026-12" }, "2026-12-24");
  assert.deepEqual([archiveScope(base, "2026-12-24").from, archiveScope(base, "2026-12-24").to], ["2026-12-01", "2026-12-31"]);
  const onlyTo = archiveScope({ ...base, to: "2026-10-15" }, "2026-12-24");
  assert.equal(onlyTo.from, "2000-01-01", "no lower bound is never the calendar month's first day");
  assert.equal(onlyTo.to, "2026-10-15");
  assert.deepEqual([onlyTo.scoped.from, onlyTo.scoped.to], [onlyTo.from, onlyTo.to], "the recommendation query uses the same bounds");
  const onlyFrom = archiveScope({ ...base, from: "2026-11-03" }, "2026-12-24");
  assert.deepEqual([onlyFrom.from, onlyFrom.to], ["2026-11-03", "2026-12-24"]);
  const one = archiveScope({ ...base, date: "2026-12-22" }, "2026-12-24");
  assert.deepEqual([one.from, one.to], ["2026-12-22", "2026-12-22"]);
  assert.match(readFileSync("app/(terminal)/agent/archive/page.tsx", "utf8"), /archiveScope\(f, today\)/);
});
