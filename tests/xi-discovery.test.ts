import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dedupeKey, fromAsset, fromEquity, fromFutures, fromOptions, instrumentOutcome, LANE_IDS, LANES, outcome, toRecommendation, coverage, type Candidate } from "../lib/intelligence/xi/discovery.ts";
import { acquireLease, blockRun, claimItems, releaseItem, discoveryReady, failItem, finishItem, openRun, refreshCounts, releaseLease } from "../lib/intelligence/xi/discovery-store.ts";
import { recordRecommendation, listArchive, sweepUntriggered } from "../lib/agent/archive/store.ts";
import { sweepKind } from "../lib/agent/archive/model.ts";
import { verifyArchive } from "../lib/agent/archive/verify.ts";
import type { EquityBrief } from "../lib/intelligence/xi/equity-research.ts";
import type { FuturesBrief } from "../lib/intelligence/xi/futures-research.ts";
import type { OptionsBrief } from "../lib/intelligence/xi/options-research.ts";
import type { AssetOpportunity } from "../lib/intelligence/xi/asset-core.ts";
import { makeUser, noDbReason, scratchDb } from "./helpers/test-db.ts";

const eqOpp = (over: Record<string, unknown> = {}) => ({
  horizon: "swing", label: "Swing", status: "qualified", direction: "long", thesisKind: "technical", thesis: "Long RELIANCE: swing profile qualifies bullish",
  entryTrigger: "A daily close above 1500", entryZone: { low: 1495, high: 1505 }, stop: 1450, invalidation: ["Close below 1450"],
  targets: [{ label: "Target 1", price: 1600 }, { label: "Target 2", price: 1700 }], valuationScenarios: null, holding: "up to 10 sessions",
  risk: { riskPerShare: 50, rewardRisk: 2, quantity: 10, capital: 15000, maxLoss: 500, costs: 40, trailing: "Trail one ATR", timeExit: "10 sessions" },
  supporting: ["Trend (1D): bullish"], contradicting: [], unmet: [], engineStatus: null, mtf: null, ...over,
});
const eqBrief = (opps: unknown[], blocking: string[] = []) => ({ symbol: "RELIANCE", name: "Reliance", exchange: "NSE", industry: null, price: 1500, priceTime: "2026-12-24T10:00:00Z", opportunities: opps, analysis: [], fundamentals: null, monitoring: { status: "not monitored", detail: "", recs: [] }, chartUrl: "/charts?symbol=NSE%3ARELIANCE", futures: null, verification: { blocking, warnings: [] }, provenance: [], generatedAt: "", durationMs: 1 }) as unknown as EquityBrief;

test("every asset class has a lane, an archive agent and an archive asset class", () => {
  assert.deepEqual(LANE_IDS.sort(), ["commodity", "crypto", "equity", "forex", "index_future", "index_option", "investment", "stock_future", "stock_option"]);
  for (const id of LANE_IDS) assert.ok(LANES[id].agent && LANES[id].assetClass && LANES[id].universe, id);
  // The archive's 019 agent list covers every lane's agent.
  const m019 = readFileSync("lib/migrations/019-archive-multi-asset.ts", "utf8");
  for (const id of LANE_IDS) assert.match(m019, new RegExp(`'${LANES[id].agent}'`), id);
});

test("equity: qualified swing setup becomes a complete recommendation; long-term goes to the investment lane", () => {
  const cs = fromEquity(eqBrief([eqOpp(), eqOpp({ horizon: "long-term", thesisKind: "fundamental", valuationScenarios: { bear: 1200, base: 1700, bull: 2100 } })]));
  assert.equal(cs[0].lane, "equity");
  assert.equal(cs[1].lane, "investment");
  assert.deepEqual(cs[1].investment, { accumulation: { low: 1495, high: 1505 }, scenarios: { bear: 1200, base: 1700, bull: 2100 } });
  assert.equal(outcome(cs[0]).outcome, "qualified");
  const r = toRecommendation(cs[0], cs[0].priceAt);
  assert.equal(r.agent, "equity"); assert.equal(r.source, "xi_discovery"); assert.equal(r.entry, 1500); assert.equal(r.stopLoss, 1450);
  assert.deepEqual(r.targets, [1600, 1700]);
  const o = r.original as Record<string, unknown>;
  for (const k of ["entryZone", "entryTrigger", "invalidation", "exits", "rewardRisk", "sizing", "supporting", "contradicting", "chart", "price", "priceAt"]) assert.ok(k in o, k);
  assert.equal((o.exits as { trailing: string }).trailing, "Trail one ATR");
  assert.equal(dedupeKey(cs[0]), "xi|equity|NSE:RELIANCE|swing#LONG");
  assert.equal(toRecommendation(cs[1], null).agent, "investment");
});

