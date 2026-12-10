import { test } from "node:test";
import assert from "node:assert/strict";
import { ALGO_EXAMPLES } from "../lib/algo-examples.ts";
import { PORTED, STRATEGIES, STRATEGY_BY_ID } from "../lib/xchart-pro/strategy/registry.ts";
import { resolveStrategy, STRATEGY_CATEGORIES, type StrategySpec, type TCondition } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy, strategyStats, type Trade } from "../lib/xchart-pro/strategy/engine.ts";
import { sessionRange, STRATEGY_INDICATORS, type StrategyBars } from "../lib/xchart-pro/strategy/indicators.ts";

// mulberry32: a PRNG without short periods (an LCG's low bits repeat and produce periodic series).
const prng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const DAY = 86400, T0 = 1767225600;
function walk(n: number, seed = 1, intraday = false): StrategyBars {
  const r = prng(seed), b: StrategyBars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p; p = Math.max(1, p * (1 + (r() - 0.5) * 0.03));
    b.time.push(intraday ? T0 + Math.floor(i / 75) * DAY + 13500 + (i % 75) * 300 : T0 + i * DAY);
    b.open.push(o); b.high.push(Math.max(o, p) * (1 + r() * 0.004)); b.low.push(Math.min(o, p) * (1 - r() * 0.004)); b.close.push(p); b.volume.push(1000 + r() * 1000);
  }
  return b;
}
/** Daily bars from [open, high, low, close] tuples. */
function bars(rows: [number, number, number, number][], t0 = T0, step = DAY): StrategyBars {
  return { time: rows.map((_, i) => t0 + i * step), open: rows.map((r) => r[0]), high: rows.map((r) => r[1]), low: rows.map((r) => r[2]), close: rows.map((r) => r[3]), volume: rows.map(() => 1000) };
}
const gt = (v: number): TCondition => ({ op: "gt", left: { kind: "field", field: "close" }, right: { kind: "const", value: v } });
const lt = (v: number): TCondition => ({ op: "lt", left: { kind: "field", field: "close" }, right: { kind: "const", value: v } });
const spec = (o: Partial<StrategySpec>): StrategySpec => ({ id: "t", name: "Test", version: 1, category: "User-defined", description: "", direction: "long", params: [], origin: "test", ...o });
function run(o: Partial<StrategySpec>, b: StrategyBars, cost = 0, slip = 0, intraday = false) {
  const r = resolveStrategy(spec(o));
  assert.ok(r.ok, JSON.stringify(!r.ok && r.errors));
  const res = runStrategy(r.value, b, { intraday, costPct: cost, slippagePct: slip });
  assert.equal(res.status, "ok");
  return res as Extract<typeof res, { status: "ok" }>;
}

test("registry: four ported strategies, unique ids, valid categories, all resolve with defaults", () => {
  assert.equal(PORTED.length, 4);
  assert.equal(new Set(STRATEGIES.map((s) => s.id)).size, STRATEGIES.length);
  const exampleIds = new Set(ALGO_EXAMPLES.map((e) => e.id));
  for (const s of PORTED) {
    assert.ok(STRATEGY_CATEGORIES.includes(s.category));
    const r = resolveStrategy(s);
    assert.ok(r.ok, `${s.id}: ${JSON.stringify(!r.ok && r.errors)}`);
    const src = /\(([a-z-]+)\)$/.exec(s.origin)?.[1];
    assert.ok(src && exampleIds.has(src), `${s.id} origin names an existing example`);
  }
  assert.equal(STRATEGY_CATEGORIES.length, 26);
});

