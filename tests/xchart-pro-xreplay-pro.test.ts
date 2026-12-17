import { test } from "node:test";
import assert from "node:assert/strict";
import { tryFill } from "../lib/intelligence/paper/engine.ts";
import { DEFAULT_SIM, checkOrder, exportSession, fillMarkers, rewind, simulate, type SimBar, type SimOrder, type SimSettings } from "../lib/xchart-pro/replay/xreplay-pro.ts";

// Synthetic bars (not market data): daily, starting 2025-01-06 (after the cost schedule's start).
const T0 = Date.UTC(2025, 0, 6, 3, 45) / 1000;
const mk = (rows: [number, number, number, number][]): SimBar[] => rows.map(([o, h, l, c], i) => ({ t: T0 + i * 86400, o, h, l, c }));
const flat = (n: number, p = 100): [number, number, number, number][] => Array.from({ length: n }, () => [p, p + 1, p - 1, p]);
const NOCOST: SimSettings = { ...DEFAULT_SIM, costs: "none", slippageBps: 0 };
let k = 0;
const order = (o: Partial<SimOrder>): SimOrder => ({ id: `o${++k}`, side: "BUY", type: "MARKET", qty: 10, price: null, placedAt: 0, validBars: 1, bracket: null, ...o });

test("paper engine STOP orders: trigger rules, gap fills at the open, and no fall-through to limit rules", () => {
  const s = (o: number, h: number, l: number, c: number) => [{ d: "2025-01-07", o, h, l, c }];
  const base = { placedD: "2025-01-06", validSessions: 5, sessionsSeen: 0 };
  assert.deepEqual(tryFill("equity", { ...base, side: "BUY", type: "STOP", limit: 105 }, s(100, 106, 99, 104)).fill, { d: "2025-01-07", price: 105 });
  assert.deepEqual(tryFill("equity", { ...base, side: "BUY", type: "STOP", limit: 105 }, s(108, 110, 107, 109)).fill?.price, 108, "gap above the trigger fills at the open");
  assert.deepEqual(tryFill("equity", { ...base, side: "SELL", type: "STOP", limit: 95 }, s(100, 101, 94, 96)).fill?.price, 95);
  assert.deepEqual(tryFill("equity", { ...base, side: "SELL", type: "STOP", limit: 95 }, s(90, 92, 88, 91)).fill?.price, 90, "gap below fills at the open");
  // An untriggered SELL STOP whose high is above the trigger must not fill like a SELL LIMIT.
  assert.equal(tryFill("equity", { ...base, side: "SELL", type: "STOP", limit: 95 }, s(100, 101, 96, 97)).fill, null);
  assert.equal(tryFill("equity", { ...base, side: "BUY", type: "STOP", limit: 105 }, s(100, 104, 96, 97)).fill, null);
  // Close-only (F&O) data: the close must cross the trigger.
  const fo = [{ d: "2025-01-07", o: null, h: null, l: null, c: 96 }];
  assert.equal(tryFill("future", { ...base, side: "BUY", type: "STOP", limit: 97 }, fo).fill, null);
  assert.equal(tryFill("future", { ...base, side: "SELL", type: "STOP", limit: 97 }, fo).fill?.price, 96);
});

test("no future leakage: results at a cursor do not depend on any later bar, and orders fill from the next bar", () => {
  const bars = mk([...flat(5), [101, 103, 100, 102], [102, 104, 101, 103], [103, 106, 102, 105], ...flat(5, 105)]);
  const orders = [order({ placedAt: 4, type: "LIMIT", price: 101.5, validBars: 10, bracket: { stop: 99, target: 104.5 } })];
  for (let cur = 0; cur < bars.length; cur++) {
    const a = simulate(orders, {}, bars, cur, DEFAULT_SIM);
    const altered = bars.map((b, i) => (i > cur ? { ...b, o: b.o * 3, h: b.h * 3, l: b.l / 3, c: b.c / 2 } : b));
    assert.deepEqual(simulate(orders, {}, altered, cur, DEFAULT_SIM), a, `cursor ${cur}`);
    assert.deepEqual(simulate(orders, {}, bars.slice(0, cur + 1), cur, DEFAULT_SIM), a, `truncated at ${cur}`);
  }
  const at4 = simulate([order({ placedAt: 4 })], {}, bars, 4, NOCOST);
  assert.equal(at4.fills.length, 0, "placed while viewing bar 4: nothing fills on bar 4");
  const at5 = simulate([order({ placedAt: 4 })], {}, bars, 5, NOCOST);
  assert.deepEqual([at5.fills[0].bar, at5.fills[0].price], [5, 101], "market order fills at the next bar's open");
});

