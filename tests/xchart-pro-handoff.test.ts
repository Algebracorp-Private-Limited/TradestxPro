import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { groupNode, leafNode, validateConsensus, type ConsensusSpec, type DataContext, type Leaf } from "../lib/xchart-pro/consensus/spec.ts";
import { evaluateConsensus } from "../lib/xchart-pro/consensus/evaluate.ts";
import { CONSENSUS_TEMPLATES } from "../lib/xchart-pro/consensus/builder.ts";
import { SIGNAL_RULES } from "../lib/xchart-pro/signals/registry.ts";
import { evaluateSignals } from "../lib/xchart-pro/signals/evaluate.ts";
import { AUTO_PATTERN_TYPES } from "../lib/xchart-pro/patterns/autodraw.ts";
import { HANDOFF_TARGETS, TARGET_LABEL, serverPatternReason, sourceLabel, sourceSpec, validateSource, type HandoffSource } from "../lib/xchart-pro/handoff/source.ts";
import { DEFAULT_COSTS, DEFAULT_EXITS, EXIT_PARAMS, HANDOFF_ASSUMPTIONS, backtestSource, optimiseSource, orderSeries } from "../lib/xchart-pro/handoff/backtest.ts";
import { consensusToStrategy } from "../lib/xchart-pro/handoff/strategy.ts";
import { barDetections, eodBars, evaluateOnBars, isoDay, offChartReason } from "../lib/xchart-pro/handoff/series.ts";
import { paperTicket } from "../lib/xchart-pro/handoff/paper.ts";
import { resolveStrategy } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy } from "../lib/xchart-pro/strategy/engine.ts";
import { checkUserStrategy } from "../lib/xchart-pro/strategy/builder.ts";

const D = 86_400, T0 = Date.parse("2024-01-01T00:00:00Z") / 1000;
type B = { t: number; o: number; h: number; l: number; c: number; v: number };
function walk(n: number, seed = 11, vol = true): B[] {
  let s = seed;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const out: B[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p;
    p *= 1 + (r() - 0.5) * 0.04 + Math.sin(i / 17) * 0.004;
    out.push({ t: T0 + i * D, o, h: Math.max(o, p) * (1 + r() * 0.006), l: Math.min(o, p) * (1 - r() * 0.006), c: p, v: vol ? 1000 + r() * 9000 * (i % 23 === 0 ? 5 : 1) : 0 });
  }
  return out;
}
const sb = (bars: B[]) => ({ time: bars.map((b) => b.t), open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c), volume: bars.map((b) => b.v) });
const DATA: DataContext = { have: new Set(["ohlcv", "volume"]), intraday: false, patterns: () => null };
const run = (spec: ConsensusSpec, bars: B[]) => evaluateConsensus(spec, { bars, completed: bars.length, barSec: D, oi: null, data: DATA, patterns: null });
const close = { kind: "field" as const, field: "close" as const };
const ema = (length: number) => ({ kind: "indicator" as const, id: "ema", output: "value", params: { length } });
const cross = (dir: "crossesAbove" | "crossesBelow"): Leaf => ({ kind: "compare", op: dir, left: ema(10), right: ema(30) });
const spec = (rules: ConsensusSpec["rules"], o: Partial<ConsensusSpec> = {}): ConsensusSpec => ({ id: "t", name: "T", version: 1, revision: 1, description: "", enabled: true, confirmBars: 1, cooldownBars: 0, session: null, rules, ...o });
const emaCross = spec({ buy: groupNode("b0", "all", [leafNode(cross("crossesAbove"), "b1")]), sell: groupNode("s0", "all", [leafNode(cross("crossesBelow"), "s1")]) });

test("targets: the eight destinations of the addendum, each labelled", () => {
  assert.deepEqual([...HANDOFF_TARGETS], ["builder", "backtest", "optimizer", "scan", "replay", "paper", "alerts", "archive"]);
  assert.deepEqual(Object.values(TARGET_LABEL), ["XStrategy Builder", "XBacktest", "XOptimizer", "MarketScan", "XReplay", "Paper Trading", "Alert Monitoring", "Research Archive"]);
});

