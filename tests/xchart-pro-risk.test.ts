/**
 * B.12 measurement and monetary risk tests:
 * - position sizing by hand: risk % sizing, lots, explicit quantity, costs, ticks;
 * - outcomes on real bars: target, stop, gap fills at the open, ambiguous bars, open, pending;
 * - price-range ticks and money;
 * - the new settings are validated and saved with the drawing.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { validateStyle } from "../lib/xchart-sdk/drawings/manager.ts";
import { outcomePnl, positionOutcome, positionSizing } from "../lib/xchart-sdk/drawings/risk.ts";
import { TOOL_REGISTRY } from "../lib/xchart-pro/registry.ts";
import { DAY, LIN, LOG, T0, close, harness, pt, texts } from "./helpers/xchart-harness.ts";
import type { OBar } from "../lib/xchart-pro/analytics/core.ts";

const b = (o: number, h: number, l: number, c: number) => ({ o, h, l, c });
const series = (xs: { o: number; h: number; l: number; c: number }[]): OBar[] => xs.map((x, i) => ({ ...x, t: T0 + i * DAY, v: 1000 }));

test("sizing by hand: risk % with lots, explicit quantity, costs, account %, ticks", () => {
  // Account 1,000,000, risk 1% = 10,000; risk per unit 20 → 500 units; lot 75 → 6 lots = 450.
  const z = positionSizing("long", 1000, 980, 1060, { accountSize: 1_000_000, riskPercent: 1, lotSize: 75, costs: 200, tickSize: 0.05 });
  assert.equal(z.source, "risk");
  assert.equal(z.quantity, 450);
  assert.equal(z.lots, 6);
  close(z.moneyRisk, 450 * 20 + 200);
  close(z.moneyReward, 450 * 60 - 200);
  close(z.netRatio, (27000 - 200) / 9200);
  close(z.accountRiskPct!, 0.92);
  close(z.notional, 450_000);
  assert.equal(z.riskTicks, 400);
  assert.equal(z.rewardTicks, 1200);
  // An explicit quantity overrides risk sizing; a short mirrors the arithmetic.
  const q = positionSizing("short", 1000, 1020, 940, { accountSize: 1_000_000, riskPercent: 1, quantity: 100 });
  assert.equal(q.source, "quantity");
  close(q.moneyRisk, 2000);
  close(q.moneyReward, 6000);
  // Exact divisibility is not lost to floating point (0.3 / 0.1).
  assert.equal(positionSizing("long", 1.3, 1.2, 1.6, { accountSize: 100, riskPercent: 3 }).quantity, 30);
  // Unsized without inputs; a stop on the wrong side sizes nothing.
  assert.equal(positionSizing("long", 100, 95, 110).source, "none");
  assert.equal(positionSizing("long", 100, 105, 110, { accountSize: 1e5, riskPercent: 1 }).quantity, 0);
});

test("outcome on real bars: target, stop, gap fills at the open, ambiguous bars, open and pending", () => {
  const from = 10; // bars[0] is the entry bar (index 10)
  const entry = b(100, 101, 99, 100);
  const run = (rest: ReturnType<typeof b>[], end = 30, side: "long" | "short" = "long") => positionOutcome(side, 100, 95, 110, from, end, from, [entry, ...rest]);
  assert.deepEqual(run([b(100, 104, 98, 103), b(103, 111, 102, 108)]), { status: "target", at: 12, exit: 110, gap: false });
  assert.deepEqual(run([b(100, 101, 94, 96)]), { status: "stop", at: 11, exit: 95, gap: false });
  // Gap below the stop fills at the open, not at the stop.
  assert.deepEqual(run([b(100, 102, 99, 101), b(92, 93, 90, 91)]), { status: "stop", at: 12, exit: 92, gap: true });
  // Gap above the target fills at the open.
  assert.deepEqual(run([b(113, 115, 112, 114)]), { status: "target", at: 11, exit: 113, gap: true });
  // Both levels inside one bar: ambiguous, never guessed.
  assert.deepEqual(run([b(100, 112, 94, 101)]), { status: "ambiguous", at: 11 });
  // The entry bar itself never decides (its own range touches nothing here, but bars at or before e are skipped).
  assert.deepEqual(positionOutcome("long", 100, 95, 110, 10, 30, 10, [b(100, 120, 80, 100)]), { status: "pending" });
  // No exit within the box: open at the last close inside the box; bars after the box end are ignored.
  assert.deepEqual(run([b(100, 104, 98, 103), b(103, 120, 102, 118)], 11), { status: "open", last: 11, mark: 103 });
  // Short: target below, stop above.
  assert.deepEqual(positionOutcome("short", 100, 105, 90, 10, 30, 10, [entry, b(100, 101, 89, 90)]), { status: "target", at: 11, exit: 90, gap: false });
  // Money result includes costs and uses the actual exit (gap fill).
  const z = positionSizing("long", 100, 95, 110, { quantity: 10 });
  close(outcomePnl("long", 100, { status: "stop", at: 12, exit: 92, gap: true }, z, 15)!, -95);
  assert.equal(outcomePnl("long", 100, { status: "ambiguous", at: 11 }, z), null);
});

test("position tool: sizing, ticks and outcome labels on linear and log panes; existing R:R label kept", () => {
  const bars = series([b(100, 101, 99, 100), b(100, 104, 98, 103), b(103, 111, 102, 108), b(108, 109, 107, 108), ...Array.from({ length: 30 }, () => b(108, 109, 107, 108))]);
  for (const g of [LIN, LOG]) {
    const h = harness(bars, g);
    h.m.add({ type: "long-position", points: [pt(0, 100), pt(10, 110), pt(10, 95)], style: { accountSize: 100000, riskPercent: 1, lotSize: 50, tickSize: 0.05, costs: 40 } });
    const tx = texts(h.draw()).join(" | ");
    // 1% of 100,000 = 1,000 / 5 per unit = 200 units = 4 lots.
    assert.ok(tx.includes("Long · R:R 2.00 · qty 200 (4 lots) · risk 1,040 (1.04% of account) · reward 1,960 · net R:R 1.88 after costs 40"), tx);
    assert.ok(tx.includes("Target 110.00 (+10.00%) · 200 ticks") && tx.includes("· 100 ticks"), tx);
    assert.ok(tx.includes("Outcome: target reached after 2 bars (+1,960)"), tx);
  }
  // Without settings the original label is unchanged, and an ambiguous bar is reported as such.
  const amb = series([b(100, 101, 99, 100), b(100, 112, 89, 101), ...Array.from({ length: 12 }, () => b(101, 102, 100, 101))]);
  const h = harness(amb, LIN);
  h.m.add({ type: "short-position", points: [pt(0, 100), pt(10, 90), pt(10, 111)] });
  const tx = texts(h.draw());
  assert.ok(tx.includes("Short · R:R 0.91"), tx.join(" | "));
  assert.ok(tx.some((t) => t.startsWith("Outcome: ambiguous (both levels inside one bar, 1 bars after entry)")), tx.join(" | "));
});

test("price range: ticks and money for a quantity", () => {
  const bars = series(Array.from({ length: 40 }, () => b(100, 101, 99, 100)));
  const h = harness(bars, LIN);
  h.m.add({ type: "price-range", points: [pt(5, 100), pt(15, 112.5)], style: { tickSize: 0.05, quantity: 75 } });
  const tx = texts(h.draw());
  assert.ok(tx.includes("12.50 (+12.50%) · 250 ticks · 937.5 for qty 75"), tx.join(" | "));
});

test("risk settings: validated, saved with the drawing, and offered on the right tools", () => {
  validateStyle({ accountSize: 5e5, riskPercent: 0.5, quantity: 25, lotSize: 25, tickSize: 0.05, costs: 60 });
  for (const bad of [{ riskPercent: 150 }, { accountSize: -1 }, { lotSize: 0 }, { tickSize: -0.05 }, { quantity: "10" }, { costs: Number.NaN }]) assert.throws(() => validateStyle(bad as never), /Drawing/);
  for (const id of ["long-position", "short-position"]) for (const k of ["accountSize", "riskPercent", "quantity", "lotSize", "tickSize", "costs"]) assert.ok(TOOL_REGISTRY[id].styleKeys.includes(k as never), `${id} ${k}`);
  assert.ok(TOOL_REGISTRY["price-range"].styleKeys.includes("tickSize") && !TOOL_REGISTRY["price-range"].styleKeys.includes("accountSize"));
  const h = harness(series(Array.from({ length: 20 }, () => b(100, 101, 99, 100))), LIN);
  h.m.add({ id: "p", type: "long-position", points: [pt(0, 100), pt(5, 110), pt(5, 95)], style: { accountSize: 1e5, riskPercent: 1, lotSize: 50 } });
  const saved = JSON.parse(JSON.stringify(h.m.serialize()));
  const h2 = harness(series(Array.from({ length: 20 }, () => b(100, 101, 99, 100))), LIN);
  h2.m.load(saved);
  assert.deepEqual(JSON.parse(JSON.stringify(h2.m.serialize())), saved);
  assert.equal((h2.m.serialize() as { id: string; style: { lotSize?: number } }[]).find((x) => x.id === "p")!.style.lotSize, 50);
});