test("spec validation rejects code fields, unknown references, bad bounds and unsafe rules", () => {
  const bad = (o: Record<string, unknown>, re: RegExp) => { const r = resolveStrategy({ ...spec({ entryLong: gt(1) }), ...o } as StrategySpec); assert.ok(!r.ok); assert.match(r.errors.join("; "), re); };
  bad({ code: "process.exit()" }, /unknown field code/);
  bad({ entryLong: { op: "gt", left: { kind: "const", value: { param: "nope" } }, right: { kind: "const", value: 1 } } }, /unknown parameter reference/);
  bad({ entryLong: { op: "gt", left: { kind: "indicator", id: "eval" }, right: { kind: "const", value: 1 } } }, /unknown indicator/);
  bad({ entryLong: { op: "gt", left: { kind: "indicator", id: "ema", output: "x" }, right: { kind: "const", value: 1 } } }, /no output x/);
  bad({ entryLong: { op: "gt", left: { kind: "indicator", id: "ema", params: { length: 0 } }, right: { kind: "const", value: 1 } } }, /ema.length/);
  bad({ entryLong: { op: "gt", left: { kind: "field", field: "close", offset: 501 }, right: { kind: "const", value: 1 } } }, /offset/);
  bad({ entryLong: undefined }, /at least one entry rule/);
  bad({ direction: "short" }, /at least one entry rule/);
  bad({ target: { kind: "rMultiple", value: 2 } }, /needs a stop/);
  bad({ squareOff: "25:00" }, /squareOff/);
  bad({ params: [{ key: "a", label: "A", default: 5, min: 6, max: 9, integer: true }] }, /min ≤ default ≤ max/);
  const deep: TCondition = Array.from({ length: 10 }).reduce<TCondition>((c) => ({ op: "not", arg: c }), gt(1));
  bad({ entryLong: deep }, /too deep/);
  const p = resolveStrategy(STRATEGY_BY_ID["ema-cross"], { fast: 1 });
  assert.ok(!p.ok && /Fast EMA/.test(p.errors.join()));
  const q = resolveStrategy(STRATEGY_BY_ID["ema-cross"], { fast: 5, slow: 30 });
  assert.ok(q.ok && q.value.params.fast === 5 && JSON.stringify(q.value.rules.entryLong).includes('"length":5'));
});

test("fills: signal at close, entry at next open; percent stop and target; costs on both sides", () => {
  // bar0 close 101 > 100 → enter at bar1 open 102; stop 2% = 99.96, target 3% = 105.06; bar2 high 106 → target.
  const b = bars([[100, 101, 99, 101], [102, 103, 101, 102.5], [103, 106, 102, 105], [105, 105, 104, 104]]);
  const r = run({ entryLong: gt(100), stop: { kind: "percent", value: 2 }, target: { kind: "percent", value: 3 } }, b, 0.05);
  const t = r.trades[0];
  assert.equal(t.entryIndex, 1); assert.equal(t.entryPrice, 102); assert.equal(t.exitIndex, 2); assert.equal(t.exitReason, "target");
  assert.equal(t.exitPrice, 105.06); assert.equal(t.grossPct, 3); assert.equal(t.netPct, 2.9);
  assert.equal(t.r, 1.5);
});

test("stops: intrabar stop, gap through the stop fills at the open, stop first when both levels are hit", () => {
  const stopOnly = run({ entryLong: gt(100), stop: { kind: "percent", value: 2 } }, bars([[100, 101, 99, 101], [100, 101, 99.5, 100], [100, 100.5, 97, 98]]), 0, 0.1);
  assert.equal(stopOnly.trades[0].exitReason, "stop");
  assert.ok(Math.abs(stopOnly.trades[0].exitPrice - 100.1 * 0.98 * 0.999) < 1e-3);
  const gap = run({ entryLong: gt(100), stop: { kind: "percent", value: 2 } }, bars([[100, 101, 99, 101], [100, 101, 99.5, 100], [95, 96, 94, 95]]));
  assert.equal(gap.trades[0].exitReason, "stop-gap"); assert.equal(gap.trades[0].exitPrice, 95);
  const both = run({ entryLong: gt(100), stop: { kind: "percent", value: 2 }, target: { kind: "percent", value: 2 } }, bars([[100, 101, 99, 101], [100, 100.5, 99.5, 100], [100, 103, 97, 100]]));
  assert.equal(both.trades[0].exitReason, "stop");
  const breached = run({ entryLong: gt(100), stop: { kind: "level", long: { id: "lowest_low", params: { length: 1 } } } }, bars([[100, 101, 99, 101], [98, 99, 97, 98]]));
  assert.equal(breached.trades.length, 0); assert.deepEqual(breached.skippedEntries, { "stop already breached at the fill": 1 });
});