test("sources: strict validation, every signal rule and every directional pattern becomes a valid consensus rule", () => {
  assert.deepEqual(validateSource({ kind: "signal", ruleId: SIGNAL_RULES[0].id }), []);
  assert.match(validateSource({ kind: "signal", ruleId: "nope" }).join(), /unknown signal rule/);
  assert.match(validateSource({ kind: "signal", ruleId: SIGNAL_RULES[0].id, code: "x" }).join(), /unknown key code/);
  assert.match(validateSource({ kind: "script", body: "alert(1)" }).join(), /kind must be/);
  assert.match(validateSource({ kind: "consensus", spec: { ...emaCross, script: "x" } }).join(), /unknown field script/);
  for (const r of SIGNAL_RULES) {
    const s = sourceSpec({ kind: "signal", ruleId: r.id });
    assert.deepEqual(validateConsensus(s), [], r.id);
    assert.ok(s.rules.buy && s.rules.sell && !s.rules.shortEntry, `${r.id}: BUY and SELL only, never a short entry`);
  }
  for (const t of AUTO_PATTERN_TYPES) {
    const src = { kind: "pattern" as const, typeId: t.id, confirmedOnly: true };
    if (t.bias === "indecision") { assert.match(validateSource(src).join(), /no direction/); continue; }
    assert.deepEqual(validateSource(src), [], t.id);
    const s = sourceSpec(src);
    assert.deepEqual(validateConsensus(s), [], t.id);
    assert.equal(!!s.rules.buy, t.bias !== "bearish", t.id);
    assert.equal(!!s.rules.sell, t.bias !== "bullish", t.id);
  }
  for (const t of CONSENSUS_TEMPLATES) assert.deepEqual(validateSource({ kind: "consensus", spec: t.make(new Set()) }), [], t.id);
  assert.match(sourceLabel({ kind: "consensus", spec: emaCross }), /Consensus · T \(rev 1\)/);
});

test("directionless patterns: neutral custom patterns, like indecision types, make no BUY or SELL source", async () => {
  const { patternBias } = await import("../lib/xchart-pro/handoff/source.ts");
  assert.equal(patternBias("custom:abc", "neutral"), "indecision");
  assert.equal(patternBias("custom:abc", "bullish"), "bullish");
  assert.equal(patternBias("custom:abc", "bearish"), "bearish");
  const spec = sourceSpec({ kind: "pattern", typeId: "custom:abc", confirmedOnly: false }, "neutral");
  assert.equal(spec.rules.buy, undefined);
  assert.equal(spec.rules.sell, undefined);
  const term = readFileSync(join(import.meta.dirname, "../components/chart/chart-terminal.tsx"), "utf8");
  assert.match(term, /userPatterns\.list\.filter\(\(x\) => x\.bias !== "neutral"\)\.map\(customType\)/, "neutral custom patterns are not offered");
});

test("explicit selection: a disabled consensus rule is still evaluated; the chart run waits for the selected series", () => {
  const off = { ...emaCross, enabled: false };
  const sp = sourceSpec({ kind: "consensus", spec: off });
  assert.equal(sp.enabled, true, "enabled only controls chart markers");
  const bars = walk(300);
  assert.deepEqual(run(sp, bars).events.map((e) => e.index), run(emaCross, bars).events.map((e) => e.index));
  const term = readFileSync(join(import.meta.dirname, "../components/chart/chart-terminal.tsx"), "utf8");
  assert.match(term, /const hoReady = chartReady && loaded\.key === `\$\{symbol\}\|\$\{tf\}`;/);
  assert.match(term, /hoSpec && hoReady \? \[hoSpec\] : \[\]/);
  assert.match(term, /run=\{hoReady \? handoff\.runs\[0\] \?\? null : null\}/);
});

test("a signal source produces exactly the signal evaluator's confirmed signals, at their bar close", () => {
  const bars = walk(400);
  for (const id of ["macd.signal_cross", "rsi.level_exit", "supertrend.flip"]) {
    const r = SIGNAL_RULES.find((x) => x.id === id)!;
    const sig = evaluateSignals(r, bars, { completed: bars.length, intraday: false, barSeconds: D, suppressDuplicates: false, cooldownBars: 0 });
    assert.equal(sig.status, "ok");
    const res = run(sourceSpec({ kind: "signal", ruleId: id }), bars);
    // A run of consecutive same-direction signals is one consensus report (it reports when the rule starts holding).
    const starts = (dir: string) => sig.status === "ok" ? sig.value.signals.filter((s) => s.status === "confirmed" && s.direction === dir).map((s) => s.index).filter((i, k, a) => k === 0 || a[k - 1] !== i - 1) : [];
    assert.ok(starts("bullish").length > 0 && starts("bearish").length > 0, `${id}: the sample has signals`);
    assert.deepEqual(res.events.filter((e) => e.outcome === "buy").map((e) => e.index), starts("bullish"), id);
    assert.deepEqual(res.events.filter((e) => e.outcome === "sell").map((e) => e.index), starts("bearish"), id);
    for (const e of res.events) assert.equal(e.confirmedAt, bars[e.index].t + D, "known at the close of its bar");
  }
});

