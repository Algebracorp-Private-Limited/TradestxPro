import { test } from "node:test";
import assert from "node:assert/strict";
import { PATTERN_BACKTEST_VERSION, patternBacktest } from "../lib/xchart-pro/patterns/pattern-backtest.ts";
import type { PBar, PatternSpec } from "../lib/xchart-pro/patterns/xpattern.ts";
import { BOTTOM_PANEL, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 2 ** 32; };
}
/** Bar 0 is a down bar (close < open): a simple, frequent trigger. */
const downBar = (bias: PatternSpec["bias"] = "bullish"): PatternSpec => ({ id: "p-down", name: "Down bar", version: 1, bars: 1, bias, conditions: [{ kind: "direction", bar: 0, dir: "down" }] });
const flat = (t: number, px: number): PBar => ({ t, o: px, h: px + 0.5, l: px - 0.5, c: px, v: 100 });

test("known answer: entry at the next open, forward returns net of cost, excursions and target", () => {
  const bars: PBar[] = [];
  for (let i = 0; i < 40; i++) bars.push(flat(i, 100));
  bars[40] = { t: 40, o: 100, h: 100.5, l: 98.5, c: 99, v: 100 }; // signal (down bar)
  bars[41] = { t: 41, o: 100, h: 101, l: 99.5, c: 101, v: 100 }; // entry at 100
  for (let k = 42; k <= 70; k++) bars[k] = { t: k, o: 101, h: 104, l: 100.5, c: 102, v: 100 };
  const r = patternBacktest(downBar(), bars, { horizons: [1, 5], maxBars: 5, costBps: 10, targetAtr: 2, stopAtr: 1, minEvents: 3 });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.version, PATTERN_BACKTEST_VERSION);
  assert.equal(r.side, "long");
  const e = r.events[0];
  assert.equal(e.signal, 40); assert.equal(e.entry, 41); assert.equal(e.entryPrice, 100);
  assert.deepEqual(e.fwd, [0.9, 1.9]); // 1% and 2% minus 0.10% cost
  assert.equal(e.mfePct, 4); assert.equal(e.maePct, -0.5);
  // ATR at bar 40 ≈ 1.07 → target ≈ 102.14, touched on bar 42 (high 104, open 101).
  assert.equal(e.outcome, "target"); assert.equal(e.exitBars, 2);
  assert.ok(Math.abs(e.exitPct - ((e.atr! * 2) - 0.1)) < 1e-3);
  // Short side flips the sign.
  const s = patternBacktest(downBar("bearish"), bars, { horizons: [1, 5], maxBars: 5, costBps: 10, minEvents: 3 });
  assert.ok(s.status === "ok" && s.side === "short");
  if (s.status === "ok") { assert.deepEqual(s.events[0].fwd, [-1.1, -2.1]); assert.equal(s.events[0].outcome, "stop"); }
});

test("a bar touching stop and target is a stop; gaps fill at the open", () => {
  const bars: PBar[] = [];
  for (let i = 0; i < 40; i++) bars.push(flat(i, 100));
  bars[40] = { t: 40, o: 100, h: 100.5, l: 99.5, c: 99.8, v: 100 };
  bars[41] = { t: 41, o: 100, h: 100.2, l: 99.9, c: 100, v: 100 };
  bars[42] = { t: 42, o: 100, h: 110, l: 90, c: 100, v: 100 }; // both levels
  for (let k = 43; k <= 70; k++) bars[k] = flat(k, 100);
  const r = patternBacktest(downBar(), bars, { horizons: [1], maxBars: 5, minEvents: 3, costBps: 0 });
  assert.ok(r.status === "ok");
  if (r.status !== "ok") return;
  assert.equal(r.events[0].outcome, "stop");
  assert.ok(Math.abs(r.events[0].exitPct + r.events[0].atr!) < 1e-3, "exit at the stop level");
  bars[42] = { t: 42, o: 95, h: 96, l: 94, c: 95, v: 100 }; // gap below the stop
  const g = patternBacktest(downBar(), bars, { horizons: [1], maxBars: 5, minEvents: 3, costBps: 0 });
  assert.ok(g.status === "ok" && g.events[0].outcome === "stop" && g.events[0].exitPct === -5);
});

