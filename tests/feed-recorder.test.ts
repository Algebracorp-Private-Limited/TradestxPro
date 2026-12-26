// Feed recorder: broker-tick classification, minute aggregation, footprint from minutes, storage and the recorder
// bundle. All prices, volumes and instruments are SYNTHETIC.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TickFlow, invalidMinute, type FlowMinute } from "../lib/xchart-pro/microstructure/tick-flow.ts";
import { FootprintBuilder, footprintFromMinutes } from "../lib/xchart-pro/flow/footprint.ts";
import type { QuoteEvent, TradeSide } from "../lib/xchart-pro/contracts/market-data.ts";
import { detectLttOffset, inWindow, istParts } from "../scripts/feed-recorder.ts";
import { flowKeepDays, flowSeriesFor, heartbeats, latestDay, pruneMinutes, readMinutes, recorderInstruments, recorderTokenOk, saveHeartbeat, saveMinutes } from "../lib/feed/store.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";
import { expectedObjects } from "../lib/migrations/schema-objects.ts";
import { freshDb, noDbReason } from "./helpers/test-db.ts";

const T0 = Date.parse("2026-12-21T09:20:00+05:30") / 1000; // a Monday, inside the session
const q = (t: number, ltp: number, cum: number, ltq: number, bid?: number, ask?: number): QuoteEvent => ({
  p: { provider: "Dhan", instrument: "NSE_EQ:1", exchange: "NSE_EQ", exchangeTime: t, receiptTime: t, quality: "provider", freshness: "live", entitlement: "user-broker-session", nature: "observed", missing: [] },
  ltp, ltq, cumVolume: cum, bid, ask,
});

test("TickFlow: baseline, matched vs unmatched volume, quote rule on the previous quote, tick-rule fallback", () => {
  const f = new TickFlow("NSE:SYN", 0.05);
  assert.deepEqual(f.push(q(T0, 100, 1000, 10, 99.95, 100.05)), [], "first update only sets the baseline");
  f.push(q(T0 + 1, 100.05, 1030, 20, 100, 100.1)); // dv 30, ltq 20 at the previous ask → buyer; 10 unknown
  f.push(q(T0 + 2, 100, 1040, 10, 99.95, 100.05)); // dv 10, ltq 10 at the previous bid (100) → seller
  f.push(q(T0 + 3, 100, 1040, 5)); // no volume change: nothing
  f.push(q(T0 + 4, 100.05, 1045, 50)); // dv 5: ltq capped at 5; quote mid 100 → 100.05 above → buyer
  const m = f.flush(T0 + 120)[0];
  assert.equal(m.series, "NSE:SYN");
  assert.equal(m.t0, Math.floor((T0 + 1) / 60) * 60);
  assert.deepEqual(m.cells, [[100.05, 0, 25, 10], [100, 10, 0, 0]]);
  assert.equal(m.matched, 35);
  assert.equal(m.total, 45);
  assert.equal(m.events, 3);
  assert.deepEqual([m.minDelta, m.maxDelta], [0, 20]);
  assert.equal(invalidMinute(m), null);
  // Tick rule when no quote is known: up-tick buyer, down-tick seller, unchanged keeps the last direction.
  const g = new TickFlow("NSE:SYN", 0.05);
  g.push(q(T0, 50, 0, 0)); g.push(q(T0 + 1, 50.1, 10, 10)); g.push(q(T0 + 2, 50.1, 15, 5)); g.push(q(T0 + 3, 50, 20, 5));
  assert.deepEqual(g.flush(0, true)[0].cells, [[50.1, 0, 15, 0], [50, 5, 0, 0]]);
});

test("TickFlow: volume reset restarts the baseline; minutes roll over in time order; late LTT never goes backwards", () => {
  const f = new TickFlow("NSE:SYN", 0.05);
  f.push(q(T0, 100, 500, 0));
  f.push(q(T0 + 10, 100, 520, 20, 99.9, 100.1)); // mid 100 → unknown side, matched
  assert.equal(f.push(q(T0 + 70, 100, 100, 5)).length, 0, "a volume decrease only restarts the baseline");
  assert.equal(f.resets, 1);
  const done = f.push(q(T0 + 75, 101, 130, 30, 100.9, 101.1));
  assert.deepEqual(done.map((x) => [x.t0, x.total]), [[Math.floor(T0 / 60) * 60, 20]], "the next traded minute closes the previous one");
  const late = f.push(q(T0 + 5, 101.5, 140, 10)); // exchange time earlier than the last: held at the last time
  assert.equal(late.length, 0);
  const m = f.flush(0, true)[0];
  assert.equal(m.t0, Math.floor((T0 + 75) / 60) * 60);
  assert.equal(m.total, 40);
});