test("a chart signal whose configuration differs from the source is named, never presented as the chart's signal", async () => {
  const { signalConfigDiff } = await import("../lib/xchart-pro/handoff/source.ts");
  const plain = { cooldownBars: 0, suppressDuplicates: false };
  assert.deepEqual(signalConfigDiff("ema.price_cross", {}, plain), []);
  assert.deepEqual(signalConfigDiff("ema.price_cross", { length: 20 }, plain), [], "default values are the same signal");
  assert.deepEqual(signalConfigDiff("ema.price_cross", { length: 50 }, plain), ["Length 50 (source: 20)"]);
  assert.deepEqual(signalConfigDiff("ema.price_cross", {}, { cooldownBars: 3, suppressDuplicates: true }), ["cooldown 3 bars", "repeated same-direction signals hidden"]);
  // The chart evaluates the same rule with length 50: different events, which is why the difference is shown.
  const bars = walk(400), r = SIGNAL_RULES.find((x) => x.id === "ema.price_cross")!;
  const a = evaluateSignals(r, bars, { completed: bars.length, intraday: false, barSeconds: D, suppressDuplicates: false, cooldownBars: 0, params: { length: 50 } });
  const b = evaluateSignals(r, bars, { completed: bars.length, intraday: false, barSeconds: D, suppressDuplicates: false, cooldownBars: 0 });
  assert.ok(a.status === "ok" && b.status === "ok" && JSON.stringify(a.value.signals.map((x) => x.index)) !== JSON.stringify(b.value.signals.map((x) => x.index)));
});

test("backtest: entries fill at the open after the detection bar, on the existing engine with costs and slippage", () => {
  const bars = walk(500);
  const rc = run(emaCross, bars);
  const x = { ...DEFAULT_EXITS, stop: { kind: "none" as const }, target: { kind: "none" as const }, timeExitBars: null };
  const r = backtestSource("EMA cross", rc, sb(bars), x, DEFAULT_COSTS);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const buys = rc.events.filter((e) => e.outcome === "buy").map((e) => e.index);
  assert.ok(r.run.trades.length >= 3);
  for (const t of r.run.trades) {
    assert.ok(buys.includes(t.entryIndex - 1), "entry is the bar after a BUY detection");
    assert.equal(t.entryPrice, +(bars[t.entryIndex].o * (1 + DEFAULT_COSTS.slippagePct / 100)).toFixed(4), "next open plus slippage");
    assert.equal(t.side, "long");
    assert.equal(t.netPct, +(t.grossPct - 2 * DEFAULT_COSTS.costPct).toFixed(4), "costs on both sides");
  }
  // Same trades as the equivalent library-style strategy run directly on the engine (the source path adds no engine).
  const direct = resolveStrategy({ id: "x", name: "x", version: 1, category: "Moving Average", description: "", direction: "long", params: [], origin: "test",
    entryLong: { op: "crossesAbove", left: ema(10), right: ema(30) }, exitLong: { op: "crossesBelow", left: ema(10), right: ema(30) } });
  assert.ok(direct.ok);
  if (!direct.ok) return;
  const d = runStrategy(direct.value, sb(bars), { intraday: false });
  assert.equal(d.status, "ok");
  if (d.status === "ok") assert.deepEqual(r.run.trades.map((t) => [t.entryIndex, t.exitIndex, t.netPct]), d.trades.map((t) => [t.entryIndex, t.exitIndex, t.netPct]));
  for (const a of HANDOFF_ASSUMPTIONS) assert.ok(r.assumptions.includes(a));
  assert.doesNotMatch(JSON.stringify(r.assumptions), /probabilit(y|ies) of profit|guarantee/i);
});

