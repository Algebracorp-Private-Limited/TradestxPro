/**
 * XTape Time and Sales (B.37). SYNTHETIC trades and snapshots with hand-computed expectations.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { filterTape, qtyQuantiles, tapeFromIntervals, tapeFromTrades, tapeWindow } from "../lib/xchart-pro/flow/tape.ts";
import { inferFlowFromSnapshots } from "../lib/xchart-pro/microstructure/trades.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import type { QuoteEvent, TradeEvent, TradeSide } from "../lib/xchart-pro/contracts/market-data.ts";
import { BOTTOM_PANEL, RIGHT_PANEL, TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

const OPEN = Date.UTC(2026, 11, 9, 3, 45) / 1000; // Wed 09:15 IST
const P = (t: number | null): Provenance => ({ provider: "Test", instrument: "NSE_FNO:1", exchange: "NSE_FNO", exchangeTime: t, receiptTime: t ?? 0, quality: "provider", freshness: "historical", entitlement: "user-file", nature: "observed", missing: [] });
let n = 0;
const T = (t: number | null, price: number, qty: number, side: TradeSide): TradeEvent => ({ p: P(t), price, qty, tradeId: `t${++n}`, side, sideMethod: side === "unknown" ? "none" : "file-supplied" });
const B = "buy-aggressor", S = "sell-aggressor", U = "unknown";

test("tape from trades: order, tick direction and rejections", () => {
  const tape = tapeFromTrades([T(OPEN + 1, 100, 10, B), T(OPEN + 2, 100.05, 5, S), T(OPEN + 2, 100.05, 7, U), T(OPEN + 1.5, 100, 1, B), T(null, 100, 1, B), T(OPEN + 3, 99.95, 0, S), T(OPEN + 4, 99.9, 20, S)]);
  assert.equal(tape.kind, "trade");
  assert.deepEqual(tape.rows.map((r) => [r.price, r.qty, r.side, r.tick]), [[100, 10, B, null], [100.05, 5, S, "up"], [100.05, 7, U, "same"], [99.9, 20, S, "down"]]);
  assert.deepEqual(tape.rejected.map((r) => [r.index, r.reason]), [[3, "out of time order"], [4, "no exchange time"], [5, "price and quantity must be positive"]]);
  assert.equal(tape.rows[1].method, "file-supplied");
  assert.match(tape.label, /not verified/);
});

test("window statistics are hand-computed and use no row after the window end", () => {
  const tape = tapeFromTrades([T(OPEN + 1, 100, 10, B), T(OPEN + 30, 101, 30, S), T(OPEN + 61, 102, 20, B), T(OPEN + 90, 103, 5, U), T(OPEN + 200, 200, 1000, B)]);
  // Window (OPEN+30, OPEN+90]: rows at 61 and 90 (30 is excluded: the window is open at the start).
  const w = tapeWindow(tape.rows, OPEN + 90, 60);
  assert.deepEqual([w.rows, w.volume, w.buy, w.sell, w.unknown, w.delta, w.high, w.low], [2, 25, 20, 0, 5, 20, 103, 102]);
  assert.ok(Math.abs(w.vwap! - (102 * 20 + 103 * 5) / 25) < 1e-12);
  assert.equal(w.ratePerMin, 2);
  assert.equal(w.largest!.qty, 20);
  // The large trade at OPEN+200 never enters an earlier window.
  const w2 = tapeWindow(tape.rows, OPEN + 199, 300);
  assert.deepEqual([w2.rows, w2.volume, w2.largest!.qty], [4, 65, 30]);
  const e = tapeWindow(tape.rows, OPEN - 10, 60);
  assert.deepEqual([e.rows, e.vwap, e.largest, e.high], [0, null, null, null]);
  assert.throws(() => tapeWindow(tape.rows, OPEN, 0), /windowS/);
});

test("filters and size quantiles", () => {
  const tape = tapeFromTrades([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((q, i) => T(OPEN + i, 100, q, i % 3 === 0 ? B : i % 3 === 1 ? S : U)));
  assert.deepEqual(filterTape(tape.rows, { minQty: 8 }).map((r) => r.qty), [8, 9, 10]);
  assert.deepEqual(filterTape(tape.rows, { side: "buy" }).map((r) => r.qty), [1, 4, 7, 10]);
  assert.deepEqual(filterTape(tape.rows, { side: "unknown", minQty: 4 }).map((r) => r.qty), [6, 9]);
  assert.deepEqual(qtyQuantiles(tape.rows, [0.5, 0.9, 1]), [5, 9, 10]);
  assert.deepEqual(qtyQuantiles([], [0.9]), [0]);
  assert.throws(() => qtyQuantiles(tape.rows, [2]), /0…1/);
});

test("snapshot intervals become an approximate tape, never trades", () => {
  const q = (dt: number, ltp: number, v: number): QuoteEvent => ({ p: P(OPEN + dt), ltp, cumVolume: v });
  const { intervals } = inferFlowFromSnapshots([q(0, 100, 10), q(5, 100.05, 40), q(9, 100.05, 40), q(12, 100, 45)]);
  const tape = tapeFromIntervals(intervals);
  assert.equal(tape.kind, "interval");
  assert.match(tape.label, /^Approximate tape/);
  assert.match(tape.label, /not an identified trade/);
  assert.deepEqual(tape.rows.map((r) => [r.kind, r.from! - OPEN, r.t - OPEN, r.price, r.qty, r.side, r.tick]), [["interval", 0, 5, 100.05, 30, B, null], ["interval", 9, 12, 100, 5, S, "down"]]);
  assert.ok(tape.rows.every((r) => r.method.startsWith("snapshot ")));
});

test("workspace: Time and Sales opens from the right and bottom panels; the Order Flow menu item stays planned", () => {
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("tape"));
  for (const list of [RIGHT_PANEL, BOTTOM_PANEL]) {
    const it = list.find((i) => i.id === "tape")!;
    assert.equal(it.status, "active");
    assert.equal((it as { action?: string }).action, "tape");
  }
  const item = TOP_MENUS.find((m) => m.id === "order-flow")!.items.find((i) => i.id === "time-sales")!;
  assert.ok(item.status === "planned" && /Time and Sales/.test(item.reason));
  const src = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(src, /tape: \(\) =>/);
  const panel = readFileSync("components/chart/pro/tape-panel.tsx", "utf8");
  assert.ok(!/\bfetch\(|localStorage|eval\(/.test(panel), "no network, storage or eval");
  assert.match(panel, /tapeFromTrades\(/);
  assert.match(panel, /tapeFromIntervals\(/);
  assert.match(panel, /not an identified trade|Approximate/);
});