test("invalidMinute rejects malformed rows", () => {
  const ok: FlowMinute = { series: "NSE:SYN", t0: 1_800_000_000 - (1_800_000_000 % 60), o: 10, h: 11, l: 9, c: 10.5, cells: [[10, 5, 5, 0]], minDelta: -1, maxDelta: 2, events: 2, matched: 10, total: 10 };
  assert.equal(invalidMinute(ok), null);
  assert.match(invalidMinute({ ...ok, t0: ok.t0 + 1 })!, /whole minute/);
  assert.match(invalidMinute({ ...ok, h: 8 })!, /high\/low/);
  assert.match(invalidMinute({ ...ok, total: 11 })!, /add up/);
  assert.match(invalidMinute({ ...ok, matched: 12 })!, /coverage/);
  assert.match(invalidMinute({ ...ok, series: "drop table" })!, /series/);
  assert.match(invalidMinute({ ...ok, cells: [[10, -1, 0, 0]] })!, /cell/);
  assert.match(invalidMinute({ ...ok, minDelta: 1 })!, /delta/);
});

test("footprintFromMinutes rebuilds 5-minute bars exactly as the builder does from the same updates", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const f = new TickFlow("NSE:SYN", 0.05);
  const direct = new FootprintBuilder({ timeframeS: 300, tick: 0.05 });
  const minutes: FlowMinute[] = [];
  let px = 200, cum = 10_000, lastPx = px, lastDir = 0, bid = 199.95, ask = 200.05;
  f.push(q(T0 - 300, px, cum, 0, bid, ask));
  for (let i = 1; i <= 900; i++) {
    const t = T0 - 300 + i * 2;
    px = Math.max(1, Number((px + (rnd() < 0.5 ? -0.05 : 0.05) * Math.floor(rnd() * 3)).toFixed(2)));
    const dv = Math.floor(rnd() * 40), ltq = Math.min(dv, Math.floor(rnd() * 25));
    const nb = Number((px - 0.05).toFixed(2)), na = Number((px + 0.05).toFixed(2));
    minutes.push(...f.push(q(t, px, cum + dv, ltq, nb, na)));
    if (dv > 0) {
      const mid = (bid + ask) / 2;
      let side: TradeSide = px > mid + 1e-9 ? "buy-aggressor" : px < mid - 1e-9 ? "sell-aggressor" : "unknown";
      if (side === "unknown") { const dir = px > lastPx ? 1 : px < lastPx ? -1 : lastDir; side = dir > 0 ? "buy-aggressor" : dir < 0 ? "sell-aggressor" : "unknown"; }
      if (px !== lastPx) lastDir = px > lastPx ? 1 : -1;
      lastPx = px;
      if (ltq > 0) direct.push(t, px, ltq, side);
      if (dv - ltq > 0) direct.push(t, px, dv - ltq, "unknown");
    }
    cum += dv; bid = nb; ask = na;
  }
  minutes.push(...f.flush(0, true));
  const fp = footprintFromMinutes(minutes, { timeframeS: 300, tick: 0.05 }, { provider: "Dhan", source: "dhan-feed" });
  const want = direct.bars();
  assert.equal(fp.basis, "broker-ticks");
  assert.match(fp.label, /not every trade/);
  assert.equal(fp.bars.length, want.length);
  for (let i = 0; i < want.length; i++) {
    const a = fp.bars[i], b = want[i];
    for (const k of ["t0", "open", "high", "low", "close", "bid", "ask", "unknown", "delta", "minDelta", "maxDelta", "poc"] as const) assert.ok(Math.abs((a[k] as number) - (b[k] as number)) < 1e-6, `bar ${i} ${k}: ${a[k]} vs ${b[k]}`);
    assert.deepEqual(a.cells.map((c) => [c.price, c.bid, c.ask, c.unknown, c.buyImbalance, c.sellImbalance]), b.cells.map((c) => [c.price, c.bid, c.ask, c.unknown, c.buyImbalance, c.sellImbalance]));
    assert.deepEqual(a.stacked, b.stacked);
  }
  assert.ok(fp.coverage > 0 && fp.coverage < 1);
  assert.equal(fp.provenance.nature, "approximated");
  assert.throws(() => footprintFromMinutes(minutes, { timeframeS: 30, tick: 0.05 }, { provider: "Dhan", source: "dhan-feed" }), /whole minutes/);
  assert.equal(footprintFromMinutes([...minutes, minutes[0]], { timeframeS: 300, tick: 0.05 }, { provider: "Dhan", source: "dhan-feed" }).rejected.length, 1, "a repeated minute is rejected, not double counted");
});

