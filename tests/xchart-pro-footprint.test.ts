/**
 * XFlow footprint (B.34). Trades and snapshots below are SYNTHETIC test vectors with hand-computed expectations.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { FootprintBuilder, barStart, footprintFromIntervals, footprintFromTrades, footprintPrimitives, resolveOptions, rowOf } from "../lib/xchart-pro/flow/footprint.ts";
import { parseRecording, parseTime, parseTradesCsv, splitCsv } from "../lib/xchart-pro/flow/import.ts";
import { inferFlowFromSnapshots } from "../lib/xchart-pro/microstructure/trades.ts";
import { RECORD_FORMAT, SnapshotRecorder, toLine } from "../lib/xchart-pro/microstructure/recorder.ts";
import { validatePrimitive } from "../lib/xchart-pro/primitives.ts";
import { validateProvenance, type Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import type { QuoteEvent, TradeEvent, TradeSide } from "../lib/xchart-pro/contracts/market-data.ts";
import { QUICK_TOOLBAR, TOP_MENUS, LAYOUT_PRESETS, quickStatus } from "../lib/xchart-pro/workspace.ts";

const OPEN = Date.UTC(2026, 11, 9, 3, 45) / 1000; // Wed 09:15 IST
const P = (t: number, over: Partial<Provenance> = {}): Provenance => ({ provider: "Test", instrument: "NSE_FNO:1", exchange: "NSE_FNO", exchangeTime: t, receiptTime: t, quality: "provider", freshness: "historical", entitlement: "licensed", nature: "observed", missing: [], ...over });
let n = 0;
const T = (dt: number, price: number, qty: number, side: TradeSide, over: Partial<TradeEvent> = {}): TradeEvent => ({ p: P(OPEN + dt), price, qty, tradeId: `t${++n}`, side, sideMethod: side === "unknown" ? "none" : "exchange-flag", ...over });

test("options, row grid and session-anchored bars", () => {
  assert.throws(() => resolveOptions({ timeframeS: 0, tick: 0.05 }), /timeframeS/);
  assert.throws(() => resolveOptions({ timeframeS: 60, tick: 0.05, rowTicks: 1.5 }), /rowTicks/);
  assert.throws(() => resolveOptions({ timeframeS: 60, tick: 0.05, imbalanceRatio: 0.5 }), /imbalanceRatio/);
  assert.equal(rowOf(100.1, 0.05, 4), 100.1, "binary-float price stays on its own row");
  assert.equal(rowOf(100.07, 0.05, 4), 100.05);
  assert.equal(rowOf(100.07, 0.25, 4), 100);
  const o = { timeframeS: 300, sessionOpenS: 9 * 3600 + 15 * 60, utcOffsetS: 19_800 };
  assert.equal(barStart(OPEN, o), OPEN);
  assert.equal(barStart(OPEN + 299, o), OPEN);
  assert.equal(barStart(OPEN + 300, o), OPEN + 300);
  const o75 = { ...o, timeframeS: 75 * 60 };
  assert.equal(barStart(OPEN + 80 * 60, o75), OPEN + 75 * 60, "75-minute bars start at 09:15, 10:30, …");
  assert.equal(barStart(OPEN - 60, o), OPEN - 300, "pre-open prints fall in a bar before the open");
});

test("true footprint: bid/ask split, delta, POC, OHLC and running delta (hand-computed)", () => {
  const trades = [
    T(1, 100, 10, "buy-aggressor"), T(2, 100.05, 30, "buy-aggressor"), T(3, 100.05, 5, "sell-aggressor"),
    T(4, 100, 20, "sell-aggressor"), T(5, 99.95, 8, "unknown", { sideMethod: "none" }), T(6, 100.05, 12, "buy-aggressor"),
    T(61, 100.1, 7, "buy-aggressor"),
  ];
  const fp = footprintFromTrades(trades, { timeframeS: 60, tick: 0.05 }, OPEN + 120);
  assert.equal(fp.basis, "classified-trades");
  assert.deepEqual(validateProvenance(fp.provenance), []);
  assert.equal(fp.bars.length, 2);
  const b = fp.bars[0];
  assert.deepEqual([b.open, b.high, b.low, b.close, b.events, b.final], [100, 100.05, 99.95, 100.05, 6, true]);
  assert.deepEqual(b.cells.map((c) => [c.price, c.bid, c.ask, c.unknown, c.delta]), [[100.05, 5, 42, 0, 37], [100, 20, 10, 0, -10], [99.95, 0, 0, 8, 0]]);
  assert.deepEqual([b.bid, b.ask, b.unknown, b.volume, b.delta], [25, 52, 8, 85, 27]);
  assert.ok(Math.abs(b.deltaPct! - 27 / 77) < 1e-12, "unknown volume is not in the delta % denominator");
  assert.equal(b.poc, 100.05);
  // Running delta: +10, +40, +35, +15, (unknown) +15, +27.
  assert.deepEqual([b.minDelta, b.maxDelta], [0, 40]);
  assert.deepEqual(fp.sideMethods, { "exchange-flag": 84, none: 8 });
});

test("diagonal imbalances and stacked runs on a textbook ladder", () => {
  // ask(p) vs bid(p − 0.05); bid(p) vs ask(p + 0.05). Ratio 3.
  const ladder: [number, number, number][] = [ // price, bid, ask
    [100.25, 2, 40], [100.2, 10, 35], [100.15, 10, 31], [100.1, 10, 12], [100.05, 40, 3], [100, 45, 1], [99.95, 50, 0],
  ];
  const trades: TradeEvent[] = [];
  let dt = 1;
  for (const [p, bid, ask] of ladder) {
    if (bid) trades.push(T(dt++, p, bid, "sell-aggressor"));
    if (ask) trades.push(T(dt++, p, ask, "buy-aggressor"));
  }
  const b = footprintFromTrades(trades, { timeframeS: 60, tick: 0.05, imbalanceRatio: 3, stackedRows: 3 }).bars[0];
  const by = Object.fromEntries(b.cells.map((c) => [c.price.toFixed(2), c]));
  // Buy: 100.25 (40 ≥ 3×10), 100.20 (35 ≥ 30), 100.15 (31 ≥ 30); 100.10: 12 < 3×40 → no.
  assert.deepEqual(["100.25", "100.20", "100.15", "100.10"].map((k) => by[k].buyImbalance), [true, true, true, false]);
  // Sell: 99.95 (50 vs ask at 100 = 1), 100.00 (45 vs 3), 100.05 (40 vs 12 → 40 ≥ 36). 100.10: 10 vs 31 → no.
  assert.deepEqual(["99.95", "100.00", "100.05", "100.10"].map((k) => by[k].sellImbalance), [true, true, true, false]);
  assert.equal(by["100.25"].sellImbalance, true, "nothing traded on the row above: zero opposite volume counts as dominant (gated by imbalanceMinVolume)");
  assert.equal(footprintFromTrades(trades, { timeframeS: 60, tick: 0.05, imbalanceMinVolume: 5 }).bars[0].cells[0].sellImbalance, false);
  assert.deepEqual(b.stacked.map((s) => [s.side, s.from, s.to, s.rows]), [["buy", 100.15, 100.25, 3], ["sell", 99.95, 100.05, 3]]);
  // A gap in the row grid breaks a stack.
  const gap = footprintFromTrades([T(1, 100, 10, "buy-aggressor"), T(2, 100.05, 10, "buy-aggressor"), T(3, 100.15, 10, "buy-aggressor")], { timeframeS: 60, tick: 0.05, stackedRows: 3 }).bars[0];
  assert.equal(gap.stacked.length, 0);
  // Minimum volume gate.
  const small = footprintFromTrades([T(1, 100, 2, "buy-aggressor")], { timeframeS: 60, tick: 0.05, imbalanceMinVolume: 5 }).bars[0];
  assert.equal(small.cells[0].buyImbalance, false);
});

test("causal: completed bars never change when later trades arrive; out-of-order prints are rejected", () => {
  const all = Array.from({ length: 400 }, (_, i) => T(i * 3, Math.round((100 + Math.sin(i / 7)) * 20) / 20, 1 + (i % 5), i % 3 === 0 ? "sell-aggressor" : "buy-aggressor"));
  const full = footprintFromTrades(all, { timeframeS: 60, tick: 0.05 });
  for (const k of [37, 150, 399]) {
    const part = footprintFromTrades(all.slice(0, k), { timeframeS: 60, tick: 0.05 });
    const done = part.bars.filter((b) => b.final);
    assert.deepEqual(done, full.bars.slice(0, done.length), `prefix ${k}`);
    assert.equal(part.bars.at(-1)!.final, false, "the forming bar is marked");
  }
  const b = new FootprintBuilder({ timeframeS: 60, tick: 0.05 });
  assert.equal(b.push(OPEN + 10, 100, 1, "buy-aggressor"), true);
  assert.equal(b.push(OPEN + 5, 100, 1, "buy-aggressor"), false);
  assert.equal(b.push(OPEN + 11, -1, 1, "buy-aggressor"), false);
  assert.equal(b.bars()[0].volume, 1);
  assert.equal(b.finish(OPEN + 30)[0].final, false, "not final before its end");
  assert.equal(b.finish(OPEN + 60)[0].final, true);
});

test("true path rejects approximations, missing ids and mixed instruments", () => {
  const fp = footprintFromTrades([T(1, 100, 1, "buy-aggressor", { tradeId: "" }), T(2, 100, 1, "buy-aggressor", { p: P(OPEN + 2, { nature: "approximated", quality: "approximation" }) }), T(3, 100, 1, "buy-aggressor")], { timeframeS: 60, tick: 0.05 });
  assert.deepEqual(fp.rejected.map((r) => r.reason), ["no trade id", "not observed data"]);
  assert.equal(fp.bars[0].volume, 1);
  assert.throws(() => footprintFromTrades([T(1, 100, 1, "buy-aggressor"), T(2, 100, 1, "buy-aggressor", { p: P(OPEN + 2, { instrument: "X" }) })], { timeframeS: 60, tick: 0.05 }), /one instrument/);
  const empty = footprintFromTrades([], { timeframeS: 60, tick: 0.05 });
  assert.deepEqual([empty.bars.length, empty.provenance.missing], [0, ["trades"]]);
});

test("approximate path: snapshot intervals give a labelled approximation, one side per interval", () => {
  const q = (dt: number, ltp: number, v: number, bid?: number, ask?: number): QuoteEvent => ({ p: P(OPEN + dt), ltp, cumVolume: v, bid, ask });
  const { intervals } = inferFlowFromSnapshots([q(0, 100, 1000), q(10, 100.05, 1300), q(20, 100, 1350), q(30, 100, 1400), q(70, 100.1, 1450)]);
  const fp = footprintFromIntervals(intervals, { timeframeS: 60, tick: 0.05 }, OPEN + 120);
  assert.equal(fp.basis, "snapshot-approximation");
  assert.equal(fp.provenance.nature, "approximated");
  assert.deepEqual(validateProvenance(fp.provenance), []);
  assert.ok(fp.provenance.missing.includes("prices inside each interval"));
  assert.match(fp.label, /Approximate/);
  assert.deepEqual(fp.bars[0].cells.map((c) => [c.price, c.bid, c.ask, c.unknown]), [[100.05, 0, 300, 0], [100, 50, 0, 50]]);
  assert.deepEqual(fp.bars[1].cells.map((c) => [c.price, c.ask]), [[100.1, 50]]);
  assert.deepEqual(fp.sideMethods, { "snapshot-price-move": 400, "snapshot-none": 50 });
  // A true trade can never enter the approximate path, nor an interval the true path.
  const bad = footprintFromIntervals([T(1, 100, 1, "buy-aggressor") as never], { timeframeS: 60, tick: 0.05 });
  assert.equal(bad.rejected[0].reason, "not a snapshot interval");
  const bad2 = footprintFromTrades([{ ...intervals[0], tradeId: "x" } as never], { timeframeS: 60, tick: 0.05 });
  assert.equal(bad2.rejected[0].reason, "not observed data");
});

test("primitives: footprint cells are valid histogram cells carrying provenance", () => {
  const fp = footprintFromTrades([T(1, 100, 10, "buy-aggressor"), T(2, 100.05, 4, "sell-aggressor")], { timeframeS: 60, tick: 0.05 });
  const prims = footprintPrimitives(fp);
  assert.equal(prims.length, 2);
  for (const p of prims) assert.deepEqual(validatePrimitive(p), [], JSON.stringify(p));
  assert.ok(prims.every((p) => p.kind === "histogram-cell" && p.max === 10));
});

test("import: B.33 recording → snapshots (approximate only); strict header", () => {
  const rec = new SnapshotRecorder({ format: RECORD_FORMAT, owner: 1, provider: "Dhan", entitlement: "user-broker-session", redistribution: "not-permitted", lttOffsetS: 0, startedAt: 0 });
  for (const [dt, ltp, v] of [[0, 100, 1000], [10, 100.05, 1300], [20, 100, 1350]]) rec.add(toLine({ type: "quote", quote: { p: P(OPEN + dt, { instrument: "NSE_FNO:1", receiptTime: OPEN + dt }), ltp, cumVolume: v } }));
  rec.add(toLine({ type: "oi", oi: { p: P(OPEN, { instrument: "NSE_FNO:1" }), oi: 5 } }));
  const r = parseRecording(rec.export() + "garbage\n");
  assert.ok(!("error" in r));
  if ("error" in r) return;
  assert.equal(r.quotes.get("NSE_FNO:1")!.length, 3);
  assert.equal(r.errors.length, 1);
  assert.equal(r.quotes.get("NSE_FNO:1")![1].p.exchangeTime, OPEN + 10);
  assert.ok("error" in parseRecording('{"format":"other"}\n'));
  assert.ok("error" in parseRecording(JSON.stringify({ format: RECORD_FORMAT, redistribution: "allowed" }) + "\n"), "header without the restriction is refused");
  assert.ok("error" in parseRecording("not json"));
});

test("import: trades CSV — required trade ids, side column as file-supplied, tick rule otherwise", () => {
  assert.deepEqual(splitCsv('a,"b,c","d ""q"""'), ["a", "b,c", 'd "q"']);
  assert.equal(parseTime("2026-12-09 09:15:00"), OPEN, "no zone → IST");
  assert.equal(parseTime("2026-12-09T03:45:00Z"), OPEN);
  assert.equal(parseTime(String(OPEN)), OPEN);
  assert.equal(parseTime(String(OPEN * 1000)), OPEN);
  assert.equal(parseTime("yesterday"), null);
  const noId = parseTradesCsv("time,price,qty\n2026-12-09 09:15:01,100,5\n", "NSE_FNO:1");
  assert.ok("error" in noId && /trade_id/.test(noId.error));
  const csv = ["Timestamp,Price,Quantity,Side,Trade ID", "2026-12-09 09:15:01,100,5,B,1", "2026-12-09 09:15:02,100.05,3,S,2", "2026-12-09 09:15:03,100.05,2,,3", "2026-12-09 09:15:02,100,1,B,4", "2026-12-09 09:15:04,100,1,B,2", "2026-12-09 09:15:05,abc,1,B,5", "2026-12-09 09:15:06,100,1,X,6"].join("\n");
  const r = parseTradesCsv(csv, "NSE_FNO:1", "my-ticks.csv");
  assert.ok(!("error" in r));
  if ("error" in r) return;
  assert.equal(r.sideColumn, true);
  assert.deepEqual(r.trades.map((t) => [t.side, t.sideMethod]), [["buy-aggressor", "file-supplied"], ["sell-aggressor", "file-supplied"], ["unknown", "none"]]);
  assert.deepEqual(r.rejected.map((x) => x.reason), ["out of time order", "duplicate trade id", "invalid price", "unrecognised side"]);
  for (const t of r.trades) { assert.equal(t.p.entitlement, "user-file"); assert.equal(t.p.nature, "observed"); assert.deepEqual(validateProvenance(t.p), []); }
  const fp = footprintFromTrades(r.trades, { timeframeS: 60, tick: 0.05 });
  assert.match(fp.label, /file you supplied/);
  const noSide = parseTradesCsv("time,price,qty,trade_id\n2026-12-09 09:15:01,100,5,a\n2026-12-09 09:15:02,100.05,3,b\n2026-12-09 09:15:03,100,2,c\n", "NSE_FNO:1");
  assert.ok(!("error" in noSide) && noSide.trades.map((t) => t.sideMethod).join() === "none,tick-rule,tick-rule");
});

test("workspace: the file-fed footprint is reachable from the quick toolbar and preset; the order-flow menu stays planned", () => {
  const menu = TOP_MENUS.find((m) => m.id === "order-flow")!;
  assert.equal(menu.status, "planned");
  const item = menu.items.find((i) => i.id === "footprint")!;
  assert.ok(item.status === "planned" && /quick toolbar/.test(item.reason), "live footprint stays planned and points to the file-fed panel");
  const fpq = QUICK_TOOLBAR.find((i) => i.id === "footprint")!, ba = QUICK_TOOLBAR.find((i) => i.id === "bid-ask")!;
  assert.equal(quickStatus(fpq, new Set(), new Set(["footprint", "bid-ask"])).status, "active");
  assert.equal(quickStatus(ba, new Set(), new Set()).status, "planned");
  const preset = LAYOUT_PRESETS.find((p) => p.id === "footprint")!;
  assert.ok(preset.status === "active" && preset.action === "footprint");
  assert.equal(LAYOUT_PRESETS.find((p) => p.id === "order-flow")!.status, "planned");
  const src = readFileSync("lib/xchart-pro/rail-tools.ts", "utf8"); // the overlay list the terminal imports
  assert.match(src, /new Set\(\[[^\]]*"footprint"[^\]]*"bid-ask"/, "both quick items are registered overlays in the terminal");
});

test("static: footprint code has no network, storage or eval; files never leave the browser", () => {
  for (const f of ["lib/xchart-pro/flow/footprint.ts", "lib/xchart-pro/flow/import.ts", "components/chart/pro/footprint-panel.tsx"]) {
    const s = readFileSync(f, "utf8");
    assert.ok(!/\bfetch\(|XMLHttpRequest|eval\(|new Function\(|localStorage|indexedDB/.test(s), f);
  }
  const routes = execSync("grep -rl 'flow/footprint\\|flow/import' app || true", { encoding: "utf8" }).trim();
  assert.equal(routes, "", "no API route receives footprint files");
});
