import test from "node:test";
import assert from "node:assert/strict";
import { validateCondition, describe } from "../lib/intelligence/monitoring/conditions.ts";
import { createAlert, listAlerts, listNotifications, sourceAlertsAvailable } from "../lib/intelligence/monitoring/alerts.ts";
import { MonitorError, runMonitoring } from "../lib/intelligence/monitoring/store.ts";
import { MIGRATIONS, MIGRATIONS_TABLE_SQL } from "../lib/migrations/index.ts";
import { groupNode, leafNode, type ConsensusSpec } from "../lib/xchart-pro/consensus/spec.ts";
import { AUTO_PATTERN_TYPES } from "../lib/xchart-pro/patterns/autodraw.ts";
import { HandoffError, archiveAvailable, archiveSource, deleteArchive, listArchive, scanSource } from "../lib/xchart-pro/handoff/store.ts";
import { eodBars, evaluateOnBars } from "../lib/xchart-pro/handoff/series.ts";
import { freshDb, makeUser, noDbReason, scratchDb } from "./helpers/test-db.ts";

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86400e3).toISOString().slice(0, 10);
const ema = (length: number) => ({ kind: "indicator" as const, id: "ema", output: "value", params: { length } });
const emaCross: ConsensusSpec = {
  id: "ema-cross", name: "EMA cross", version: 1, revision: 1, description: "", enabled: true, confirmBars: 1, cooldownBars: 0, session: null,
  rules: {
    buy: groupNode("b0", "all", [leafNode({ kind: "compare", op: "crossesAbove", left: ema(5), right: ema(20) }, "b1")]),
    sell: groupNode("s0", "all", [leafNode({ kind: "compare", op: "crossesBelow", left: ema(5), right: ema(20) }, "s1")]),
  },
};
const SRC = { kind: "consensus" as const, spec: emaCross };
/** A down-then-up price path: EMA(5) crosses above EMA(20) once, near bar `turn + 5`. */
const path = (n: number, turn: number) => Array.from({ length: n }, (_, i) => (i < turn ? 200 - i : 200 - turn + (i - turn) * 2));
async function seed(sql: Awaited<ReturnType<typeof freshDb>>, series: string, closes: number[], from = 0) {
  const rows = closes.map((c, i) => ({ series, d: day(from + i), o: c, h: c * 1.01, l: c * 0.99, c, v: 1e6 }));
  await sql`INSERT INTO candles ${sql(rows)}`;
}

test("chart-source alert params: strict source check, chart-only sources refused, descriptions", () => {
  const ok = validateCondition("NSE:ABC", "xchart_source", NaN, { source: SRC, label: "My <b>rule</b>" });
  assert.ok(ok.ok);
  if (ok.ok) assert.equal(ok.params.label, "My brule/b", "markup stripped");
  assert.match(JSON.stringify(validateCondition("NSE:ABC", "xchart_source", 0, { source: { kind: "consensus", spec: { ...emaCross, script: "x" } } })), /unknown field script/);
  assert.match(JSON.stringify(validateCondition("NSE:ABC", "xchart_source", 0, { source: { kind: "signal", ruleId: "nope" } })), /unknown signal rule/);
  const engine = AUTO_PATTERN_TYPES.find((t) => t.engine === "chart" && t.bias === "bullish")!;
  assert.match(JSON.stringify(validateCondition("NSE:ABC", "xchart_source", 0, { source: { kind: "pattern", typeId: engine.id, confirmedOnly: true } })), /runs on the chart only/);
  assert.match(JSON.stringify(validateCondition("FO:NIFTY", "xchart_source", 0, { source: SRC })), /NSE:SYMBOL or NSEIDX/);
  assert.equal(describe("xchart_source", 0, { label: "Consensus · EMA cross (rev 1)" }), "Chart source: Consensus · EMA cross (rev 1)");
});

test("durable alerts on a chart source: refused before migration 013, then trigger on new sessions with the outcome, per user", { skip: noDbReason }, async () => {
  // Before migration 013: migrations up to 012 only.
  const { sql: old } = await scratchDb("handoff_old", { migrate: false });
  try {
    await old.unsafe(MIGRATIONS_TABLE_SQL);
    for (const m of MIGRATIONS.filter((m) => m.id < "013")) await old.unsafe(m.sql);
    const u = await makeUser(old, "a@example.test");
    await seed(old, "NSE:ABC", path(80, 40));
    assert.equal(await sourceAlertsAvailable(old), false);
    await assert.rejects(createAlert(old, u, { instrument: "NSE:ABC", condition: "xchart_source", threshold: 0, params: { source: SRC } }), (e: unknown) => e instanceof MonitorError && e.status === 503 && /migration 013/.test(e.message));
    assert.equal(await archiveAvailable(old), false);
  } finally {
    await old.end();
  }

  const sql = await freshDb("handoff_alerts");
  try {
    assert.equal(await sourceAlertsAvailable(sql), true);
    const alice = await makeUser(sql, "alice@example.test"), bob = await makeUser(sql, "bob@example.test");
    const closes = path(120, 60);
    await seed(sql, "NSE:ABC", closes.slice(0, 50));
    const id = await createAlert(sql, alice, { instrument: "NSE:ABC", condition: "xchart_source", threshold: 0, repeat: true, params: { source: SRC } });
    assert.ok(id > 0);
    const [row] = await listAlerts(sql, alice);
    assert.equal(row.category, "source");
    assert.match(row.description, /Chart source: Consensus · EMA cross/);
    assert.equal((await listAlerts(sql, bob)).length, 0, "bob does not see alice's alert");
    await runMonitoring(sql);
    assert.equal((await listNotifications(sql, alice)).items.length, 0, "nothing new yet");
    // New sessions arrive, including the turn: the BUY is reported on the session where it became known.
    await seed(sql, "NSE:ABC", closes.slice(50), 50);
    await runMonitoring(sql);
    const notes = (await listNotifications(sql, alice)).items;
    const buys = notes.filter((n) => /— BUY$/.test(n.title));
    assert.equal(buys.length, 1, JSON.stringify(notes.map((n) => n.title)));
    // The same session the chart's evaluator reports on the full series.
    const r = evaluateOnBars(emaCross, eodBars(closes.map((c, i) => ({ d: day(i), o: c, h: c * 1.01, l: c * 0.99, c, v: 1e6 }))), 86_400);
    assert.ok(r.ok);
    const ev = r.ok ? r.run.events.find((e) => e.outcome === "buy")! : null;
    assert.equal(buys[0].d, day(ev!.index));
    assert.match(buys[0].body, /not an execution price/);
    assert.match(buys[0].body, /not an order/);
    assert.equal((await listNotifications(sql, bob)).items.length, 0);
    // Idempotent: a second run on the same data adds nothing.
    await runMonitoring(sql);
    assert.equal((await listNotifications(sql, alice)).items.length, notes.length);
  } finally {
    await sql.end();
  }
});