test("slippage on market and stop fills only; costs from the shared NSE schedule", () => {
  const bars = mk([...flat(3), [100, 101, 99, 100], [100, 101, 99, 100]]);
  const s = { ...DEFAULT_SIM, slippageBps: 10, costs: "none" as const };
  const m = simulate([order({ placedAt: 2, qty: 100 })], {}, bars, 3, s);
  assert.equal(m.fills[0].price, 100.1);
  assert.equal(m.fills[0].slippage, 10);
  const l = simulate([order({ placedAt: 2, type: "LIMIT", price: 99.5, validBars: 3 })], {}, bars, 3, s);
  assert.equal(l.fills[0].price, 99.5, "limit fills at the limit, no slippage");
  const c = simulate([order({ placedAt: 2, qty: 100 }), order({ placedAt: 3, side: "SELL", qty: 100 })], {}, bars, 4, { ...DEFAULT_SIM, slippageBps: 0, costs: "equity-delivery" });
  assert.ok(c.stats.costsPaid > 0 && c.fills.every((f) => f.costs > 0));
  assert.equal(c.trades[0].net, -c.stats.costsPaid, "a flat round trip loses exactly its costs");
  assert.equal(c.stats.netPnl, c.trades[0].net);
});

test("bracket orders: OCO, conservative same-bar stop, entry-bar stop-out and R multiples", () => {
  // Long entry at 100 with stop 98 and target 104; bar 3 touches both → the stop is taken.
  const both = mk([...flat(2), [100, 101, 99.5, 100], [100, 105, 97, 101], ...flat(2, 101)]);
  const o = order({ placedAt: 1, bracket: { stop: 98, target: 104 } });
  const r = simulate([o], {}, both, 5, NOCOST);
  const roles = r.fills.map((f) => [f.role, f.bar, f.price]);
  assert.deepEqual(roles, [["entry", 2, 100], ["stop", 3, 98]]);
  assert.equal(r.orders.find((x) => x.id === `${o.id}:tp`)!.status, "cancelled");
  assert.equal(r.trades[0].r, -1);
  assert.equal(r.position.qty, 0);
  // Target only.
  const up = mk([...flat(2), [100, 101, 99.5, 100], [101, 104.5, 100.5, 104], ...flat(2, 104)]);
  const t = simulate([order({ placedAt: 1, bracket: { stop: 98, target: 104 } })], {}, up, 5, NOCOST);
  assert.deepEqual(t.fills.map((f) => f.role), ["entry", "target"]);
  assert.equal(t.trades[0].r, 2);
  // Entry bar reaches the stop: stopped on that bar; a gap below the stop exits at the entry price.
  const same = mk([...flat(2), [100, 101, 97, 99], ...flat(2, 99)]);
  const e = simulate([order({ placedAt: 1, bracket: { stop: 98, target: 110 } })], {}, same, 4, NOCOST);
  assert.deepEqual(e.fills.map((f) => [f.role, f.bar, f.price]), [["entry", 2, 100], ["stop", 2, 98]]);
  assert.match(e.fills[1].note ?? "", /entry bar/);
  const gap = mk([...flat(2), [96, 97, 95, 96], ...flat(2, 96)]);
  const g = simulate([order({ placedAt: 1, bracket: { stop: 98, target: 110 } })], {}, gap, 4, NOCOST);
  assert.deepEqual(g.fills.map((f) => f.price), [96, 96]);
  // Closing the position by hand cancels the bracket legs.
  const manual = simulate([order({ placedAt: 1, bracket: { stop: 90, target: 120 } }), order({ placedAt: 3, side: "SELL" })], {}, mk(flat(8)), 7, NOCOST);
  assert.equal(manual.position.qty, 0);
  assert.ok(manual.orders.filter((x) => x.role !== "entry").every((x) => x.status === "cancelled"));
});

