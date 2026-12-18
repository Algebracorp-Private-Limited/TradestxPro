import { test } from "node:test";
import assert from "node:assert/strict";
import { STUDY_INDICATORS, STUDY_INDICATOR_IDS, spacing } from "../lib/xchart-pro/strategy/study-indicators.ts";
import { STUDY_STRATEGIES } from "../lib/xchart-pro/strategy/study-strategies.ts";
import { STRATEGIES, STRATEGY_BY_ID } from "../lib/xchart-pro/strategy/registry.ts";
import { STRATEGY_INDICATORS, type StrategyBars } from "../lib/xchart-pro/strategy/indicators.ts";
import { resolveStrategy } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy, seriesSource } from "../lib/xchart-pro/strategy/engine.ts";

// Synthetic bars (not market data): a random walk with slow drift cycles and occasional volume bursts.
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function series(kind: "intraday" | "hourly" | "daily" | "weekly", n: number, seed = 7, volume = true): StrategyBars {
  const r = rng(seed), b: StrategyBars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  let p = 1000, t = Date.UTC(2025, 0, 6, 3, 45) / 1000, k = 0;
  for (let i = 0; i < n; i++) {
    const o = p * (1 + (r() - 0.5) * 0.002), drift = kind === "hourly" ? Math.sin(i / 3) * 0.006 : Math.sin(i / 40) * 0.002;
    const c = o * (1 + (r() - 0.5) * 0.012 + drift), h = Math.max(o, c) * (1 + r() * 0.004), l = Math.min(o, c) * (1 - r() * 0.004);
    b.time.push(t); b.open.push(o); b.high.push(h); b.low.push(l); b.close.push(c); b.volume.push(volume ? Math.round(1e5 * (0.3 + r() * (r() < 0.05 ? 6 : 1.4))) : 0);
    p = c;
    if (kind === "intraday") { k++; if (k === 75) { k = 0; t += 86400 - 74 * 300; if (new Date(t * 1000).getUTCDay() === 6) t += 2 * 86400; } else t += 300; }
    else if (kind === "hourly") { k++; if (k === 7) { k = 0; t += 86400 - 6 * 3600; if (new Date(t * 1000).getUTCDay() === 6) t += 2 * 86400; } else t += 3600; }
    else if (kind === "daily") { t += 86400; if (new Date(t * 1000).getUTCDay() === 6) t += 2 * 86400; }
    else t += 7 * 86400;
  }
  return b;
}
const cut = (b: StrategyBars, m: number): StrategyBars => ({ time: b.time.slice(0, m), open: b.open.slice(0, m), high: b.high.slice(0, m), low: b.low.slice(0, m), close: b.close.slice(0, m), volume: b.volume.slice(0, m) });
const same = (a: number, b: number) => (Number.isNaN(a) && Number.isNaN(b)) || a === b;
const defaults = (id: string) => Object.fromEntries(STRATEGY_INDICATORS[id].params.map((x) => [x.key, x.default]));
const INTRADAY = series("intraday", 1500), DAILY = series("daily", 700);

test("study operands are registered once, wrap the six bar-based studies and read nothing after the evaluated bar", () => {
  assert.deepEqual(STUDY_INDICATORS.map((d) => d.id), ["xs_frame", "xs_reversal", "xs_radar", "xs_effort", "xs_zones", "xs_vzones"]);
  for (const d of STUDY_INDICATORS) assert.equal(STRATEGY_INDICATORS[d.id], d, `${d.id} is resolvable in rules`);
  // Shorter series cut every 7 bars, so cuts land at every position inside sessions, weeks and months.
  for (const [name, b] of [["intraday", cut(INTRADAY, 900)], ["daily", DAILY]] as const) {
    for (const d of STUDY_INDICATORS) {
      // XReversal with one evidence group, so that the fixture has formations and confirmations to compare.
      const p = { ...defaults(d.id), ...(d.id === "xs_reversal" ? { minGroups: 1 } : {}) }, full = d.compute(b, p);
      assert.ok(d.outputs.some((o) => full[o].some((v) => Number.isFinite(v) && v !== 0)), `${name} ${d.id} publishes something`);
      for (let m = 20; m < b.close.length; m += 7) {
        const pre = d.compute(cut(b, m), p);
        for (const o of d.outputs) for (let i = 0; i < m; i++) assert.ok(same(pre[o][i], full[o][i]), `${name} ${d.id}.${o}[${i}] differs with ${m} bars: ${pre[o][i]} vs ${full[o][i]}`);
      }
    }
  }
});