test("MarketScan and the research archive on stored end-of-day bars, per user", { skip: noDbReason }, async () => {
  const sql = await freshDb("handoff_scan");
  try {
    const alice = await makeUser(sql, "alice@example.test"), bob = await makeUser(sql, "bob@example.test");
    const closes = path(100, 85);
    await seed(sql, "NSE:UPX", closes);
    await seed(sql, "NSE:FLAT", Array(100).fill(100));
    await seed(sql, "NSE:TINY", [1, 2, 3]);
    const r = evaluateOnBars(emaCross, eodBars(closes.map((c, i) => ({ d: day(i), o: c, h: c * 1.01, l: c * 0.99, c, v: 1e6 }))), 86_400);
    const buyAt = r.ok ? r.run.events.find((e) => e.outcome === "buy")!.index : -1;
    const within = 100 - buyAt;
    assert.ok(within >= 1 && within <= 20, `BUY inside the scan window (${buyAt})`);
    const scan = await scanSource(sql, SRC, ["UPX", "FLAT", "TINY", "MISSING", "bad symbol!"], within);
    assert.equal(scan.scanned, 2);
    assert.deepEqual(scan.noData.sort(), ["MISSING", "TINY"]);
    assert.deepEqual(scan.hits.map((h) => [h.symbol, h.outcome, h.date]), [["UPX", "BUY", day(buyAt)]]);
    assert.equal(scan.hits[0].through, day(99));
    assert.match(scan.notes.join(" "), /survivorship/);
    assert.equal((await scanSource(sql, SRC, ["UPX"], 1)).hits.length, buyAt === 99 ? 1 : 0, "only the last session by default");
    assert.equal((await scanSource(sql, SRC, ["UPX"], within - 1)).hits.length, 0, "a BUY before the window is not reported");
    const engine = AUTO_PATTERN_TYPES.find((t) => t.engine === "candles" && t.bias === "bullish")!;
    await assert.rejects(scanSource(sql, { kind: "pattern", typeId: engine.id, confirmedOnly: true }, ["UPX"]), (e: unknown) => e instanceof HandoffError && /chart only/.test(e.message));

    // Archive: the snapshot is the server's own evaluation; intraday and chart-only sources keep the definition only.
    const a = await archiveSource(sql, alice, { source: SRC, instrument: "UPX", timeframe: "1D", note: "turn <i>up</i>" });
    assert.equal(a.snapshot.evaluatedOn, "server end-of-day bars");
    assert.deepEqual((a.snapshot as { events: { date: string; outcome: string }[] }).events.map((e) => [e.date, e.outcome]).filter((e) => e[1] === "BUY"), [[day(buyAt), "BUY"]]);
    const b = await archiveSource(sql, alice, { source: SRC, instrument: "UPX", timeframe: "5m" });
    assert.equal(b.snapshot.evaluatedOn, "definition only");
    const c = await archiveSource(sql, alice, { source: { kind: "pattern", typeId: engine.id, confirmedOnly: true }, instrument: "UPX", timeframe: "1D" });
    assert.match(String((c.snapshot as { reason: string }).reason), /chart only/);
    await assert.rejects(archiveSource(sql, alice, { source: { kind: "script", code: "x" }, instrument: "UPX", timeframe: "1D" }), HandoffError);
    await assert.rejects(archiveSource(sql, alice, { source: SRC, instrument: "UPX", timeframe: "7m" }), /timeframe/);
    const items = await listArchive(sql, alice);
    assert.equal(items.length, 3);
    assert.equal(items.find((x) => x.id === a.id)!.note, "turn iup/i");
    assert.equal((await listArchive(sql, bob)).length, 0);
    assert.equal(await deleteArchive(sql, bob, a.id), false, "bob cannot delete alice's item");
    assert.equal(await deleteArchive(sql, alice, a.id), true);
    assert.equal((await listArchive(sql, alice)).length, 2);
  } finally {
    await sql.end();
  }
});