test("exits: signal exit at next open, time exit at the close, reverse, short side", () => {
  const sig = run({ entryLong: gt(100), exitLong: lt(100) }, bars([[100, 101, 99, 101], [101, 102, 100, 101], [101, 101, 98, 99], [98, 99, 97, 98]]));
  assert.equal(sig.trades[0].exitIndex, 3); assert.equal(sig.trades[0].exitPrice, 98); assert.equal(sig.trades[0].exitReason, "signal");
  const time = run({ entryLong: gt(100), timeExitBars: 2 }, bars([[100, 101, 99, 101], [101, 102, 100, 101.5], [101, 103, 100, 102], [102, 103, 101, 102]]));
  assert.equal(time.trades[0].exitIndex, 2); assert.equal(time.trades[0].exitPrice, 102); assert.equal(time.trades[0].exitReason, "time");
  const rev = run({ direction: "both", entryLong: gt(100), entryShort: lt(100) }, bars([[100, 101, 99, 101], [101, 102, 100, 101], [101, 101, 98, 99], [98, 99, 96, 97], [97, 98, 96, 97]]));
  assert.equal(rev.trades[0].exitReason, "reverse"); assert.equal(rev.open?.side, "short"); assert.equal(rev.open?.entryPrice, 98);
  assert.equal(rev.open?.markPct, 1.02);
});

test("trailing stop only tightens and applies from the next bar", () => {
  // trail = lowest low of the last 1 bar: rises with the bars, then the drop to 100.5 exits at the trailed level 101.
  const b = bars([[100, 101, 99, 101], [101, 102, 100, 101.8], [102, 103, 101, 102.5], [102.5, 102.6, 100.5, 101]]);
  const r = run({ entryLong: gt(100), trail: { long: { id: "lowest_low", params: { length: 1 } } } }, b);
  assert.equal(r.trades[0].exitReason, "stop"); assert.equal(r.trades[0].exitIndex, 3); assert.equal(r.trades[0].exitPrice, 101);
});

test("intraday: opening range is causal; square-off and no carry into the next session", () => {
  const b = walk(150, 3, true);
  const rg = sessionRange(b, 15);
  // 5-minute bars: 09:15, 09:20, 09:25 form the range; it is published at the 09:25 bar (index 2), NaN before.
  assert.ok(Number.isNaN(rg.high[1]) && Number.isFinite(rg.high[2]));
  assert.equal(rg.high[2], Math.max(...b.high.slice(0, 3))); assert.equal(rg.high[70], rg.high[2]);
  assert.ok(Number.isNaN(rg.high[76]) && Number.isFinite(rg.high[77]));
  const r = run({ entryLong: gt(0), squareOff: "15:15" }, b, 0, 0, true);
  for (const t of r.trades) { assert.equal(Math.floor((t.entryTime + 19800) / DAY), Math.floor((t.exitTime + 19800) / DAY)); assert.ok(["square-off", "session-end"].includes(t.exitReason)); }
  assert.ok(r.trades.length >= 1);
  const orb = resolveStrategy(STRATEGY_BY_ID["opening-range-breakout"]);
  assert.ok(orb.ok);
  const daily = runStrategy(orb.value, walk(300), { intraday: false });
  assert.equal(daily.status, "unavailable");
});

test("missing data is reported as unavailable, never as a false signal", () => {
  const s = resolveStrategy(spec({ entryLong: { op: "gt", left: { kind: "field", field: "volume" }, right: { kind: "indicator", id: "vol_sma" } } }));
  assert.ok(s.ok);
  assert.deepEqual(s.value.needs.sort(), ["ohlcv", "volume"]);
  const b = walk(100); b.volume = b.volume.map(() => 0);
  const r = runStrategy(s.value, b, { intraday: false });
  assert.equal(r.status, "unavailable");
  assert.deepEqual(r.status === "unavailable" && r.missing, ["volume"]);
});