test("backtest: SELL never opens a short; shorts only when explicitly simulated from a Short entry rule", () => {
  const bars = walk(500);
  const r = backtestSource("s", run(emaCross, bars), sb(bars));
  assert.ok(r.status === "ok" && r.run.trades.every((t) => t.side === "long"));
  const withShort = spec({ ...emaCross.rules, shortEntry: groupNode("x0", "all", [leafNode(cross("crossesBelow"), "x1")]), shortExit: groupNode("y0", "all", [leafNode(cross("crossesAbove"), "y1")]) });
  const off = backtestSource("s", run(withShort, bars), sb(bars));
  assert.ok(off.status === "ok" && off.run.trades.every((t) => t.side === "long"));
  const on = backtestSource("s", run(withShort, bars), sb(bars), { ...DEFAULT_EXITS, simulateShorts: true });
  assert.ok(on.status === "ok" && on.run.trades.some((t) => t.side === "short"));
});

test("backtest: no look-ahead — appending bars never changes trades closed before them", () => {
  const all = walk(600);
  const full = backtestSource("s", run(emaCross, all), sb(all));
  assert.equal(full.status, "ok");
  for (const k of [250, 380, 520]) {
    const cut = all.slice(0, k);
    const part = backtestSource("s", run(emaCross, cut), sb(cut));
    assert.equal(part.status, "ok");
    if (full.status !== "ok" || part.status !== "ok") continue;
    // Trades that closed before the last bar of the prefix (one at the last bar may be a forced data-end close).
    const done = (ts: typeof part.run.trades) => ts.filter((t) => t.exitIndex < k - 1).map((t) => [t.entryIndex, t.exitIndex, t.netPct, t.exitReason]);
    assert.ok(done(part.run.trades).length >= 1, `prefix ${k} has trades`);
    assert.deepEqual(done(part.run.trades), done(full.run.trades.filter((t) => t.exitIndex < k - 1)), `prefix ${k}`);
  }
});

test("backtest: \"SELL closes a long\" governs SELL only; an explicit Long exit always closes", () => {
  const ev = (outcome: "buy" | "sell" | "longExit", index: number) => ({ outcome, rules: [outcome], index, time: index, confirmedAt: index + 1, referencePrice: 100 });
  const fake = { spec: emaCross, version: "t", completed: 6, states: new Array(6).fill("wait"), events: [ev("buy", 0), ev("longExit", 2), ev("sell", 4)], values: {}, unavailable: new Map(), suppressed: 0 } as unknown as Parameters<typeof orderSeries>[0];
  const off = orderSeries(fake, 6, { sellExits: false, simulateShorts: false }).series.exitLong;
  assert.deepEqual(off, [0, 0, 1, 0, 0, 0]);
  const on = orderSeries(fake, 6, { sellExits: true, simulateShorts: false }).series.exitLong;
  assert.deepEqual(on, [0, 0, 1, 0, 1, 0]);
});

test("backtest: unknown bars produce no orders and conflicts are counted, not traded", () => {
  const bars = walk(300);
  const both = spec({ buy: groupNode("b0", "all", [leafNode({ kind: "compare", op: "above", left: close, right: { kind: "const", value: 0 } }, "b1")]), sell: groupNode("s0", "all", [leafNode({ kind: "compare", op: "above", left: close, right: { kind: "const", value: 0 } }, "s1")]) });
  const rc = run(both, bars);
  const o = orderSeries(rc, bars.length, DEFAULT_EXITS);
  assert.ok(o.conflicts >= 1);
  assert.ok(o.series.entryLong.every((v) => v !== 1));
  const warm = run(spec({ buy: groupNode("b0", "all", [leafNode({ kind: "compare", op: "above", left: close, right: ema(200) }, "b1")]) }), bars);
  const s = orderSeries(warm, bars.length, DEFAULT_EXITS);
  assert.ok(Number.isNaN(s.series.entryLong[50]), "warm-up is unknown, not 0");
  assert.match(JSON.stringify(backtestSource("s", rc, sb(bars), { ...DEFAULT_EXITS, stop: { kind: "none" }, target: { kind: "rMultiple", value: 2 } })), /needs a stop/);
});