test("no look-ahead: completed events never change when later bars arrive; overlaps and pending are handled", () => {
  const r0 = rng(61), bars: PBar[] = [];
  let c = 1000;
  for (let i = 0; i < 600; i++) { const o = c; c = o + (r0() - 0.5) * 8; bars.push({ t: i, o, h: Math.max(o, c) + r0() * 3, l: Math.min(o, c) - r0() * 3, c, v: 1000 }); }
  const full = patternBacktest(downBar(), bars, { maxBars: 20 });
  assert.ok(full.status === "ok");
  if (full.status !== "ok") return;
  assert.ok(full.skipped > 0, "overlapping matches are de-clustered");
  for (let k = 1; k < full.events.length; k++) assert.ok(full.events[k].signal - full.events[k - 1].signal >= 20);
  for (const cut of [200, 350, 500]) {
    const part = patternBacktest(downBar(), bars.slice(0, cut), { maxBars: 20 });
    assert.ok(part.status === "ok");
    if (part.status === "ok") {
      assert.deepEqual(part.events, full.events.filter((e) => e.signal + 20 < cut), `prefix ${cut}`);
      assert.ok(part.pending >= 1, "matches inside the last window are pending");
    }
  }
  assert.equal(patternBacktest({ ...downBar(), conditions: [{ kind: "compare", left: { bar: 0, measure: "close" }, op: "gt", right: { value: 1e9 } }] }, bars).status, "unavailable");
  assert.throws(() => patternBacktest(downBar(), bars, { horizons: [30], maxBars: 20 }), /maxBars/);
  assert.throws(() => patternBacktest(downBar(), bars, { costBps: -1 }), /costBps/);
});

test("a planted edge shows up out of sample and in every fold; no edge stays near the baseline", () => {
  const r = rng(7), bars: PBar[] = [];
  let c = 1000, drift = 0;
  for (let i = 0; i < 3000; i++) {
    const o = c;
    const down = r() < 0.03; // trigger bar
    c = down ? o - 2 - r() * 2 : o + drift + r() * 2; // only planted bars close down
    drift = down ? 1.5 : drift > 0 ? drift - 0.15 : 0; // after a down bar, price drifts up for ~10 bars
    bars.push({ t: i, o, h: Math.max(o, c) + r(), l: Math.min(o, c) - r(), c, v: 1000 });
  }
  const res = patternBacktest(downBar(), bars, { horizons: [5, 10], maxBars: 10, costBps: 5 });
  assert.ok(res.status === "ok");
  if (res.status !== "ok") return;
  const h10 = res.horizons.find((h) => h.h === 10)!;
  assert.ok(h10.excessPct! > 0.1, `excess ${h10.excessPct}`);
  assert.ok(res.inOut.outOfSample.excessPct! > 0.1 && !res.inOut.outOfSample.few);
  assert.equal(res.positiveFolds, res.scoredFolds);
  assert.ok(res.regimes.some((g) => g.n > 0));
  // The same pattern on a driftless random walk has no excess over the baseline.
  const r2 = rng(99), walk: PBar[] = [];
  let p = 1000;
  for (let i = 0; i < 3000; i++) { const o = p; p = o + (r2() - 0.5) * 4; walk.push({ t: i, o, h: Math.max(o, p) + 1, l: Math.min(o, p) - 1, c: p, v: 1000 }); }
  const none = patternBacktest(downBar(), walk, { horizons: [10], maxBars: 10, costBps: 0 });
  assert.ok(none.status === "ok" && Math.abs(none.horizons[0].excessPct!) < 0.1, "random walk: no edge");
});

test("the Pattern Backtester tab is active and opens the backtest view", () => {
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("pattern-backtester"));
  const tab = BOTTOM_PANEL.find((x) => x.id === "pattern-backtester")!;
  assert.equal(tab.status, "active");
});