test("cancels apply from the next bar; expiry, rejections and position flips", () => {
  const bars = mk([...flat(3), [100, 101, 99, 100], [100, 101, 98, 99], [99, 100, 97, 98]]);
  const lim = order({ placedAt: 2, type: "LIMIT", price: 98, validBars: 10 });
  assert.equal(simulate([lim], { [lim.id]: 3 }, bars, 5, NOCOST).orders[0].status, "cancelled", "cancelled while viewing bar 3, before bar 4 reached 98");
  assert.equal(simulate([lim], { [lim.id]: 4 }, bars, 5, NOCOST).orders[0].status, "filled", "bar 4 reached 98 before the cancel");
  const exp = order({ placedAt: 0, type: "LIMIT", price: 50, validBars: 2 });
  assert.equal(simulate([exp], {}, bars, 5, NOCOST).orders[0].status, "expired");
  // Short selling off.
  const short = simulate([order({ placedAt: 0, side: "SELL" })], {}, bars, 2, { ...NOCOST, allowShort: false });
  assert.equal(short.orders[0].status, "rejected");
  // Not enough cash.
  const big = simulate([order({ placedAt: 0, qty: 1_000_000 })], {}, bars, 2, NOCOST);
  assert.equal(big.orders[0].status, "rejected");
  assert.equal(big.cash, DEFAULT_SIM.startingCash);
  // Long 10 then sell 30: one closed long trip, a new short of 20.
  const flip = simulate([order({ placedAt: 0 }), order({ placedAt: 2, side: "SELL", qty: 30 })], {}, bars, 4, NOCOST);
  assert.equal(flip.position.qty, -20);
  assert.equal(flip.trades.length, 1);
  assert.equal(flip.trades[0].side, "LONG");
  assert.equal(flip.trades[0].qty, 10);
  // Equity = cash + position marked at the close; futures move cash by realised P&L only.
  const fut = simulate([order({ placedAt: 0 })], {}, bars, 5, { ...NOCOST, kind: "futures" });
  assert.equal(fut.cash, DEFAULT_SIM.startingCash);
  assert.equal(fut.equity.at(-1)!.value, DEFAULT_SIM.startingCash + 10 * (98 - 100));
});

test("rewind, order checks, export and markers", () => {
  const a = order({ placedAt: 2 }), b = order({ placedAt: 6 });
  const rw = rewind([a, b], { [a.id]: 3, [b.id]: 7 }, 4);
  assert.deepEqual(rw.orders.map((o) => o.id), [a.id]);
  assert.deepEqual(rw.cancels, { [a.id]: 3 });
  assert.equal(rw.dropped, 1);
  const ref = { close: 100, position: 0 };
  assert.deepEqual(checkOrder({ side: "BUY", type: "MARKET", qty: 10, price: null, validBars: 1, bracket: { stop: 95, target: 110 } }, ref, DEFAULT_SIM), []);
  assert.match(checkOrder({ side: "BUY", type: "MARKET", qty: 10, price: null, validBars: 1, bracket: { stop: 105, target: 110 } }, ref, DEFAULT_SIM).join(), /below/);
  assert.match(checkOrder({ side: "SELL", type: "LIMIT", qty: 10, price: 102, validBars: 5, bracket: { stop: 101, target: 95 } }, ref, DEFAULT_SIM).join(), /above/);
  assert.match(checkOrder({ side: "BUY", type: "LIMIT", qty: 1.5, price: null, validBars: 0, bracket: null }, ref, DEFAULT_SIM).join(" "), /whole number.*price.*Validity/);
  assert.match(checkOrder({ side: "SELL", type: "MARKET", qty: 5, price: null, validBars: 1, bracket: null }, ref, { ...DEFAULT_SIM, allowShort: false }).join(), /Short selling/);
  const bars = mk(flat(6));
  const r = simulate([a], {}, bars, 5, NOCOST);
  const x = exportSession({ symbol: "NSE:DEMO", tf: "1D", source: "synthetic" }, [a], {}, NOCOST, r, 5, bars);
  assert.equal(x.simulated, true);
  assert.match(x.notice, /No order was sent to any broker/);
  assert.deepEqual(fillMarkers(r.fills, { buy: "#0f0", sell: "#f00" }), [{ index: 3, text: "B 10@100", color: "#0f0", position: "below" }]);
});