test("optimiser: ranges the exits of the source's fixed entries with the B.22 walk-forward and PBO analysis", () => {
  const bars = walk(700);
  const r = optimiseSource(run(emaCross, bars), sb(bars), [{ key: "stopPct", from: 1, to: 4, step: 1 }, { key: "timeBars", from: 5, to: 25, step: 10 }], { objective: "netReturn", minTrades: 3, folds: 4, cscvBlocks: 6 });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.combos, 12);
  assert.ok(r.result.walkForward.folds.length === 3);
  assert.match(r.result.notes.join(" "), /in-sample/);
  assert.match(JSON.stringify(optimiseSource(run(emaCross, bars), sb(bars), [{ key: "stopPct", from: 0, to: 4, step: 1 }], { objective: "netReturn", minTrades: 3, folds: 4, cscvBlocks: 6 })), /within/);
  assert.deepEqual(EXIT_PARAMS.map((p) => p.key), ["stopPct", "targetR", "timeBars"]);
});

test("strategy builder: exact translation of translatable rules, named reasons for the rest", () => {
  const t = consensusToStrategy(emaCross);
  assert.ok(t.ok);
  if (t.ok) {
    assert.ok(checkUserStrategy(t.spec).ok);
    assert.match(t.spec.id, /^u-/);
    assert.equal(t.spec.direction, "long");
    // Crossing conditions: the builder strategy and the source backtest make the same trades.
    const bars = walk(500);
    const r = resolveStrategy(t.spec);
    assert.ok(r.ok);
    const a = r.ok ? runStrategy(r.value, sb(bars), { intraday: false }) : null;
    const b = backtestSource("s", run(emaCross, bars), sb(bars));
    assert.ok(a?.status === "ok" && b.status === "ok");
    if (a?.status === "ok" && b.status === "ok") assert.deepEqual(a.trades.map((x) => [x.entryIndex, x.exitIndex, x.netPct]), b.run.trades.map((x) => [x.entryIndex, x.exitIndex, x.netPct]));
  }
  const sig = consensusToStrategy(sourceSpec({ kind: "signal", ruleId: "macd.signal_cross" }));
  assert.ok(!sig.ok && sig.reasons.some((x) => /indicator signal rule macd.signal_cross/.test(x)));
  const pat = consensusToStrategy(sourceSpec({ kind: "pattern", typeId: "liquidity:low-sweep", confirmedOnly: false }));
  assert.ok(!pat.ok && pat.reasons.some((x) => /pattern detection/.test(x)));
  const tm = consensusToStrategy(CONSENSUS_TEMPLATES[0].make(new Set()));
  assert.ok(!tm.ok && tm.reasons.some((x) => /minimum-count groups/.test(x)));
  const cool = consensusToStrategy({ ...emaCross, cooldownBars: 3 });
  assert.ok(!cool.ok && cool.reasons.some((x) => /cooldown/.test(x)));
  // NO TRADE blocks entries (same series and look-backs as the entry, so the translation is exact).
  const nt = consensusToStrategy(spec({ ...emaCross.rules, noTrade: groupNode("n0", "all", [leafNode({ kind: "compare", op: "crossesBelow", left: ema(10), right: ema(30) }, "n1")]) }));
  assert.ok(nt.ok && JSON.stringify(nt.spec.entryLong).includes("\"not\""));
  // Rising/falling uses an offset operand.
  const tr = consensusToStrategy(spec({ buy: groupNode("t0", "all", [leafNode({ kind: "trend", op: "rising", operand: ema(50), bars: 3 }, "t1")]) }));
  assert.ok(tr.ok && JSON.stringify(tr.spec.entryLong).includes("\"offset\":3"));
  // Conditions that become available on different bars are refused: BUY = SMA(200) > 90 OR close > 90 holds from bar 0
  // in the consensus (OR with a known true member) but the builder would wait for SMA(200).
  const sma = (length: number) => ({ kind: "indicator" as const, id: "sma", output: "value", params: { length } });
  const warm = consensusToStrategy(spec({ buy: groupNode("w0", "any", [leafNode({ kind: "compare", op: "above", left: sma(200), right: { kind: "const", value: 90 } }, "w1"), leafNode({ kind: "compare", op: "above", left: close, right: { kind: "const", value: 90 } }, "w2")]) }));
  assert.ok(!warm.ok && warm.reasons.some((x) => /available on different bars/.test(x)));
  const mixed = consensusToStrategy(spec({ ...emaCross.rules, noTrade: groupNode("n0", "all", [leafNode({ kind: "trend", op: "falling", operand: ema(50), bars: 3 }, "n1")]) }));
  assert.ok(!mixed.ok && mixed.reasons.some((x) => /available on different bars/.test(x)));
  // NOT on a root group is kept (BUY = NOT(close > EMA 50) is not translated as close > EMA 50).
  const neg = consensusToStrategy(spec({ buy: { ...groupNode("r0", "all", [leafNode({ kind: "compare", op: "above", left: { kind: "field", field: "close" }, right: ema(50) }, "r1")]), negate: true } }));
  assert.ok(neg.ok);
  if (neg.ok) {
    assert.equal(neg.spec.entryLong?.op, "not");
    const bars = walk(400), r = resolveStrategy(neg.spec);
    assert.ok(r.ok);
    const a = r.ok ? runStrategy(r.value, sb(bars), { intraday: false }) : null;
    const direct = run(spec({ buy: { ...groupNode("r0", "all", [leafNode({ kind: "compare", op: "above", left: { kind: "field", field: "close" }, right: ema(50) }, "r1")]), negate: true } }), bars);
    // The builder enters on the state, so its first entry is on or after the first BUY event's bar.
    assert.ok(a?.status === "ok" && direct.events.length > 0 && a.trades.length > 0 && a.trades[0].entryIndex >= direct.events[0].index + 1);
  }
  // Conflict and NO TRADE guards are kept: overlapping BUY (close > 90) and SELL (close > 80) on flat bars at 100 make
  // only a consensus conflict, so the builder strategy must not trade either.
  const gt = (v: number, id: string) => groupNode(id, "all", [leafNode({ kind: "compare", op: "above", left: close, right: { kind: "const", value: v } }, `${id}1`)]);
  const flat: B[] = Array.from({ length: 120 }, (_, i) => ({ t: T0 + i * D, o: 100, h: 100.5, l: 99.5, c: 100, v: 1000 }));
  const conflict = spec({ buy: gt(90, "b"), sell: gt(80, "s") });
  assert.ok(run(conflict, flat).events.every((e) => e.outcome === "conflict"));
  const ct = consensusToStrategy(conflict);
  assert.ok(ct.ok);
  if (ct.ok) { const r = resolveStrategy(ct.spec); assert.ok(r.ok); const x = r.ok ? runStrategy(r.value, sb(flat), { intraday: false }) : null; assert.ok(x?.status === "ok" && x.trades.length === 0, "a conflict never trades"); }
  // NO TRADE withholds SELL (it guards the SELL branch of the exit) but never Long exit.
  const nts = consensusToStrategy(spec({ buy: gt(1000, "b"), sell: gt(80, "s"), longExit: gt(70, "x"), noTrade: gt(60, "n") }));
  assert.ok(nts.ok);
  if (nts.ok) {
    const ex = nts.spec.exitLong!;
    assert.equal(ex.op, "or");
    const [sellBranch, exitBranch] = (ex as { args: unknown[] }).args;
    assert.match(JSON.stringify(sellBranch), /"op":"not".*"value":1000.*"op":"not".*"value":60/);
    assert.doesNotMatch(JSON.stringify(exitBranch), /"not"/);
  }
  // An at-least group needing more matches than it has conditions never holds: refused, not turned into AND.
  const never = consensusToStrategy(spec({ buy: { ...groupNode("b0", "atLeast", [leafNode({ kind: "compare", op: "above", left: close, right: ema(20) }, "b1", "optional")]), min: 2 } }));
  assert.ok(!never.ok && never.reasons.some((x) => /never hold/.test(x)));
});

