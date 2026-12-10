/**
 * B.22 strategy tester and optimiser (analysis over the B.19 engine).
 * - MFE / MAE use only prices the position was exposed to; the realised move lies between them.
 * - Reports reconcile with the engine's statistics; windows filter by entry; hit rates match exit reasons.
 * - Parameter grid bounds and cap; a shared indicator cache gives identical trades.
 * - Walk-forward never uses later data to choose earlier folds' parameters.
 * - CSCV PBO: 0 when one combination dominates every block; high for pure noise.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { STRATEGY_BY_ID, STRATEGIES } from "../lib/xchart-pro/strategy/registry.ts";
import { resolveStrategy, type StrategySpec } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy, seriesSource, type Trade } from "../lib/xchart-pro/strategy/engine.ts";
import type { StrategyBars } from "../lib/xchart-pro/strategy/indicators.ts";
import { MAX_COMBOS, analyseCombos, blocks, excursion, objectiveOf, paramGrid, runCombos, testReport } from "../lib/xchart-pro/strategy/tester.ts";

const prng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function walk(n: number, seed: number): StrategyBars {
  const r = prng(seed), b: StrategyBars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p * (1 + (r() - 0.5) * 0.006);
    p = Math.max(1, o * (1 + (r() - 0.5) * 0.04 + 0.002 * Math.sin(i / 40)));
    b.time.push(1767225600 + i * 86400); b.open.push(o); b.high.push(Math.max(o, p) * (1 + r() * 0.008)); b.low.push(Math.min(o, p) * (1 - r() * 0.008)); b.close.push(p);
    b.volume.push(1000 * (1 + 5 * r() ** 8));
  }
  return b;
}
const run = (s: StrategySpec, b: StrategyBars, params: Record<string, number> = {}) => {
  const r = resolveStrategy(s, params);
  assert.ok(r.ok);
  const x = runStrategy(r.value, b, { intraday: false });
  assert.equal(x.status, "ok");
  return x as Extract<typeof x, { status: "ok" }>;
};
const tr = (entryIndex: number, netPct: number, extra: Partial<Trade> = {}): Trade => ({
  side: "long", entryIndex, entryTime: entryIndex, entryPrice: 100, exitIndex: entryIndex + 1, exitTime: entryIndex + 1, exitPrice: 100 + netPct, exitReason: "signal",
  barsHeld: 2, grossPct: netPct, netPct, r: null, stop: null, target: null, ...extra,
});

test("excursions: only exposed prices count, by exit type", () => {
  const b: StrategyBars = { time: [0, 1, 2, 3], open: [100, 100, 104, 99], high: [101, 106, 108, 103], low: [99, 97, 95, 90], close: [100, 104, 99, 92], volume: [1, 1, 1, 1] };
  const base = { side: "long" as const, entryIndex: 1, entryTime: 1, entryPrice: 100, exitIndex: 3, exitTime: 3, barsHeld: 3, grossPct: 0, netPct: 0, r: null, stop: 95, target: 110 };
  assert.deepEqual(excursion({ ...base, exitPrice: 99, exitReason: "signal" }, b), { mfePct: 8, maePct: -5 }, "signal exit: exit bar's open only");
  assert.deepEqual(excursion({ ...base, exitPrice: 92, exitReason: "time" }, b), { mfePct: 8, maePct: -10 }, "close exit: the whole exit bar");
  assert.deepEqual(excursion({ ...base, exitPrice: 94, exitReason: "stop" }, b), { mfePct: 8, maePct: -6 }, "stop: the fill, not the bar's later low");
  assert.deepEqual(excursion({ ...base, side: "short", exitPrice: 92, exitReason: "time" }, b), { mfePct: 10, maePct: -8 }, "short mirrors");
});

test("the realised move of every trade lies between its MAE and MFE (all daily library strategies)", () => {
  const b = walk(1200, 11);
  let checked = 0;
  for (const s of STRATEGIES) {
    const r = resolveStrategy(s);
    if (!r.ok || r.value.intradayOnly) continue;
    const x = runStrategy(r.value, b, { intraday: false });
    if (x.status !== "ok") continue;
    for (const t of x.trades) {
      const e = excursion(t, b), move = t.side === "long" ? (t.exitPrice / t.entryPrice - 1) * 100 : (1 - t.exitPrice / t.entryPrice) * 100;
      assert.ok(e.mfePct >= -1e-9 && e.maePct <= 1e-9, `${s.id}: excursions bracket zero`);
      assert.ok(move <= e.mfePct + 0.05 && move >= e.maePct - 0.05, `${s.id}: move ${move} outside [${e.maePct}, ${e.mfePct}]`);
      checked++;
    }
  }
  assert.ok(checked > 500, `${checked} trades checked`);
});

test("report reconciles with the engine; windows filter by entry; hit rates match exit reasons", () => {
  const b = walk(1500, 5), x = run(STRATEGY_BY_ID["ema-cross"], b);
  const full = testReport(x.trades, b, x.firstEvaluatedIndex);
  assert.equal(full.stats.trades, x.stats.trades);
  assert.equal(full.stats.totalReturnPct, x.stats.totalReturnPct);
  assert.equal(full.stats.maxDrawdownPct, x.stats.maxDrawdownPct);
  assert.equal(full.bySide.long.trades + full.bySide.short.trades, x.trades.length);
  assert.equal(Object.values(full.byExit).reduce((a, s) => a + s.trades, 0), x.trades.length);
  assert.equal(full.monthly.reduce((a, m) => a + m.trades, 0), x.trades.length);
  const tg = x.trades.filter((t) => t.exitReason === "target" || t.exitReason === "target-gap").length;
  assert.equal(full.targetHit.hits, tg);
  assert.equal(full.targetHit.n, x.trades.length, "every ema-cross trade has a target");
  assert.ok(full.targetHit.ci && full.targetHit.ci[0] <= full.targetHit.pct! && full.targetHit.pct! <= full.targetHit.ci[1]);
  const mid = b.time[750];
  const a = testReport(x.trades, b, x.firstEvaluatedIndex, { toTime: mid - 1 }), c = testReport(x.trades, b, x.firstEvaluatedIndex, { fromTime: mid });
  assert.equal(a.stats.trades + c.stats.trades, x.trades.length);
  assert.ok(c.trades.every((t) => t.entryTime >= mid));
  assert.equal(c.window.bars, 750);
  assert.ok(full.drawdown.every((d) => d.ddPct <= 0));
  assert.ok(Math.min(...full.drawdown.map((d) => d.ddPct)) === -full.stats.maxDrawdownPct! || full.stats.maxDrawdownPct === 0);
});

test("objectives on known trade lists", () => {
  const t = [tr(0, 10), tr(1, -5), tr(2, 10)];
  assert.equal(objectiveOf(t, "expectancy", 1), 5);
  assert.equal(objectiveOf(t, "profitFactor", 1), 4);
  assert.ok(Math.abs(objectiveOf(t, "netReturn", 1)! - (1.1 * 0.95 * 1.1 - 1) * 100) < 1e-9);
  assert.ok(Math.abs(objectiveOf(t, "returnOverDrawdown", 1)! - ((1.1 * 0.95 * 1.1 - 1) * 100) / 5) < 1e-9);
  assert.equal(objectiveOf(t, "netReturn", 4), null, "too few trades → ineligible");
});

test("parameter grid: bounds, whole numbers, the combination cap", () => {
  const s = STRATEGY_BY_ID["ema-cross"];
  const g = paramGrid(s, [{ key: "fast", from: 5, to: 15, step: 5 }, { key: "slow", from: 20, to: 40, step: 10 }]);
  assert.ok(g.ok && g.combos.length === 9);
  if (g.ok) assert.deepEqual(g.combos[0], { fast: 5, slow: 20 });
  assert.ok(!paramGrid(s, [{ key: "fast", from: 1, to: 10, step: 1 }]).ok, "below the declared minimum");
  assert.ok(!paramGrid(s, [{ key: "nope", from: 1, to: 2, step: 1 }]).ok);
  assert.ok(!paramGrid(s, [{ key: "fast", from: 5, to: 4, step: 1 }]).ok);
  assert.ok(!paramGrid(s, [{ key: "fast", from: 2, to: 100, step: 1 }, { key: "slow", from: 3, to: 200, step: 1 }]).ok, `cap ${MAX_COMBOS}`);
  assert.ok(!paramGrid(s, [{ key: "fast", from: 5, to: 10, step: 1 }, { key: "fast", from: 5, to: 10, step: 1 }]).ok);
});

test("a shared indicator cache gives the same trades as separate runs", () => {
  const b = walk(1000, 9), s = STRATEGY_BY_ID["ema-cross"];
  const g = paramGrid(s, [{ key: "fast", from: 5, to: 13, step: 4 }, { key: "slow", from: 20, to: 30, step: 10 }]);
  assert.ok(g.ok);
  if (!g.ok) return;
  const runs = runCombos(s, b, g.combos, { intraday: false }, seriesSource(b));
  for (const r of runs) {
    assert.ok("trades" in r);
    if ("trades" in r) assert.deepEqual(r.trades, run(s, b, r.params).trades);
  }
});

test("walk-forward chooses each fold's parameters from earlier blocks only", () => {
  const s: StrategySpec = { ...STRATEGY_BY_ID["ema-cross"], timeExitBars: 10 };
  const b = walk(2000, 21);
  const g = paramGrid(s, [{ key: "fast", from: 5, to: 20, step: 5 }, { key: "slow", from: 25, to: 55, step: 10 }]);
  assert.ok(g.ok);
  if (!g.ok) return;
  const opts = { objective: "netReturn" as const, minTrades: 5, folds: 5, cscvBlocks: 8 };
  const a = analyseCombos(runCombos(s, b, g.combos, { intraday: false }), b, opts);
  // Scramble everything in the last block: earlier folds' choices and results must not move.
  const start = a.walkForward.folds[0] ? Math.max(...runCombos(s, b, g.combos, { intraday: false }).map((r) => ("first" in r ? r.first ?? 0 : 0))) : 0;
  const cut = blocks(start, b.close.length, 5)[4];
  const r = prng(99), b2: StrategyBars = structuredClone(b);
  for (let i = cut; i < b2.close.length; i++) { const f = 0.7 + r() * 0.6; b2.open[i] *= f; b2.high[i] *= f * 1.01; b2.low[i] *= f * 0.99; b2.close[i] *= f; }
  const a2 = analyseCombos(runCombos(s, b2, g.combos, { intraday: false }), b2, opts);
  assert.equal(a.walkForward.folds.length, 4);
  for (let k = 0; k < 2; k++) {
    assert.deepEqual(a2.walkForward.folds[k].chosen, a.walkForward.folds[k].chosen, `fold ${k + 1} choice`);
    assert.deepEqual(a2.walkForward.folds[k].outOfSample, a.walkForward.folds[k].outOfSample, `fold ${k + 1} result`);
  }
  assert.equal(a.combos, g.combos.length);
  assert.ok(a.top[0].score === null || a.top.every((t, i) => i === 0 || (t.score ?? -Infinity) <= (a.top[i - 1].score ?? -Infinity)));
  assert.equal(a.walkForward.trades, a.walkForward.folds.reduce((x, f) => x + f.outOfSample.trades, 0));
});

test("CSCV PBO: 0 when one combination dominates every block; high for pure noise", () => {
  const b = walk(800, 1);
  const good = { params: { p: 0 }, first: 0, trades: Array.from({ length: 80 }, (_, i) => tr(i * 10, 1)) };
  const bad = Array.from({ length: 9 }, (_, j) => ({ params: { p: j + 1 }, first: 0, trades: Array.from({ length: 80 }, (_, i) => tr(i * 10, -0.5 - ((i * 7 + j * 3) % 5) / 10)) }));
  const a = analyseCombos([good, ...bad], b, { objective: "netReturn", minTrades: 5, folds: 4, cscvBlocks: 8 });
  assert.equal(a.pbo?.splits, 70);
  assert.equal(a.pbo?.pbo, 0);
  assert.deepEqual(a.top[0].params, { p: 0 });
  // Noise: combinations whose block returns are independent random draws.
  const r = prng(4);
  const noise = Array.from({ length: 30 }, (_, j) => ({ params: { p: j }, first: 0, trades: Array.from({ length: 80 }, (_, i) => tr(i * 10, (r() - 0.5) * 4)) }));
  const n = analyseCombos(noise, b, { objective: "netReturn", minTrades: 5, folds: 4, cscvBlocks: 8 });
  assert.ok(n.pbo && n.pbo.pbo >= 25, `noise PBO ${n.pbo?.pbo}`);
  assert.ok(n.notes.some((x) => /not a probability of future loss/.test(x)));
});

test("performance: 100 combinations on 1,500 bars", () => {
  const b = walk(1500, 2), s = STRATEGY_BY_ID["ema-cross"];
  const g = paramGrid(s, [{ key: "fast", from: 5, to: 50, step: 5 }, { key: "slow", from: 60, to: 150, step: 10 }]);
  assert.ok(g.ok && g.combos.length === 100);
  if (!g.ok) return;
  const t0 = performance.now();
  const a = analyseCombos(runCombos(s, b, g.combos, { intraday: false }), b, { objective: "netReturn", minTrades: 10, folds: 5, cscvBlocks: 8 });
  const ms = performance.now() - t0;
  assert.ok(ms < 8000, `${ms} ms`);
  assert.equal(a.combos, 100);
});
