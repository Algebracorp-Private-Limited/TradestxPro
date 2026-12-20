/**
 * Big Trades and aggregated transactions (B.38). SYNTHETIC trades with hand-computed expectations.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aggregateTrades, bigTrades } from "../lib/xchart-pro/flow/big-trades.ts";
import { tapeFromIntervals, tapeFromTrades } from "../lib/xchart-pro/flow/tape.ts";
import { inferFlowFromSnapshots } from "../lib/xchart-pro/microstructure/trades.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import type { QuoteEvent, TradeEvent, TradeSide } from "../lib/xchart-pro/contracts/market-data.ts";
import { COMPETITIVE_AUDIT } from "../lib/xchart-pro/competitive-audit.ts";
import { QUICK_TOOLBAR, TOP_MENUS, quickStatus } from "../lib/xchart-pro/workspace.ts";

const OPEN = Date.UTC(2026, 11, 9, 3, 45) / 1000; // Wed 09:15 IST
const P = (t: number): Provenance => ({ provider: "Test", instrument: "NSE_FNO:1", exchange: "NSE_FNO", exchangeTime: t, receiptTime: t, quality: "provider", freshness: "historical", entitlement: "user-file", nature: "observed", missing: [] });
let n = 0;
const T = (t: number, price: number, qty: number, side: TradeSide): TradeEvent => ({ p: P(t), price, qty, tradeId: `b${++n}`, side, sideMethod: "file-supplied" });
const B = "buy-aggressor", S = "sell-aggressor";
const rows = (ts: TradeEvent[]) => tapeFromTrades(ts).rows;

test("aggregation: same side, same price, within the window; sides and prices never merge", () => {
  const tape = rows([
    T(OPEN + 1, 100, 10, B), T(OPEN + 1, 100, 15, B), T(OPEN + 1.05, 100, 5, B), // same price, 0 and 50 ms apart
    T(OPEN + 1.05, 100, 7, S), // other side → new print
    T(OPEN + 2, 100.05, 3, B), T(OPEN + 2, 100.1, 4, B), // same moment, two prices
  ]);
  // Same timestamp only: [10+15], [5], [7], [3], [4].
  assert.deepEqual(aggregateTrades(tape).map((p) => [p.qty, p.fills, p.side]), [[25, 2, B], [5, 1, B], [7, 1, S], [3, 1, B], [4, 1, B]]);
  // 100 ms window: [10+15+5], [7], [3], [4].
  assert.deepEqual(aggregateTrades(tape, { windowMs: 100 }).map((p) => [p.qty, p.fills]), [[30, 3], [7, 1], [3, 1], [4, 1]]);
  // Across prices: 3 @ 100.05 + 4 @ 100.10 → 7 @ VWAP (3×100.05 + 4×100.10)/7, range 100.05–100.10.
  const x = aggregateTrades(tape, { samePrice: false }).at(-1)!;
  assert.deepEqual([x.qty, x.fills, x.low, x.high], [7, 2, 100.05, 100.1]);
  assert.ok(Math.abs(x.price - (3 * 100.05 + 4 * 100.1) / 7) < 1e-9);
  assert.deepEqual(x.ids.length, 2);
  // Snapshot intervals are not trades.
  const q = (dt: number, ltp: number, v: number): QuoteEvent => ({ p: P(OPEN + dt), ltp, cumVolume: v });
  assert.throws(() => aggregateTrades(tapeFromIntervals(inferFlowFromSnapshots([q(0, 100, 1), q(1, 100.05, 9)]).intervals).rows), /not trades/);
});

test("fixed threshold: min and optional max, with totals", () => {
  const prints = aggregateTrades(rows([T(OPEN + 1, 100, 10, B), T(OPEN + 2, 100, 50, S), T(OPEN + 3, 100, 120, B), T(OPEN + 4, 100, 60, B)]));
  const r = bigTrades(prints, { mode: "fixed", min: 50 });
  assert.deepEqual(r.trades.map((t) => [t.index, t.qty, t.threshold]), [[1, 50, 50], [2, 120, 50], [3, 60, 50]]);
  assert.deepEqual(r.totals, { prints: 4, volume: 240, bigVolume: 230, bigBuy: 180, bigSell: 50, bigUnknown: 0 });
  assert.deepEqual(bigTrades(prints, { mode: "fixed", min: 50, max: 100 }).trades.map((t) => t.qty), [50, 60]);
  assert.match(r.method, /Fixed size: 50 or more/);
  assert.throws(() => bigTrades(prints, { mode: "fixed", min: 50, max: 10 }), /min ≤ max/);
});

test("percentile threshold: uses earlier prints only (hand-computed) and warms up", () => {
  // Sizes 1..10, then 10, then 3. minHistory 10, p = 0.9.
  const sizes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 3];
  const prints = aggregateTrades(rows(sizes.map((q, i) => T(OPEN + i, 100, q, B))));
  const r = bigTrades(prints, { mode: "percentile", p: 0.9, lookback: 10, minHistory: 10 });
  assert.equal(r.warmup, 10);
  // Print 10: history 1..10 → nearest-rank 0.9 → 9 → 10 ≥ 9 is big. Print 11: history 2..10,10 → rank 9 of 10 → 10 → 3 not big.
  assert.deepEqual(r.trades.map((t) => [t.index, t.qty, t.threshold]), [[10, 10, 9]]);
  assert.throws(() => bigTrades(prints, { mode: "percentile", p: 1 }), /p must/);
  assert.throws(() => bigTrades(prints, { mode: "percentile", p: 0.9, lookback: 5 }), /lookback/);
});

test("prefix causality: big trades among the first k prints do not change when later prints arrive", () => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const ts: TradeEvent[] = [];
  for (let i = 0; i < 4000; i++) ts.push(T(OPEN + i * 0.5, 100 + Math.round(rnd() * 20) / 20, Math.ceil(-Math.log(rnd()) * 20), rnd() < 0.5 ? B : S));
  const prints = aggregateTrades(rows(ts), { windowMs: 0 });
  const rule = { mode: "percentile", p: 0.99, lookback: 500, minHistory: 100 } as const;
  const full = bigTrades(prints, rule).trades;
  assert.ok(full.length > 10);
  for (const k of [150, 700, 2000]) assert.deepEqual(bigTrades(prints.slice(0, k), rule).trades, full.filter((t) => t.index < k));
});

test("workspace and audit: Big Trades quick item opens the file-fed panel; menu item planned; audit stays blocked-data", () => {
  const it = QUICK_TOOLBAR.find((i) => i.id === "big-trades")!;
  assert.equal(quickStatus(it, new Set(), new Set(["big-trades"])).status, "active");
  const src = readFileSync("lib/xchart-pro/rail-tools.ts", "utf8"); // the overlay list the terminal imports
  assert.match(src, /new Set\(\[[^\]]*"big-trades"/);
  const item = TOP_MENUS.find((m) => m.id === "order-flow")!.items.find((i) => i.id === "big-trades")!;
  assert.ok(item.status === "planned" && /quick toolbar/.test(item.reason));
  const a = COMPETITIVE_AUDIT.find((e) => e.name === "Big Trades")!;
  assert.equal(a.status, "blocked-data");
  assert.deepEqual(a.equivalent.uses, []);
  const panel = readFileSync("components/chart/pro/tape-panel.tsx", "utf8");
  assert.ok(!/\bfetch\(|localStorage|eval\(/.test(panel));
  assert.match(panel, /bigTrades\(/);
  assert.match(panel, /aggregateTrades\(/);
});