function prefixInvariant(name: string, b: StrategyBars, cuts: number[]) {
  for (const d of STUDY_INDICATORS) {
    const p = { ...defaults(d.id), ...(d.id === "xs_reversal" ? { minGroups: 1 } : {}) }, full = d.compute(b, p);
    for (const m of cuts) {
      const pre = d.compute(cut(b, m), p);
      for (const o of d.outputs) for (let i = 0; i < m; i++) assert.ok(same(pre[o][i], full[o][i]), `${name} ${d.id}.${o}[${i}] differs with ${m} bars: ${pre[o][i]} vs ${full[o][i]}`);
    }
  }
}

test("warm-up and volume checks are applied per bar, so later bars never switch earlier output on or off", () => {
  // Every cut through the studies' minimum-history windows (XSmart Zones 50 bars, XEffort 21), on several seeds.
  // Hourly bars (seven per session) with fast swings, so zones and their tests exist before bar 50.
  for (const [kind, seed] of [["hourly", 1], ["hourly", 5], ["intraday", 3], ["intraday", 11]] as const) {
    const b = series(kind, 130, seed);
    prefixInvariant(`${kind} seed ${seed}`, b, Array.from({ length: 128 }, (_, k) => k + 2));
  }
  const hourly = STRATEGY_INDICATORS.xs_zones.compute(series("hourly", 130, 1), {});
  assert.ok(hourly.supportTest.slice(0, 49).every((v) => v === 0) && hourly.resistanceTest.slice(0, 49).every((v) => v === 0), "no zone test before XSmart Zones has 50 bars");
  // Volume that disappears: positive for 300 bars, then zero. The share of bars with volume over the whole series
  // falls below the studies' threshold, but bars 0..i still pass for the early bars.
  const fade = { ...cut(INTRADAY, 600), volume: cut(INTRADAY, 600).volume.map((v, i) => (i < 300 ? v : 0)) };
  prefixInvariant("fading volume", fade, Array.from({ length: 118 }, (_, k) => 20 + k * 5));
  const frame = STRATEGY_INDICATORS.xs_frame.compute(fade, defaults("xs_frame"));
  assert.ok(frame.prevVah.slice(0, 300).some(Number.isFinite), "early frame levels survive later bars without volume");
  const zones = STRATEGY_INDICATORS.xs_zones.compute(fade, {});
  assert.ok(zones.supportTest.slice(0, 300).some((v) => v === 1) || zones.resistanceTest.slice(0, 300).some((v) => v === 1), "zone tests with volume factors early");
  // Volume that starts late: nothing volume-based before the threshold is met, and nothing is filled in afterwards.
  const late = { ...cut(INTRADAY, 400), volume: cut(INTRADAY, 400).volume.map((v, i) => (i < 60 ? 0 : v)) };
  prefixInvariant("late volume", late, Array.from({ length: 76 }, (_, k) => 20 + k * 5));
  const eff = STRATEGY_INDICATORS.xs_effort.compute(late, defaults("xs_effort"));
  assert.ok(eff.efficiency.slice(0, 60).every((v) => Number.isNaN(v)), "no effort values before volume exists");
});

