/**
 * XFlow absorption, exhaustion and imbalance zones (B.36). SYNTHETIC trades with hand-computed expectations.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { flowEvents, type FlowEvent } from "../lib/xchart-pro/flow/absorption.ts";
import { footprintFromIntervals, footprintFromTrades } from "../lib/xchart-pro/flow/footprint.ts";
import { inferFlowFromSnapshots } from "../lib/xchart-pro/microstructure/trades.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import type { QuoteEvent, TradeEvent, TradeSide } from "../lib/xchart-pro/contracts/market-data.ts";
import { LAYOUT_PRESETS, QUICK_TOOLBAR, TOP_MENUS, quickStatus } from "../lib/xchart-pro/workspace.ts";

const OPEN = Date.UTC(2026, 11, 9, 3, 45) / 1000; // Wed 09:15 IST
const P = (t: number): Provenance => ({ provider: "Test", instrument: "NSE_FNO:1", exchange: "NSE_FNO", exchangeTime: t, receiptTime: t, quality: "provider", freshness: "historical", entitlement: "licensed", nature: "observed", missing: [] });
let n = 0;
const T = (t: number, price: number, qty: number, side: TradeSide): TradeEvent => ({ p: P(t), price, qty, tradeId: `a${++n}`, side, sideMethod: "exchange-flag" });
const B = "buy-aggressor", S = "sell-aggressor";
const fp = (trades: TradeEvent[]) => footprintFromTrades(trades, { timeframeS: 60, tick: 0.05 }, Infinity);
const pick = (es: FlowEvent[], kind: string) => es.filter((e) => e.kind === kind).map((e) => [e.bar, e.rule, e.side, e.context, e.price, e.volume]);

test("absorption at an extreme: heavy selling at the low, bar closes 3 rows above (hand-computed)", () => {
  // Rows: 100.05 ask 20 · 100.00 ask 10 · 99.95 ask 10 · 99.90 bid 100 → 4 rows, volume 140, mean 35.
  // Bottom two rows: max bid 100 ≥ 2.5 × 35 = 87.5; close 100.05 is 3 rows above the low 99.90.
  const e = flowEvents(fp([T(OPEN + 1, 100, 10, B), T(OPEN + 2, 99.9, 100, S), T(OPEN + 3, 99.95, 10, B), T(OPEN + 4, 100.05, 10, B), T(OPEN + 5, 100.05, 10, B)]));
  assert.deepEqual(e.events.map((x) => [x.kind, x.rule, x.side, x.context, x.price, x.volume]), [["absorption", "extreme", "sell", "bullish", 99.9, 100]]);
  assert.ok(Math.abs(e.events[0].measure - 100 / 35) < 1e-12);
  assert.equal(e.events[0].provisional, false);
  // Raising the multiple above 100/35 ≈ 2.86 removes it; closing nearer the low removes it too.
  assert.equal(flowEvents(fp([T(OPEN + 1, 100, 10, B), T(OPEN + 2, 99.9, 100, S), T(OPEN + 3, 99.95, 10, B), T(OPEN + 4, 100.05, 10, B), T(OPEN + 5, 100.05, 10, B)]), { absorbMult: 2.9 }).events.length, 0);
  assert.equal(flowEvents(fp([T(OPEN + 1, 100, 10, B), T(OPEN + 2, 99.9, 100, S), T(OPEN + 3, 100.05, 10, B), T(OPEN + 4, 99.95, 20, B)]), { closeAwayRows: 2 }).events.filter((x) => x.kind === "absorption").length, 0);
});

test("exhaustion, unfinished auction and its revisit", () => {
  // Bar 0 rows: 100.15 vol 1 · 100.10 ask 20 · 100.05 ask 20 bid 20 · 100.00 ask 20 → 4 rows, volume 81, mean 20.25.
  // The high row trades 1 ≤ 0.1 × 20.25 → exhaustion at the high. Low row 100.00 trades 20 → no exhaustion at the low.
  // The high row is one-sided (ask only) and the low row one-sided → no unfinished auction in bar 0.
  // Bar 1: high 100.20 traded both ways (5 × 5) → unfinished auction at the high; bar 2 trades 100.25 → revisited at 2.
  const trades = [
    T(OPEN + 1, 100, 20, B), T(OPEN + 2, 100.05, 20, B), T(OPEN + 3, 100.1, 20, B), T(OPEN + 4, 100.15, 1, B), T(OPEN + 5, 100.05, 20, S),
    T(OPEN + 61, 100.1, 5, B), T(OPEN + 62, 100.2, 5, B), T(OPEN + 63, 100.2, 5, S),
    T(OPEN + 121, 100.25, 5, B),
  ];
  const e = flowEvents(fp(trades));
  assert.deepEqual(pick(e.events, "exhaustion"), [[0, "high", "buy", "bearish", 100.15, 1]]);
  const ua = e.events.filter((x) => x.kind === "unfinished-auction");
  assert.deepEqual(ua.map((x) => [x.bar, x.rule, x.price, x.volume, x.revisitedAt]), [[1, "high", 100.2, 10, 2]]);
  // Before bar 2 exists the same auction is not yet revisited.
  assert.equal(flowEvents(fp(trades.slice(0, 8))).events.find((x) => x.kind === "unfinished-auction")!.revisitedAt, null);
});

test("effort without result: delta 5× the prior median with no body move", () => {
  const trades: TradeEvent[] = [];
  for (let k = 0; k < 6; k++) trades.push(T(OPEN + 60 * k + 1, 100 + 0.05 * k, 10, k % 2 ? S : B)); // |delta| 10 each, one row
  trades.push(T(OPEN + 361, 100.3, 30, B), T(OPEN + 362, 100.3, 20, B)); // delta +50, body 0 rows
  const e = flowEvents(fp(trades));
  assert.deepEqual(pick(e.events, "absorption"), [[6, "effort", "buy", "bearish", 100.3, 50]]);
  assert.equal(e.events.find((x) => x.rule === "effort")!.measure, 5);
  // Fewer than five prior bars: no effort test.
  assert.equal(flowEvents(fp([...trades.slice(0, 3), T(OPEN + 181, 100.3, 50, B)])).events.filter((x) => x.rule === "effort").length, 0);
});

test("imbalance zones come from stacked imbalances and are marked when a later bar trades into them", () => {
  const trades = [
    T(OPEN + 1, 100, 30, B), T(OPEN + 2, 100.05, 30, B), T(OPEN + 3, 100.1, 30, B), T(OPEN + 4, 100.15, 30, B),
    T(OPEN + 61, 101, 5, B), // away from the zone
    T(OPEN + 121, 100.1, 5, S), // back into it
  ];
  const e = flowEvents(fp(trades));
  assert.ok(e.zones.length >= 1);
  const z = e.zones[0];
  assert.equal(z.side, "buy");
  assert.equal(z.bar, 0);
  assert.ok(z.from >= 100 && z.to <= 100.15 && z.rows >= 3);
  assert.equal(z.testedAt, 2);
  assert.equal(flowEvents(fp(trades.slice(0, 5))).zones[0].testedAt, null, "untested while price stays away");
});

test("prefix causality: events for bars < k never change when later bars arrive", () => {
  let seed = 7, p = 100;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const trades: TradeEvent[] = [];
  for (let i = 0; i < 3000; i++) {
    p = Math.max(1, Math.round((p + (rnd() - 0.5) * 0.2) * 20) / 20);
    trades.push(T(OPEN + i * 0.8, p, 1 + Math.floor(rnd() * 60), rnd() < 0.5 ? B : S));
  }
  const full = flowEvents(fp(trades));
  assert.ok(full.events.length > 10 && full.zones.length > 0, "the synthetic series produces events");
  const strip = (e: FlowEvent) => ({ ...e, revisitedAt: undefined });
  for (const bars of [5, 12, 25, 40]) {
    const cut = OPEN + bars * 60;
    const pre = flowEvents(fp(trades.filter((t) => (t.p.exchangeTime ?? 0) < cut)));
    assert.deepEqual(pre.events.map(strip), full.events.filter((e) => e.bar < bars).map(strip));
    assert.deepEqual(pre.zones.map((z) => ({ ...z, testedAt: null })), full.zones.filter((z) => z.bar < bars).map((z) => ({ ...z, testedAt: null })));
    for (const z of pre.zones) assert.ok(z.testedAt === null || z.testedAt < bars);
    for (const e of pre.events) assert.ok(e.revisitedAt == null || e.revisitedAt < bars);
  }
});

test("approximate input stays labelled; options are validated; empty input is empty", () => {
  const q = (dt: number, ltp: number, v: number): QuoteEvent => ({ p: P(OPEN + dt), ltp, cumVolume: v });
  const f = footprintFromIntervals(inferFlowFromSnapshots([q(0, 100, 10), q(5, 100.05, 40), q(9, 100, 45), q(12, 99.95, 200), q(20, 100.1, 210)]).intervals, { timeframeS: 60, tick: 0.05 });
  const e = flowEvents(f);
  assert.equal(e.basis, "snapshot-approximation");
  assert.match(e.label, /^Approximate order-flow events/);
  for (const x of e.events) assert.match(x.note, /^Approximate: /);
  assert.throws(() => flowEvents(f, { exhaustPct: 1 }), /exhaustPct/);
  assert.throws(() => flowEvents(f, { lookback: 0 }), /lookback/);
  assert.throws(() => flowEvents(f, { absorbMult: -1 }), /absorbMult/);
  const z = flowEvents(footprintFromTrades([], { timeframeS: 60, tick: 0.05 }));
  assert.deepEqual([z.events.length, z.zones.length], [0, 0]);
});

test("workspace: Absorption and Imbalance quick items open the file-fed panel; menu items stay planned", () => {
  for (const id of ["absorption", "imbalance"]) {
    const it = QUICK_TOOLBAR.find((i) => i.id === id)!;
    assert.equal(quickStatus(it, new Set(), new Set([id])).status, "active");
  }
  const src = readFileSync("lib/xchart-pro/rail-tools.ts", "utf8"); // the overlay list the terminal imports
  assert.match(src, /new Set\(\[[^\]]*"absorption"[^\]]*"imbalance"/, "absorption and imbalance are registered overlays in the terminal");
  const item = TOP_MENUS.find((m) => m.id === "order-flow")!.items.find((i) => i.id === "absorption")!;
  assert.ok(item.status === "planned" && /quick toolbar/.test(item.reason));
  assert.equal(LAYOUT_PRESETS.find((p) => p.id === "order-flow")!.status, "planned");
  const panel = readFileSync("components/chart/pro/footprint-panel.tsx", "utf8");
  assert.ok(!/\bfetch\(|localStorage|eval\(/.test(panel));
  assert.match(panel, /flowEvents\(/);
});
