/**
 * B.27 XReplay and strategy comparison.
 * - Replay cursor helpers; the visible series never includes a bar after the cursor.
 * - Causality: strategies, OI alignment and drawings at the cursor match what was knowable then.
 * - Comparison: one common window, figures equal the B.22 tester on that window, overlap is symmetric.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { REPLAY_MIN_HISTORY, clampCursor, cursorForTime, defaultStart, hiddenDrawingIds, oiCutoff, replayLabel, visibleBars } from "../lib/xchart-pro/replay.ts";
import { STRATEGIES } from "../lib/xchart-pro/strategy/registry.ts";
import { resolveStrategy, type StrategySpec } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy } from "../lib/xchart-pro/strategy/engine.ts";
import type { StrategyBars } from "../lib/xchart-pro/strategy/indicators.ts";
import { testReport } from "../lib/xchart-pro/strategy/tester.ts";
import { MAX_COMPARE_STRATEGIES, compareStrategies } from "../lib/xchart-pro/strategy/compare.ts";
import { xinterestSummary } from "../lib/xchart-pro/analytics/xinterest.ts";
import { barsAsOf } from "../lib/xchart-pro/pattern-markers.ts";
import { BOTTOM_PANEL, TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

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
const cut = (b: StrategyBars, k: number): StrategyBars => ({ time: b.time.slice(0, k + 1), open: b.open.slice(0, k + 1), high: b.high.slice(0, k + 1), low: b.low.slice(0, k + 1), close: b.close.slice(0, k + 1), volume: b.volume.slice(0, k + 1) });
const runOk = (s: StrategySpec, b: StrategyBars) => {
  const r = resolveStrategy(s, {});
  assert.ok(r.ok);
  const x = runStrategy(r.value, b, { intraday: false });
  assert.equal(x.status, "ok");
  return x as Extract<typeof x, { status: "ok" }>;
};

test("cursor helpers: clamp, default start, time lookup, visible bars and label", () => {
  assert.equal(clampCursor(-5, 10), 0);
  assert.equal(clampCursor(99, 10), 9);
  assert.equal(clampCursor(3, 0), -1);
  assert.equal(defaultStart(400), 299);
  assert.equal(defaultStart(120), REPLAY_MIN_HISTORY);
  assert.equal(defaultStart(30), 29);
  const times = [100, 200, 300, 400];
  assert.equal(cursorForTime(times, 50), -1);
  assert.equal(cursorForTime(times, 200), 1);
  assert.equal(cursorForTime(times, 399), 2);
  assert.equal(cursorForTime(times, 1e9), 3);
  const bars = [1, 2, 3, 4, 5];
  assert.deepEqual(visibleBars(bars, 2), [1, 2, 3]);
  assert.deepEqual(visibleBars(bars, -1), []);
  assert.notEqual(visibleBars(bars, 4), bars);
  assert.equal(replayLabel([Date.UTC(2026, 2, 4, 3, 45) / 1000], 0, true), "Bar 1 of 1 · 2026-03-04 09:15 IST");
});

test("causality: a strategy replayed to bar k closes exactly the trades the full run closed by bar k", () => {
  const b = walk(600, 3);
  let checked = 0;
  for (const s of STRATEGIES) {
    const r = resolveStrategy(s, {});
    if (!r.ok || runStrategy(r.value, b, { intraday: false }).status !== "ok") continue; // e.g. intraday-only
    if (++checked > 15) break;
    const full = runOk(s, b);
    for (const k of [250, 420]) {
      const rep = runOk(s, cut(b, k));
      const done = full.trades.filter((t) => t.exitIndex < k);
      assert.deepEqual(rep.trades.filter((t) => t.exitIndex < k), done, `${s.id} @${k}`);
    }
  }
  assert.ok(checked >= 15);
});

test("OI cut-off: weekly bars only take sessions before the next bar, chains after the cursor are dropped", () => {
  const D = (s: string) => Date.parse(`${s}T09:15:00+05:30`) / 1000;
  const times = [D("2026-01-05"), D("2026-01-12"), D("2026-01-19"), D("2026-01-26")];
  assert.equal(oiCutoff(times, 1), "2026-01-19");
  assert.equal(oiCutoff(times, 3), null);
  const day = (d: string, oi: number) => ({ d, futOi: oi, futContracts: 1, ceOi: 100, peOi: 100, ceContracts: 1, peContracts: 1 });
  const days = ["2026-01-05", "2026-01-06", "2026-01-12", "2026-01-16", "2026-01-19", "2026-01-23"].map((d, i) => day(d, 1000 + i * 100));
  const bars = times.slice(0, 2).map((t, i) => ({ t, o: 10, h: 11, l: 9, c: 10 + i }));
  const until = oiCutoff(times, 1)!;
  const leaky = xinterestSummary(bars, days, [], "1W");
  const safe = xinterestSummary(bars, days.filter((x) => x.d < until), [], "1W");
  assert.ok(leaky.status === "ok" && safe.status === "ok");
  if (leaky.status !== "ok" || safe.status !== "ok") return;
  // Without the cut-off the last weekly bar would read a session from after the cursor (2026-01-23).
  assert.equal(leaky.aligned.futOi[1], 1500);
  assert.equal(safe.aligned.futOi[1], 1300);
});

test("drawings anchored after the cursor are hidden unless made during replay", () => {
  const d = (id: string, ...ts: number[]) => ({ id, points: ts.map((time) => ({ time, price: 1 })) });
  const list = [d("past", 10, 20), d("future", 10, 50), d("made-in-replay", 30, 90)];
  assert.deepEqual(hiddenDrawingIds(list, 30, new Set(["made-in-replay"])), ["future"]);
  assert.deepEqual(hiddenDrawingIds(list, 100, new Set()), []);
});

test("strategy comparison uses one common window and reconciles with the tester", () => {
  const b = walk(700, 9);
  const picks = [STRATEGIES[0], STRATEGIES[5], STRATEGIES[20]];
  const res = compareStrategies(picks.map((s) => ({ key: s.id, label: s.name, spec: s, params: {} })), b, { intraday: false });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  const runs = picks.map((s) => runOk(s, b));
  const start = Math.max(...runs.map((r) => r.firstEvaluatedIndex!));
  assert.equal(res.window.startIndex, start);
  assert.equal(res.window.bars, b.close.length - start);
  res.rows.forEach((row, i) => {
    assert.equal(row.status, "ok");
    if (row.status !== "ok") return;
    assert.deepEqual(row.report.stats, testReport(runs[i].trades, b, start, { fromTime: b.time[start] }).stats);
    assert.ok(row.report.trades.every((t) => t.entryTime >= b.time[start]));
  });
  assert.ok(Math.abs(res.buyHoldPct - (b.close[b.close.length - 1] / b.open[start] - 1) * 100) < 0.01);
  const o = res.overlap.pct;
  for (let a = 0; a < o.length; a++) for (let c = 0; c < o.length; c++) {
    if (a === c) assert.equal(o[a][c], null);
    else { assert.equal(o[a][c], o[c][a]); assert.ok(o[a][c] === null || (o[a][c]! >= 0 && o[a][c]! <= 100)); }
  }
  assert.ok(res.warnings.some((w) => /selection bias/.test(w)));
  // A strategy compared with itself overlaps 100%.
  const same = compareStrategies([{ key: "a", label: "a", spec: picks[0], params: {} }, { key: "b", label: "b", spec: picks[0], params: {} }], b, { intraday: false });
  assert.ok(same.status === "ok" && (same.overlap.pct[0][1] === 100 || same.overlap.pct[0][1] === null));
});

test("comparison input limits and invalid specs", () => {
  const b = walk(300, 1), e = (s: StrategySpec, k = s.id) => ({ key: k, label: s.name, spec: s, params: {} });
  assert.equal(compareStrategies([e(STRATEGIES[0])], b, { intraday: false }).status, "unavailable");
  assert.equal(compareStrategies(STRATEGIES.slice(0, MAX_COMPARE_STRATEGIES + 1).map((s) => e(s)), b, { intraday: false }).status, "unavailable");
  const bad = compareStrategies([e(STRATEGIES[0]), { key: "x", label: "broken", spec: { ...STRATEGIES[1], params: [{ key: "n", label: "n", default: 5, min: 10, max: 1, integer: true }] }, params: {} }], b, { intraday: false });
  assert.equal(bad.status, "ok");
  if (bad.status === "ok") assert.equal(bad.rows[1].status, "unavailable");
});

test("workspace: replay and strategy comparison are active", () => {
  for (const a of ["replay", "strategy-compare"]) assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes(a));
  assert.equal(BOTTOM_PANEL.find((x) => x.id === "replay")!.status, "active");
  assert.equal(BOTTOM_PANEL.length, 15);
  assert.equal(TOP_MENUS.find((x) => x.id === "replay")!.status, "active");
});

test("performance: comparing four strategies on 3,000 bars", () => {
  const b = walk(3000, 5);
  const t = performance.now();
  const r = compareStrategies(STRATEGIES.slice(0, 4).map((s) => ({ key: s.id, label: s.name, spec: s, params: {} })), b, { intraday: false });
  assert.equal(r.status, "ok");
  const ms = performance.now() - t;
  assert.ok(ms < 3000, `${ms.toFixed(0)} ms`);
});

test("pattern detection asOf keeps bars up to the replay time and rejects invalid values", () => {
  const bars = [{ t: 100 }, { t: 200 }, { t: 300 }];
  assert.equal(barsAsOf(bars, null), bars);
  assert.deepEqual(barsAsOf(bars, "200"), [{ t: 100 }, { t: 200 }]);
  for (const bad of ["", "abc", "-5", "1.5", "0"]) assert.equal(barsAsOf(bars, bad), null);
});