test("qualification: withheld levels, watch, blocking verification and rejections are never archived", () => {
  const withheld = fromEquity(eqBrief([eqOpp({ entryZone: null, stop: null, targets: [], invalidation: [] })]))[0];
  assert.equal(outcome(withheld).outcome, "withheld");
  assert.equal(outcome(fromEquity(eqBrief([eqOpp({ status: "watch", unmet: ["Multi-timeframe: not aligned"] })]))[0]).outcome, "watch");
  const blocked = fromEquity(eqBrief([eqOpp()], ["Price is stale"]))[0];
  assert.deepEqual(outcome(blocked), { outcome: "rejected", reason: "Verification blocks the data: Price is stale" });
  assert.equal(outcome(fromEquity(eqBrief([eqOpp({ status: "insufficient", unmet: ["Needs 200 bars"] })]))[0]).outcome, "insufficient");
  assert.equal(instrumentOutcome([withheld, fromEquity(eqBrief([eqOpp()]))[0]]), "qualified");
  assert.equal(instrumentOutcome([]), "insufficient");
  assert.deepEqual(coverage(["qualified", "watch", "withheld", "rejected", "insufficient"]), { scanned: 5, qualified: 1, withheld: 1, watch: 1, rejected: 2 });
});

test("futures, commodity/forex/crypto and options map their own levels without inventing any", () => {
  const fo = { horizon: "swing", label: "Swing", status: "qualified", side: "SHORT", contract: { id: "NIFTY26JANFUT", expiry: "2026-01-29", daysToExpiry: 30, lot: 75, exchange: "NFO" }, thesis: "Short NIFTY", entryTrigger: 25000, entryZone: { low: 24950, high: 25000 }, stop: 25200, targets: [{ label: "Target 1", price: 24700 }], trailing: "trail", holding: "10 sessions", perLot: { notional: 1, lossAtStop: 1, profitT1: 1, profitT2: 1, costs: 120 }, sizing: { lots: 1, quantity: 75, plannedRisk: 15000 }, margin: { verified: false, note: "No verified margin." }, rewardRisk: 1.5, reversal: ["Close above 25200"], risk: [], supporting: [], contradicting: [], unmet: [] };
  const fb = { underlying: "NIFTY", assetClass: "index", contracts: [{ price: 25010 }], spotTime: "t", opportunities: [fo], chartUrls: { derivatives: "/charts?symbol=NFO" }, verification: { blocking: [], warnings: [] } } as unknown as FuturesBrief;
  const [f] = fromFutures(fb);
  assert.equal(f.lane, "index_future"); assert.equal(f.action, "SELL"); assert.equal(f.contract?.lot, 75);
  assert.equal(f.exits.expiry, "Exit or roll before the 2026-01-29 expiry.");
  assert.ok(f.unmet.includes("No verified margin."), "an unverified margin is stated, not assumed");
  assert.equal(toRecommendation(f, null).assetClass, "future");

  const ao = { horizon: "swing", label: "Swing", status: "watch", side: "LONG", contract: { id: "GOLD26FEB", expiry: "2026-02-05", lot: 1, unit: "kg", currency: "INR" }, thesis: "Long gold", entryTrigger: null, entryZone: null, stop: null, targets: [], trailing: null, holding: "", perLot: null, sizing: null, margin: { verified: false, perLot: null, note: "No margin source." }, rewardRisk: null, reversal: [], risk: [], supporting: [], contradicting: [], unmet: ["Prices are delayed"] } as unknown as AssetOpportunity;
  const [g] = fromAsset("commodity", "GOLD", [ao], [], null, null, null);
  assert.equal(g.instrument, "MCX:GOLD26FEB"); assert.equal(outcome(g).outcome, "watch");
  assert.equal(fromAsset("crypto", "BTC", [{ ...ao, contract: { ...ao.contract!, id: "BTCUSD" } }], [], "/charts?symbol=DELTA%3ABTCUSD", 1, "t")[0].instrument, "DELTA:BTCUSD");

  const none = fromOptions({ underlying: "NIFTY", kind: "index", horizon: "positional", spot: 25000, chainTime: "t", recommendation: null, selected: null, selectionRule: "Delta 0.35–0.55", views: { underlying: "/charts?symbol=NIFTY" }, verification: { blocking: [], warnings: [] } } as unknown as OptionsBrief);
  assert.equal(none.length, 1); assert.equal(outcome(none[0]).outcome, "rejected");
  const ob = {
    underlying: "NIFTY", kind: "index", horizon: "positional", spot: 25000, chainTime: "2026-12-24T09:30:00Z", selectionRule: "rule", payoff: [{ s: 1, pnl: 2 }],
    selected: { right: "CE", candidate: { spreadPct: 1.2, iv: 14, ivSource: "broker", delta: 0.45, gamma: 0.001, theta: -8, vega: 12, rho: 3, greeksSource: "broker", oi: 100000, oiChange: 5000, volume: 9000 }, why: ["Delta 0.45 within range"] },
    recommendation: { status: "qualified", right: "CE", unmet: [], supporting: ["Trend: bullish"], contradicting: [],
      underlying: { price: 25000, entryTrigger: "A 15m close above 25050", entryZone: null, invalidation: 24800, stop: 24800, t1: 25300, t2: 25500, t3: 25700 },
      option: { id: "NIFTY 25000 CE 2027-01-07", strike: 25000, right: "CE", side: "BUY", expiry: "2027-01-07", daysToExpiry: 14, lot: 75, premium: 200, bid: 199, ask: 201, entryPremium: { low: 195, high: 205 }, premiumStop: 150, t1: 260, t2: 320, trailing: "trail", timeExit: "Exit 2 sessions before expiry" },
      quant: { maxRiskPerLot: 15000, lossAtStopPerLot: 3750, profitT1PerLot: 4500, profitT2PerLot: 9000, rewardRisk: 1.2, breakevenAtExpiry: 25200, worthlessIf: "Expires worthless if NIFTY closes at or below 25000 on 2027-01-07.", intrinsic: 0, extrinsic: 200, preExpiryValue: 200, costsPerLot: 60, slippagePerLot: 150, lots: 2, capitalRequired: 30000 }, disclosures: [] },
    views: { underlying: "/charts?symbol=NIFTY", contract: "/charts?token=123" }, verification: { blocking: [], warnings: [] },
  } as unknown as OptionsBrief;
  const [op] = fromOptions(ob);
  assert.equal(op.lane, "index_option"); assert.equal(op.action, "BUY CE"); assert.equal(op.entry, 200); assert.equal(op.stop, 150);
  assert.deepEqual(op.targets.map((t) => t.price), [260, 320]);
  assert.equal(op.chart, "/charts?token=123", "the exact contract chart");
  for (const k of ["iv", "delta", "gamma", "theta", "vega", "oi", "breakeven", "maxRiskPerLot", "payoff", "underlyingTargets"]) assert.ok(op.option && k in op.option, k);
  assert.equal(op.sizing?.maxLoss, 30000);
  assert.equal(op.contract?.underlyingStop, 24800);
  assert.equal(outcome(op).outcome, "qualified");
  const r = toRecommendation(op, op.priceAt);
  assert.equal(r.expiry, "2027-01-07"); assert.equal(r.underlyingStop, 24800); assert.equal(r.agent, "options");
});