test("recorder helpers: market window in IST, LTT offset detection", () => {
  assert.equal(istParts(T0).date, "2026-12-21");
  assert.equal(inWindow(T0), true);
  assert.equal(inWindow(Date.parse("2026-12-21T08:55:00+05:30") / 1000), false);
  assert.equal(inWindow(Date.parse("2026-12-21T15:36:00+05:30") / 1000), false);
  assert.equal(inWindow(Date.parse("2026-12-26T10:00:00+05:30") / 1000), false, "Saturday");
  const s = (d: number) => Array.from({ length: 9 }, (_, i) => ({ ltt: T0 + i + d, receipt: T0 + i }));
  assert.equal(detectLttOffset(s(19_800)), 19_800);
  assert.equal(detectLttOffset(s(2)), 0);
  assert.equal(detectLttOffset(s(7_000)), null, "an unknown offset falls back to receipt time");
  assert.equal(detectLttOffset(s(0).slice(0, 3)), null);
});

test("recorder token: unset, short or wrong tokens are refused", () => {
  const req = (h?: string) => new Request("http://x/", { headers: h ? { authorization: h } : {} });
  const good = "r".repeat(40);
  assert.equal(recorderTokenOk(req(`Bearer ${good}`), { RECORDER_TOKEN: good }), true);
  assert.equal(recorderTokenOk(req(`Bearer ${good}`), {}), false);
  assert.equal(recorderTokenOk(req("Bearer short"), { RECORDER_TOKEN: "short" }), false);
  assert.equal(recorderTokenOk(req(`Bearer ${good}x`), { RECORDER_TOKEN: good }), false);
  assert.equal(recorderTokenOk(req(), { RECORDER_TOKEN: good }), false);
  assert.equal(flowKeepDays({}), 30);
  assert.equal(flowKeepDays({ FLOW_KEEP_DAYS: "0" }), 30);
  assert.equal(flowKeepDays({ FLOW_KEEP_DAYS: "7" }), 7);
});

test("migration 023: append-only, two tables, coverage and minute checks", () => {
  const m = MIGRATIONS.find((x) => x.id === "023-flow-minutes")!;
  assert.ok(m);
  assert.ok(MIGRATIONS.findIndex((x) => x.id === "023-flow-minutes") === MIGRATIONS.findIndex((x) => x.id === "022-data-backups") + 1, "append-only order");
  assert.deepEqual(expectedObjects(m.sql).tables.sort(), ["flow_minutes", "flow_recorder"]);
  assert.match(m.sql, /CHECK \(total >= matched\)/);
  assert.match(m.sql, /CHECK \(t0 % 60 = 0\)/);
});