test("off the chart: analytical Auto Patterns settings the server does not apply refuse pattern sources", async () => {
  const { DEFAULT_AUTO_SETTINGS } = await import("../lib/xchart-pro/patterns/autodraw-run.ts");
  const { offChartSettingsDiff, offChartSettingsReason } = await import("../lib/xchart-pro/handoff/series.ts");
  const pat = sourceSpec({ kind: "pattern", typeId: "volume:spike", confirmedOnly: false });
  assert.deepEqual(offChartSettingsDiff(DEFAULT_AUTO_SETTINGS), []);
  assert.equal(offChartSettingsReason(pat, DEFAULT_AUTO_SETTINGS), null);
  // Display-only settings never block.
  assert.equal(offChartSettingsReason(pat, { ...DEFAULT_AUTO_SETTINGS, lookback: 200, maxDisplayed: 5, direction: "bullish", labels: false }), null);
  assert.match(offChartSettingsReason(pat, { ...DEFAULT_AUTO_SETTINGS, minDurationBars: 2 }) ?? "", /minimum duration 2 bars/);
  assert.match(offChartSettingsReason(pat, { ...DEFAULT_AUTO_SETTINGS, volumeConfirm: true }) ?? "", /volume confirmation/);
  // Sources without pattern conditions are unaffected.
  assert.equal(offChartSettingsReason(sourceSpec({ kind: "signal", ruleId: SIGNAL_RULES[0].id }), { ...DEFAULT_AUTO_SETTINGS, minDurationBars: 2 }), null);
});