test("a same-bar close and re-entry does not inherit the old bracket; peak quantity is kept for R", () => {
  // Long 10 with a stop at 90; at bar 2 the user closes and re-enters long 10 (both market, same cursor).
  const bars = mk([...flat(3), [100, 101, 89, 95], ...flat(2, 95)]);
  const entry = order({ placedAt: 0, bracket: { stop: 90, target: null } });
  const close = order({ side: "SELL", placedAt: 1 });
  const again = order({ placedAt: 1 });
  const r = simulate([entry, close, again], {}, bars, bars.length - 1, NOCOST);
  const leg = r.orders.find((o) => o.id === `${entry.id}:sl`)!;
  assert.equal(leg.status, "cancelled");
  assert.equal(leg.note, "position already closed");
  assert.equal(r.position.qty, 10, "the re-entered position is not stopped out by the old trade's stop");
  assert.equal(r.trades.length, 1);

  // Buy 10, sell 5, buy 2, sell 7: one trade whose peak size was 10, and R is measured on 10.
  const b2 = mk(flat(8));
  const seq = [order({ placedAt: 0, bracket: { stop: 90, target: null } }), order({ side: "SELL", qty: 5, placedAt: 1 }), order({ qty: 2, placedAt: 2 }), order({ side: "SELL", qty: 7, placedAt: 3 })];
  const r2 = simulate(seq, {}, b2, b2.length - 1, NOCOST);
  assert.equal(r2.trades.length, 1);
  assert.equal(r2.trades[0].qty, 10);
});

test("market orders queued together all fill at the open before an entry-bar stop is checked", () => {
  // Buy 10 with a stop at 90 and a market sell 10, both at the same cursor; the next bar opens at 100 and trades to 89.
  const bars = mk([...flat(2), [100, 101, 89, 95], ...flat(2, 95)]);
  const entry = order({ placedAt: 1, bracket: { stop: 90, target: null } });
  const exit = order({ side: "SELL", placedAt: 1 });
  const r = simulate([entry, exit], {}, bars, bars.length - 1, NOCOST);
  assert.equal(r.position.qty, 0, "flat: no unintended short");
  assert.deepEqual(r.fills.map((f) => [f.side, f.price]), [["BUY", 100], ["SELL", 100]]);
  assert.equal(r.orders.find((o) => o.id === `${entry.id}:sl`)!.status, "cancelled");
  // A lone bracketed entry on the same bar is still stopped out on its entry bar.
  const lone = simulate([order({ placedAt: 1, bracket: { stop: 90, target: null } })], {}, bars, bars.length - 1, NOCOST);
  assert.deepEqual(lone.fills.map((f) => [f.side, f.price, f.note]), [["BUY", 100, null], ["SELL", 90, "stopped on the entry bar (intrabar order assumed adverse)"]]);
});

test("fill prices keep the instrument's precision (no rounding of sub-paisa prices)", () => {
  const bars = mk(flat(4, 0.004).map(() => [0.004, 0.0041, 0.0039, 0.004] as [number, number, number, number]));
  const r = simulate([order({ qty: 100_000, placedAt: 0 }), order({ side: "SELL", qty: 100_000, placedAt: 1 })], {}, bars, bars.length - 1, NOCOST);
  assert.deepEqual(r.fills.map((f) => f.price), [0.004, 0.004]);
  assert.equal(r.stats.netPnl, 0);
  const slipped = simulate([order({ qty: 100_000, placedAt: 0 })], {}, bars, bars.length - 1, { ...NOCOST, slippageBps: 50 });
  assert.ok(slipped.fills[0].price > 0.004, "adverse slippage stays adverse");
});