test("store: save, replace, read, latest day, prune, heartbeat, instruments, index → futures", { skip: noDbReason }, async () => {
  const sql = await freshDb("flow_store");
  try {
    const t0 = Math.floor(T0 / 60) * 60;
    const m = (k: number, over: Partial<FlowMinute> = {}): FlowMinute => ({ series: "NSE:SYN", t0: t0 + 60 * k, o: 10, h: 11, l: 9, c: 10.5, cells: [[10, 4, 6, 0]], minDelta: -1, maxDelta: 3, events: 3, matched: 10, total: 10, ...over });
    const r = await saveMinutes(sql, "dhan-feed", [m(0), m(1), { ...m(2), total: 99 }, "junk"]);
    assert.equal(r.saved, 2);
    assert.deepEqual(r.rejected.map((x) => x.index), [2, 3]);
    await saveMinutes(sql, "dhan-feed", [m(1, { c: 10.75, cells: [[10, 1, 9, 0]] })]);
    const got = await readMinutes(sql, "NSE:SYN", "dhan-feed", t0, t0 + 86_400);
    assert.equal(got.length, 2);
    assert.deepEqual(got[1].cells, [[10, 1, 9, 0]], "a resent minute replaces the stored one");
    assert.equal(got[1].c, 10.75);
    const day = await latestDay(sql, "NSE:SYN", "dhan-feed");
    assert.equal(day![0], Date.parse("2026-12-21T00:00:00+05:30") / 1000);
    assert.equal(await latestDay(sql, "NSE:NONE", "dhan-feed"), null);
    await assert.rejects(sql`INSERT INTO flow_minutes (series, source, t0, o, h, l, c, cells, min_delta, max_delta, events, matched, total) VALUES ('X', 'dhan-feed', 61, 1, 1, 1, 1, '[]', 0, 0, 0, 0, 0)`, /check/i);
    assert.equal(await pruneMinutes(sql, 1, t0 + 2 * 86_400), 2);
    await saveHeartbeat(sql, "dhan-feed", { state: "open", packets: 12, coverage: 0.9, note: "x".repeat(500), version: "v" });
    const hb = await heartbeats(sql);
    assert.equal(hb[0].info.state, "open");
    assert.equal(hb[0].info.note!.length, 200);

    await sql`INSERT INTO instruments (exchange, token, symbol, breeze_code, name, tick_size) VALUES ('NSE', '901', 'SYNA', 'SYNA', 'Syn A', 0.1), ('NSE', '902', 'SYNB', 'SYNB', 'Syn B', NULL)`;
    await sql`INSERT INTO derivative_contracts (exchange, token, instrument_type, underlying, underlying_name, breeze_code, expiry, lot_size, tick_size)
      VALUES ('NFO', '5001', 'FUTIDX', 'NIFTY', 'Nifty 50', 'NIFTY', (now() AT TIME ZONE 'Asia/Kolkata')::date + 20, 75, 10),
             ('NFO', '5002', 'FUTIDX', 'NIFTY', 'Nifty 50', 'NIFTY', (now() AT TIME ZONE 'Asia/Kolkata')::date + 50, 75, 0.1),
             ('NFO', '5003', 'FUTIDX', 'NIFTY', 'Nifty 50', 'NIFTY', (now() AT TIME ZONE 'Asia/Kolkata')::date - 5, 75, 0.1)`;
    const inst = await recorderInstruments(sql, ["SYNA", "SYNB", "MISSING", "bad;sym"]);
    assert.deepEqual(inst.map((i) => [i.segment, i.securityId, i.series, i.tick]), [["NSE_FNO", "5001", "NFO:5001", 0.1], ["NSE_EQ", "901", "NSE:SYNA", 0.1], ["NSE_EQ", "902", "NSE:SYNB", 0.05]]);
    assert.deepEqual(await flowSeriesFor(sql, "NSE:SYNA"), { series: "NSE:SYNA", note: null });
    const idx = await flowSeriesFor(sql, "NSEIDX:NIFTY 50");
    assert.equal(idx!.series, "NFO:5001");
    assert.match(idx!.note!, /index has no traded volume: showing NIFTY futures/);
    assert.equal(await flowSeriesFor(sql, "NSEIDX:NIFTY IT"), null);
    assert.equal(await flowSeriesFor(sql, "DELTA:BTCUSD"), null);
  } finally {
    await sql.end();
  }
});

test("recorder: read-only, token never logged, bundle is current", async () => {
  const src = readFileSync("scripts/feed-recorder.ts", "utf8");
  assert.doesNotMatch(src, /\/orders|placeOrder|order_type|transactionType/i, "the recorder has no order code");
  assert.doesNotMatch(src, /log\([^)]*accessToken/, "the access token is never logged");
  assert.doesNotMatch(src, /writeFileSync\([^)]*accessToken/, "the access token is never written");
  const session = readFileSync("app/api/feed/session/route.ts", "utf8");
  assert.match(session, /recorderTokenOk\(req\)\) return fail\("Not found\.", 404\)/);
  assert.match(session, /no-store/);
  assert.doesNotMatch(session, /export async function (POST|PUT|DELETE)/);
  assert.match(readFileSync("app/api/feed/ingest/route.ts", "utf8"), /recorderTokenOk\(req\)\) return fail\("Not found\.", 404\)/);
  const flow = readFileSync("app/api/chart/flow/route.ts", "utf8");
  assert.match(flow, /owner\.id !== user\.id\) return fail\("Not found\.", 404\)/, "owner only, everyone else 404");
  assert.match(flow, /isAdmin\(user\)/);
  // The panel's only network use is this read-only GET; footprint files never leave the browser.
  const rf = readFileSync("components/chart/pro/recorded-flow.ts", "utf8");
  assert.equal((rf.match(/\bfetch\(/g) ?? []).length, 1);
  assert.match(rf, /fetch\(`\/api\/chart\/flow\?\$\{q\}`, \{ method: "GET"/);
  assert.doesNotMatch(rf, /body:|FormData|File\b|Blob|localStorage|eval\(/);
  const { bundleRecorder } = await import("../scripts/build-recorder.ts");
  assert.equal(await bundleRecorder(false), readFileSync("dist/feed-recorder.mjs", "utf8"), "dist/feed-recorder.mjs is stale: run node scripts/build-recorder.ts");
});