test("XFrame acceptance is an event per period, so consecutive accepted periods each signal", () => {
  // Synthetic: four six-bar sessions, each entirely above the one before (open and every close beyond its VAH).
  const b: StrategyBars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  for (let s = 0; s < 4; s++) {
    const t0 = Date.UTC(2025, 0, 6 + s, 3, 45) / 1000, base = 1000 + s * 50;
    for (let k = 0; k < 6; k++) {
      const c = base + k * 2;
      b.time.push(t0 + k * 300); b.open.push(c - 1); b.high.push(c + 1); b.low.push(c - 2); b.close.push(c); b.volume.push(1e5);
    }
  }
  const f = STRATEGY_INDICATORS.xs_frame.compute(b, { acceptBars: 1 });
  for (const s of [1, 2, 3]) {
    const ev = f.acceptUp.slice(s * 6, s * 6 + 6);
    assert.equal(ev.filter((v) => v === 1).length, 1, `session ${s} has exactly one acceptance event`);
  }
  assert.equal(f.acceptAbove[11], 1); assert.equal(f.acceptAbove[12], 1); // the state stays on across the boundary
  const r = resolveStrategy(STRATEGY_BY_ID["xs-frame-acceptance"], { acceptBars: 1, hold: 1 });
  assert.ok(r.ok);
  const run = runStrategy(r.value, b, { intraday: true });
  assert.equal(run.status, "ok");
  if (run.status === "ok") assert.ok(run.trades.length + (run.open ? 1 : 0) >= 2, `entries in more than one session (${run.trades.length} trades)`);
});

test("no invented values: unsupported timeframes and missing volume give NaN, never a filled value", () => {
  assert.equal(spacing(INTRADAY.time), "intraday");
  assert.equal(spacing(DAILY.time), "daily");
  const weekly = series("weekly", 200);
  assert.equal(spacing(weekly.time), "other");
  for (const id of ["xs_frame", "xs_zones", "xs_vzones"]) {
    const out = STRATEGY_INDICATORS[id].compute(weekly, defaults(id));
    for (const o of ["lo", "hi", "prevVah", "prevPoc", "openLoc", "score", "clusters"]) if (out[o]) assert.ok(out[o].every((v) => Number.isNaN(v)), `${id}.${o} on weekly bars`);
  }
  const noVol = series("daily", 300, 7, false);
  for (const id of ["xs_frame", "xs_reversal", "xs_radar", "xs_effort", "xs_vzones"]) {
    const out = STRATEGY_INDICATORS[id].compute(noVol, defaults(id));
    for (const o of STRATEGY_INDICATORS[id].outputs) assert.ok(out[o].every((v) => !Number.isFinite(v) || v === 0) && !out[o].some((v) => v === 1), `${id}.${o} without volume`);
  }
  // The engine refuses volume-based study strategies when the chart has no volume, instead of running them on zeros.
  for (const s of STUDY_STRATEGIES.filter((x) => x.id !== "xs-smart-zone-bounce")) {
    const r = resolveStrategy(s);
    assert.ok(r.ok);
    const run = runStrategy(r.value, noVol, { intraday: false });
    assert.equal(run.status, "unavailable", s.id);
  }
});

test("six advanced-study strategies sit in the main registry, resolve, and read the study operands", () => {
  assert.equal(STUDY_STRATEGIES.length, 6);
  for (const s of STUDY_STRATEGIES) {
    assert.equal(s.category, "Advanced Studies");
    assert.equal(STRATEGY_BY_ID[s.id], s);
    assert.ok(STRATEGIES.includes(s));
    const r = resolveStrategy(s);
    assert.ok(r.ok, s.id);
    assert.ok(JSON.stringify([s.entryLong, s.entryShort]).match(/"id":"xs_[a-z]+"/), `${s.id} enters on a study operand`);
    assert.ok(!r.value.intradayOnly, `${s.id} runs on intraday and daily bars`);
  }
  // Each study is used by exactly one strategy (no presets of the same rule set).
  const used = STUDY_STRATEGIES.map((s) => [...new Set(JSON.stringify([s.entryLong, s.entryShort]).match(/xs_[a-z]+/g))].join());
  assert.deepEqual(used.sort(), [...STUDY_INDICATOR_IDS].sort());
});