test("off the chart: bar-only pattern detectors run, engine/OI/custom patterns are refused with the reason", () => {
  assert.equal(serverPatternReason("volume:climax-up"), null);
  assert.equal(serverPatternReason("liquidity:low-sweep"), null);
  assert.match(serverPatternReason(AUTO_PATTERN_TYPES.find((t) => t.engine === "chart")!.id) ?? "", /Python quant engine/);
  assert.match(serverPatternReason(AUTO_PATTERN_TYPES.find((t) => t.engine === "oi")!.id) ?? "", /OI series/);
  assert.match(serverPatternReason("custom:abc") ?? "", /browser/);
  const bars = walk(400);
  const dets = barDetections(["liquidity:low-sweep", "liquidity:high-sweep", "volume:climax-up"], bars, D);
  assert.ok(dets.length > 0);
  const p = evaluateOnBars(sourceSpec({ kind: "pattern", typeId: "liquidity:low-sweep", confirmedOnly: false }), bars, D);
  assert.ok(p.ok && p.run.events.every((e) => e.outcome === "buy"));
  assert.ok(p.ok && p.run.events.length > 0);
  const eng = sourceSpec({ kind: "pattern", typeId: AUTO_PATTERN_TYPES.find((t) => t.engine === "candles" && t.bias === "bullish")!.id, confirmedOnly: true });
  assert.match(offChartReason(eng) ?? "", /Python/);
  assert.equal(evaluateOnBars(eng, bars, D).ok, false);
  // Prefix invariance of the off-chart run (the durable monitor re-evaluates as sessions arrive).
  const full = evaluateOnBars(emaCross, bars, D), part = evaluateOnBars(emaCross, bars.slice(0, 300), D);
  assert.ok(full.ok && part.ok);
  if (full.ok && part.ok) assert.deepEqual(part.run.events.map((e) => [e.index, e.outcome]), full.run.events.filter((e) => e.index < 300).map((e) => [e.index, e.outcome]));
  // End-of-day rows map to the chart's daily bar times.
  const eb = eodBars([{ d: "2024-03-05", o: 1, h: 2, l: 0.5, c: 1.5, v: 10 }]);
  assert.equal(eb[0].t, Date.parse("2024-03-05T00:00:00Z") / 1000);
  assert.equal(isoDay(eb[0].t), "2024-03-05");
});

test("paper ticket: last completed bar only, BUY or closing SELL, never a short, never an index", () => {
  const ev = (outcome: string, index = 99) => ({ outcome, rules: [], index, time: 0, confirmedAt: 0, referencePrice: 10 }) as never;
  const ctx = { symbol: "RELIANCE", isIndex: false, lastCompleted: 99, heldQty: 0 };
  assert.deepEqual(paperTicket(ev("buy"), ctx), { ok: true, instrument: "NSE:RELIANCE", side: "BUY", qty: 1, type: "MARKET", note: "Paper order only: it fills at a later session's open from end-of-day data. Nothing is sent to a broker." });
  assert.match(JSON.stringify(paperTicket(ev("buy", 90), ctx)), /last completed bar/);
  assert.match(JSON.stringify(paperTicket(ev("sell"), ctx)), /never opens a short/);
  const sell = paperTicket(ev("sell"), { ...ctx, heldQty: 25 });
  assert.ok(sell.ok && sell.side === "SELL" && sell.qty === 25);
  assert.match(JSON.stringify(paperTicket(ev("shortEntry"), ctx)), /not turned into orders/);
  assert.match(JSON.stringify(paperTicket(ev("buy"), { ...ctx, isIndex: true })), /Indices/);
});

test("no live execution path: hand-off code never calls broker order APIs", () => {
  for (const f of ["source", "backtest", "strategy", "series", "paper"]) {
    const src = readFileSync(join(process.cwd(), `lib/xchart-pro/handoff/${f}.ts`), "utf8");
    assert.doesNotMatch(src, /brokers?\/|placeOrder\(|kite|dhan|eval\(|new Function/i, f);
  }
});

export type _S = HandoffSource;