test("no look-ahead: closed trades on a prefix are unchanged when later bars are appended or altered", () => {
  for (const s of PORTED) {
    const r = resolveStrategy(s);
    assert.ok(r.ok);
    const intraday = r.value.intradayOnly, full = walk(1500, 11, intraday);
    for (const cut of [400, 777, 1200]) {
      const prefix: StrategyBars = { time: full.time.slice(0, cut), open: full.open.slice(0, cut), high: full.high.slice(0, cut), low: full.low.slice(0, cut), close: full.close.slice(0, cut), volume: full.volume.slice(0, cut) };
      const altered = walk(1500, 99, intraday);
      const mixed: StrategyBars = { time: full.time, open: [...prefix.open, ...altered.open.slice(cut)], high: [...prefix.high, ...altered.high.slice(cut)], low: [...prefix.low, ...altered.low.slice(cut)], close: [...prefix.close, ...altered.close.slice(cut)], volume: [...prefix.volume, ...altered.volume.slice(cut)] };
      const a = runStrategy(r.value, prefix, { intraday }), b = runStrategy(r.value, full, { intraday }), c = runStrategy(r.value, mixed, { intraday });
      assert.ok(a.status === "ok" && b.status === "ok" && c.status === "ok");
      const closed = (x: Trade[]) => x.filter((t) => t.exitIndex < cut);
      assert.deepEqual(closed(b.trades), a.trades, `${s.id} cut ${cut}`);
      assert.deepEqual(closed(c.trades), a.trades, `${s.id} cut ${cut} altered future`);
    }
  }
});

test("stats: compounding, drawdown, profit factor and Wilson interval", () => {
  const t = (netPct: number, i: number): Trade => ({ side: "long", entryIndex: i, entryTime: i, entryPrice: 100, exitIndex: i + 1, exitTime: i + 1, exitPrice: 100, exitReason: "signal", barsHeld: 2, grossPct: netPct, netPct, r: null, stop: null, target: null });
  const b = walk(20);
  const s = strategyStats([t(10, 0), t(-20, 2), t(10, 4)], b, 0);
  assert.equal(s.trades, 3); assert.equal(s.wins, 2); assert.equal(s.winRatePct, 66.67);
  assert.equal(s.totalReturnPct, -3.2); assert.equal(s.maxDrawdownPct, 20); assert.equal(s.profitFactor, 1);
  assert.equal(s.exposurePct, 30); assert.equal(s.medianNetPct, 10);
  assert.ok(s.winRateCi && s.winRateCi[0] < 66.67 && s.winRateCi[1] > 66.67);
  assert.equal(strategyStats([], b, null).winRatePct, null);
});

test("every strategy indicator is causal (prefix values equal full-series values)", () => {
  const full = walk(600, 5, true);
  for (const def of Object.values(STRATEGY_INDICATORS)) {
    const p = Object.fromEntries(def.params.map((x) => [x.key, x.default]));
    const a = def.compute(full, p);
    const cut = 333;
    const pre = def.compute({ time: full.time.slice(0, cut), open: full.open.slice(0, cut), high: full.high.slice(0, cut), low: full.low.slice(0, cut), close: full.close.slice(0, cut), volume: full.volume.slice(0, cut) }, p);
    for (const o of def.outputs) for (let i = 0; i < cut; i++) {
      const x = a[o][i], y = pre[o][i];
      assert.ok((Number.isNaN(x) && Number.isNaN(y)) || Math.abs(x - y) < 1e-9, `${def.id}.${o}[${i}]`);
    }
  }
});

test("performance: each ported strategy runs 5000 bars well under a second", () => {
  for (const s of PORTED) {
    const r = resolveStrategy(s);
    assert.ok(r.ok);
    const res = runStrategy(r.value, walk(5000, 7, r.value.intradayOnly), { intraday: r.value.intradayOnly });
    assert.equal(res.status, "ok");
    assert.ok(res.status === "ok" && res.ms < 1000, `${s.id} ${res.status === "ok" && res.ms}ms`);
  }
});