test("study strategies trade on both timeframes, and earlier trades never change when later bars are added or altered", () => {
  for (const [name, b, intraday] of [["intraday", INTRADAY, true], ["daily", DAILY, false]] as const) {
    let total = 0;
    for (const s of STUDY_STRATEGIES) {
      const r = resolveStrategy(s, s.id === "xs-reversal-confirmed" ? { minGroups: 1 } : {});
      assert.ok(r.ok);
      const full = runStrategy(r.value, b, { intraday });
      assert.equal(full.status, "ok");
      if (full.status !== "ok") continue;
      total += full.trades.length;
      const m = Math.floor(b.close.length * 0.6);
      const altered = { ...b, close: b.close.map((c, i) => (i >= m ? c * 1.3 : c)), high: b.high.map((h, i) => (i >= m ? h * 1.3 : h)), open: b.open.map((o, i) => (i >= m ? o * 1.3 : o)), low: b.low.map((l, i) => (i >= m ? l * 1.3 : l)), volume: b.volume.map((v, i) => (i >= m ? v * 7 : v)) };
      for (const variant of [cut(b, m), altered]) {
        const x = runStrategy(r.value, variant, { intraday });
        assert.equal(x.status, "ok");
        if (x.status !== "ok") continue;
        const before = (ts: { exitIndex: number }[]): string => JSON.stringify(ts.filter((t) => t.exitIndex < m - 1));
        assert.equal(before(x.trades), before(full.trades), `${name} ${s.id}: trades closed before bar ${m - 1}`);
      }
    }
    assert.ok(total >= 20, `${name}: ${total} trades across the six strategies`);
  }
});

test("protective levels come from the study at the signal bar", () => {
  const s = STRATEGY_BY_ID["xs-reversal-confirmed"], r = resolveStrategy(s, { minGroups: 1 });
  assert.ok(r.ok);
  const run = runStrategy(r.value, INTRADAY, { intraday: true });
  assert.ok(run.status === "ok" && run.trades.length > 0);
  if (run.status !== "ok") return;
  const ext = seriesSource(INTRADAY).indicator("xs_reversal", "extreme", { window: 3, minGroups: 1, confirmBars: 5 })!;
  for (const t of run.trades) {
    assert.equal(t.stop, ext[t.entryIndex - 1], "stop = formation extreme published at the confirming (signal) bar");
    assert.ok(t.side === "long" ? t.stop! < t.entryPrice : t.stop! > t.entryPrice);
  }
  const z = resolveStrategy(STRATEGY_BY_ID["xs-smart-zone-bounce"]);
  assert.ok(z.ok);
  const zr = runStrategy(z.value, DAILY, { intraday: false });
  assert.ok(zr.status === "ok" && zr.trades.length > 0);
  if (zr.status !== "ok") return;
  const src = seriesSource(DAILY), lo = src.indicator("xs_zones", "lo", {})!, hi = src.indicator("xs_zones", "hi", {})!;
  for (const t of zr.trades) assert.equal(t.stop, t.side === "long" ? lo[t.entryIndex - 1] : hi[t.entryIndex - 1]);
});

test("the chart menu states the real number of chart strategies", async () => {
  const { TOP_MENUS } = await import("../lib/xchart-pro/workspace.ts");
  const entry = JSON.stringify(TOP_MENUS).match(/Technical strategy library on the chart \((\d+) strategies\)/);
  assert.ok(entry, "menu entry present");
  assert.equal(Number(entry![1]), STRATEGIES.length);
  // 66 chart strategies before B.69 plus six; the register total (79) also counts the six B.47 order-flow strategies, which run from Footprint.
  assert.equal(STRATEGIES.length, 72);
});