test("entry windows: discovery ideas get windows that fit their horizon", () => {
  const k = (agent: string, horizon: string, n: number) => sweepKind({ agent, horizon, researchDate: "2026-12-01" } as never, null, "2026-12-24", n);
  assert.equal(k("investment", "long-term", 19), null); assert.equal(k("investment", "long-term", 20), "NOT_TRIGGERED");
  assert.equal(k("futures", "positional", 9), null); assert.equal(k("futures", "positional", 10), "NOT_TRIGGERED");
  assert.equal(k("futures", "swing", 5), "NOT_TRIGGERED"); assert.equal(k("crypto", "intraday", 0), "NOT_TRIGGERED");
  assert.equal(k("options", "positional", 1), "NOT_TRIGGERED", "options unchanged");
  assert.equal(k("equity", "swing", 4), null, "equity unchanged");
});

test("the monitor follows discovery recommendations and records its decisions in the archive", () => {
  const src = readFileSync("lib/intelligence/xi/monitor-server.ts", "utf8");
  assert.match(src, /activeDiscoveryRecs\(sql, userId, now\)/, "openItems includes archived recommendations");
  assert.match(readFileSync("lib/intelligence/xi/discovery-store.ts", "utf8"), /source = .xi_discovery./);
  assert.match(src, /discoveryTick\(/, "the wider scan runs discovery");
  assert.match(src, /appendEvent\(sql, userId, it\.recId/, "decisions are appended to the archive");
  assert.doesNotMatch(src, /events: \[\], qualifiedSetup: false/, "qualifiedSetup and events are no longer constant");
});

test("database: job store checkpoints, retries, expired claims, leases and coverage", { skip: noDbReason }, async () => {
  const { sql } = await scratchDb("xidisc");
  try {
    assert.deepEqual((await discoveryReady(sql)).missing, []);
    const uid = await makeUser(sql, "owner@example.test");
    const t0 = new Date("2026-12-24T05:00:00Z");
    let run = await openRun(sql, uid, "equity", "2026-12-24", "NIFTY 500", ["A", "B", "C"]);
    assert.equal(run.queued, 3); assert.equal(run.status, "running");
    assert.equal((await openRun(sql, uid, "equity", "2026-12-24", "NIFTY 500", ["A", "B", "C", "D"])).queued, 4, "resumes the same run; new members are added once");
    const a = await claimItems(sql, run.id, "w1", 2, 60_000, t0);
    assert.deepEqual(a.map((x) => x.instrument), ["A", "B"]);
    assert.deepEqual((await claimItems(sql, run.id, "w2", 5, 20_000, t0)).map((x) => x.instrument), ["C", "D"], "claimed items are not handed out twice");
    await finishItem(sql, run.id, "A", { outcome: "qualified", reason: "ok", recIds: [] }, t0);
    await finishItem(sql, run.id, "B", { outcome: "withheld", reason: "levels withheld", recIds: [] }, t0);
    await failItem(sql, run.id, "C", "provider timeout", t0);
    // D's worker crashed: its claim expires and another worker takes it.
    const later = new Date(t0.getTime() + 30_000);
    assert.deepEqual((await claimItems(sql, run.id, "w3", 5, 60_000, later)).map((x) => x.instrument), ["D"], "C waits for its backoff; D's expired claim is retaken");
    await finishItem(sql, run.id, "D", { outcome: "rejected", reason: "no setup", recIds: [] }, later);
    run = await refreshCounts(sql, run.id, later);
    assert.deepEqual([run.scanned, run.qualified, run.watch, run.rejected, run.failed, run.status], [3, 1, 1, 1, 1, "running"], "a retryable failure keeps the run open");
    const retry = new Date(t0.getTime() + 121_000);
    const c = await claimItems(sql, run.id, "w4", 5, 60_000, retry);
    assert.deepEqual(c, [{ instrument: "C", attempts: 2 }]);
    await finishItem(sql, run.id, "C", { outcome: "qualified", reason: "ok", recIds: [] }, retry);
    run = await refreshCounts(sql, run.id, retry);
    assert.deepEqual([run.scanned, run.qualified, run.failed, run.status], [4, 2, 0, "completed"]);
    // Three failures end the retries; the run completes with the failure counted, not hidden.
    let r2 = await openRun(sql, uid, "crypto", "2026-12-24", "list", ["BTC"]);
    for (let i = 0, t = t0.getTime(); i < 3; i++, t += 3_600_000) { await claimItems(sql, r2.id, "w", 1, 60_000, new Date(t)); await failItem(sql, r2.id, "BTC", "down", new Date(t)); }
    assert.deepEqual(await claimItems(sql, r2.id, "w", 1, 60_000, new Date(t0.getTime() + 20 * 3_600_000)), []);
    r2 = await refreshCounts(sql, r2.id);
    assert.deepEqual([r2.failed, r2.status], [1, "completed"]);
    // A large universe: one claim takes exactly n items. Regression: statistics taken while the table was small made the
    // planner rescan the locking selection once per row (a nested-loop semi join), claiming almost the whole universe.
    await sql`ANALYZE xi_scan_items`;
    const big = await openRun(sql, uid, "investment", "2026-12-24", "NIFTY 500", Array.from({ length: 600 }, (_, k) => `S${String(k).padStart(3, "0")}`));
    assert.equal((await claimItems(sql, big.id, "w", 2, 60_000, t0)).length, 2);
    assert.equal((await claimItems(sql, big.id, "w", 3, 60_000, t0)).length, 3);
    const [{ n: scanning }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM xi_scan_items WHERE run_id = ${big.id} AND status = 'scanning'`;
    assert.equal(scanning, 5);
    // A deferred item goes back to the queue without spending an attempt.
    const [d1] = await claimItems(sql, big.id, "w", 1, 60_000, t0);
    await releaseItem(sql, big.id, d1.instrument);
    const [{ st, at }] = await sql<{ st: string; at: number }[]>`SELECT status AS st, attempts AS at FROM xi_scan_items WHERE run_id = ${big.id} AND instrument = ${d1.instrument}`;
    assert.deepEqual([st, at], ["queued", 0]);
    const b = await blockRun(sql, uid, "stock_option", "2026-12-24", "contract master", "No current derivative contracts.");
    assert.deepEqual([b.status, b.blockedReason], ["blocked", "No current derivative contracts."]);
    // Leases: exclusive until they expire or are released.
    assert.equal(await acquireLease(sql, "job", "w1", 60_000, t0), true);
    assert.equal(await acquireLease(sql, "job", "w2", 60_000, t0), false);
    assert.equal(await acquireLease(sql, "job", "w1", 60_000, t0), true, "the holder renews");
    assert.equal(await acquireLease(sql, "job", "w2", 60_000, new Date(t0.getTime() + 61_000)), true, "an expired lease is taken over");
    await releaseLease(sql, "job", "w2");
    assert.equal(await acquireLease(sql, "job", "w3", 60_000, t0), true);
  } finally {
    await sql.end();
  }
});

test("database: discovery recommendations archive once per day, re-affirm revised levels, and the centre and sweep read them", { skip: noDbReason }, async () => {
  const { sql } = await scratchDb("xidiscarch");
  try {
    const uid = await makeUser(sql, "owner@example.test");
    const at = new Date("2026-12-24T05:00:00Z");
    const c = fromEquity(eqBrief([eqOpp()]))[0];
    const first = await recordRecommendation(sql, uid, toRecommendation(c, null), { at });
    assert.equal(first.created, true);
    const again = await recordRecommendation(sql, uid, toRecommendation({ ...c, stop: 1460 } as Candidate, null), { at });
    assert.deepEqual(again, { id: first.id, created: false }, "revised levels re-affirm the same recommendation");
    const [e] = await listArchive(sql, uid, { from: null, to: null, date: null, assetClass: null, instrument: "RELIANCE", strategy: null, horizon: null, original: null, status: null, result: null, mode: null, month: "2026-12" });
    assert.deepEqual(e.events.map((x) => x.kind), ["ORIGINAL", "REAFFIRMED"]);
    assert.equal(e.rec.stopLoss, 1450, "the original is never overwritten");
    // Closed the same day, then found again: the existing row is reused (migration 019's unique index).
    await sql`INSERT INTO agent_recommendation_events (rec_id, user_id, version, event_date, kind, reason) VALUES (${first.id}, ${uid}, 3, '2026-12-24', 'CANCELLED', 'test')`;
    assert.deepEqual(await recordRecommendation(sql, uid, toRecommendation(c, null), { at }), { id: first.id, created: false });
    // Other agents archive through the same store.
    const fut = await recordRecommendation(sql, uid, { ...toRecommendation(c, null), agent: "futures", assetClass: "future", dedupeKey: "xi|index_future|NFO:NIFTY|positional#SHORT", instrument: "NFO:NIFTY", horizon: "positional" }, { at });
    assert.equal(fut.created, true);
    // An entry the monitor saw trigger is never swept as untriggered.
    await sql`INSERT INTO agent_recommendation_events (rec_id, user_id, version, event_date, kind, reason) VALUES (${fut.id}, ${uid}, 2, '2026-12-24', 'ENTRY_TRIGGERED', 'test')`;
    assert.equal(await sweepUntriggered(sql, uid, new Date("2027-02-15T05:00:00Z")), 0);
  } finally {
    await sql.end();
  }
});

test("database: archive verification runs the real code and keeps nothing", { skip: noDbReason }, async () => {
  const { sql } = await scratchDb("xiverify");
  try {
    const uid = await makeUser(sql, "owner@example.test");
    const v = await verifyArchive(sql, uid);
    assert.equal(v.ok, true, JSON.stringify(v.checks.filter((c) => c.ok === false)));
    assert.deepEqual(v.checks.map((c) => c.id), ["insert", "retrieve", "dedupe", "append", "no-update", "no-delete", "no-event-edit", "centre", "agent-page", "multi-asset", "monitor-kinds", "monitor", "once-per-day"]);
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM agent_recommendations`;
    assert.equal(n, 0, "rolled back");
  } finally {
    await sql.end();
  }
});
