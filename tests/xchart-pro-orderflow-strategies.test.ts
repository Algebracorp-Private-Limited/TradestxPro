/**
 * B.47 order-flow strategy library: registry hygiene, operand causality, no look-ahead on prefix trades, data gating
 * (OHLCV charts, snapshot approximations) and the metadata a result carries. All trades below are synthetic test
 * fixtures; nothing here is a market measurement.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import type { TradeEvent } from "../lib/xchart-pro/contracts/market-data.ts";
import { footprintFromTrades, type Footprint } from "../lib/xchart-pro/flow/footprint.ts";
import { STRATEGIES, STRATEGY_BY_ID } from "../lib/xchart-pro/strategy/registry.ts";
import { LIBRARY } from "../lib/xchart-pro/strategy/library.ts";
import { STRATEGY_INDICATORS, type StrategyBars } from "../lib/xchart-pro/strategy/indicators.ts";
import { FLOW_INDICATORS, FLOW_INDICATOR_IDS } from "../lib/xchart-pro/strategy/flow-indicators.ts";
import { resolveStrategy } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy } from "../lib/xchart-pro/strategy/engine.ts";
import { ORDER_FLOW_BY_ID, ORDER_FLOW_STRATEGIES, footprintStrategyBars, runFlowStrategy, runFlowStrategyOnTrades } from "../lib/xchart-pro/strategy/order-flow.ts";

const P = (t: number): Provenance => ({ provider: "Test", instrument: "NSE:TEST", exchange: "NSE", exchangeTime: t, receiptTime: t, quality: "provider", freshness: "historical", entitlement: "licensed", nature: "observed", missing: [] });

/** Synthetic trades: `days` NSE sessions, `perMin` trades a minute, side mostly following the tick (exchange-flagged). */
function synth(days: number, seed: number, perMin = 20): TradeEvent[] {
  let s = seed;
  const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out: TradeEvent[] = [];
  let px = 2500, n = 0;
  for (let d = 0; d < days; d++) {
    const open = Date.UTC(2026, 11, 7 + d, 3, 45) / 1000;
    for (let m = 0; m < 375; m++) for (let k = 0; k < perMin; k++) {
      const t = open + m * 60 + Math.floor((k * 60) / perMin);
      const up = rnd() < 0.5;
      px = Math.round((px + (up ? 0.05 : -0.05) * Math.ceil(rnd() * 3)) * 20) / 20;
      const side: TradeEvent["side"] = rnd() < 0.08 ? "unknown" : rnd() < 0.7 ? (up ? "buy-aggressor" : "sell-aggressor") : up ? "sell-aggressor" : "buy-aggressor";
      out.push({ p: P(t), price: px, qty: 1 + Math.floor(rnd() ** 3 * 200), tradeId: `t${++n}`, side, sideMethod: side === "unknown" ? "none" : "exchange-flag" });
    }
  }
  return out;
}
const OPTS = { timeframeS: 60, tick: 0.05 };
const TRADES = synth(5, 11);
const FP = footprintFromTrades(TRADES, OPTS, Infinity);

const sig = (s: (typeof ORDER_FLOW_STRATEGIES)[number]) => JSON.stringify([s.entryLong, s.entryShort, s.exitLong, s.exitShort, s.stop, s.target, s.timeExitBars ?? null]);

test("registry: six distinct order-flow strategies, kept out of the OHLCV library", () => {
  assert.equal(ORDER_FLOW_STRATEGIES.length, 6);
  assert.equal(LIBRARY.length, 62);
  assert.equal(new Set(ORDER_FLOW_STRATEGIES.map((s) => s.id)).size, 6);
  assert.equal(new Set(ORDER_FLOW_STRATEGIES.map(sig)).size, 6, "no two strategies share entry, exit, stop and target logic");
  const library = new Set(STRATEGIES.map(sig));
  for (const s of ORDER_FLOW_STRATEGIES) {
    assert.equal(STRATEGY_BY_ID[s.id], undefined, `${s.id} must not be in STRATEGIES (it cannot run on candles)`);
    assert.ok(!library.has(sig(s)), `${s.id} duplicates an OHLCV strategy`);
    assert.equal(ORDER_FLOW_BY_ID[s.id], s);
    assert.equal(s.category, "Order Flow");
    assert.equal(s.direction, "both");
    const r = resolveStrategy(s);
    assert.ok(r.ok, `${s.id}: ${!r.ok && r.errors.join("; ")}`);
    assert.ok(r.ok && r.value.needs.includes("classified-trades"), `${s.id} must need classified trades`);
    assert.ok(r.ok && r.value.intradayOnly);
    const text = JSON.stringify(s);
    for (const p of s.params) assert.ok(text.includes(`{"param":"${p.key}"}`), `${s.id}: parameter ${p.key} is unused`);
    assert.ok(/"id":"of_/.test(text), `${s.id} must read an order-flow operand`);
  }
});

test("operands: registered once, NaN without an aligned footprint, causal with one", () => {
  for (const d of FLOW_INDICATORS) assert.equal(STRATEGY_INDICATORS[d.id], d);
  assert.equal(FLOW_INDICATOR_IDS.size, 7);
  const { bars } = footprintStrategyBars(FP);
  const plain: StrategyBars = { time: bars.time, open: bars.open, high: bars.high, low: bars.low, close: bars.close, volume: bars.volume };
  const shifted = { ...plain, time: plain.time.map((t) => t + 1), footprint: bars.footprint };
  const cut = 700;
  const prefix = footprintStrategyBars({ ...FP, bars: FP.bars.slice(0, cut) }).bars;
  for (const d of FLOW_INDICATORS) {
    const p = Object.fromEntries(d.params.map((x) => [x.key, x.default]));
    for (const [what, b] of [["no footprint", plain], ["misaligned footprint", shifted]] as const)
      for (const o of d.outputs) assert.ok(d.compute(b, p)[o].every(Number.isNaN), `${d.id}.${o} with ${what}`);
    const full = d.compute(bars, p), pre = d.compute(prefix, p);
    let finite = 0;
    for (const o of d.outputs) for (let i = 0; i < cut; i++) {
      const x = full[o][i], y = pre[o][i];
      if (Number.isFinite(x)) finite++;
      assert.ok((Number.isNaN(x) && Number.isNaN(y)) || Math.abs(x - y) < 1e-9, `${d.id}.${o}[${i}]`);
    }
    assert.ok(finite > 0, `${d.id} produced no values`);
  }
});

test("every order-flow strategy trades on synthetic identified trades, with fills inside the bar ranges", () => {
  for (const s of ORDER_FLOW_STRATEGIES) {
    const r = runFlowStrategy(s, FP);
    assert.equal(r.status, "ok", `${s.id}: ${r.status !== "ok" && r.reason}`);
    if (r.status !== "ok") continue;
    assert.ok(r.trades.length > 0, `${s.id} never traded`);
    assert.equal(r.flow.basis, "classified-trades");
    assert.equal(r.flow.approximate, false);
    const { bars } = footprintStrategyBars(FP);
    for (const t of r.trades) {
      assert.ok(t.entryIndex > 0 && t.exitIndex >= t.entryIndex);
      const lo = bars.low[t.entryIndex] * 0.999, hi = bars.high[t.entryIndex] * 1.001;
      assert.ok(t.entryPrice >= lo && t.entryPrice <= hi, `${s.id} entry outside its bar`);
    }
    assert.ok(r.ms < 1000);
  }
});

test("no look-ahead: trades from a prefix of the trade stream are unchanged when later trades arrive", () => {
  const cutT = Date.UTC(2026, 11, 9, 6, 0) / 1000; // 11:30 IST on the third session
  const prefix = TRADES.filter((t) => (t.p.exchangeTime ?? 0) < cutT);
  const other = synth(5, 97).filter((t) => (t.p.exchangeTime ?? 0) >= cutT).map((t, i) => ({ ...t, tradeId: `o${i}` }));
  for (const s of ORDER_FLOW_STRATEGIES) {
    const a = runFlowStrategyOnTrades(s, prefix, OPTS, {}, Infinity);
    const b = runFlowStrategyOnTrades(s, TRADES, OPTS, {}, Infinity);
    const c = runFlowStrategyOnTrades(s, [...prefix, ...other], OPTS, {}, Infinity);
    assert.ok(a.status === "ok" && b.status === "ok" && c.status === "ok");
    if (a.status !== "ok" || b.status !== "ok" || c.status !== "ok") continue;
    assert.deepEqual(b.trades.slice(0, a.trades.length), a.trades, `${s.id}: appended trades changed earlier results`);
    assert.deepEqual(c.trades.slice(0, a.trades.length), a.trades, `${s.id}: different later trades changed earlier results`);
  }
});

test("data gating: unavailable on candles; snapshot approximations need an explicit opt-in and are labelled", () => {
  const { bars } = footprintStrategyBars(FP);
  const candles: StrategyBars = { time: bars.time, open: bars.open, high: bars.high, low: bars.low, close: bars.close, volume: bars.volume };
  const approx: Footprint = { ...FP, basis: "snapshot-approximation", label: "Approximate footprint (test)" };
  for (const s of ORDER_FLOW_STRATEGIES) {
    const r = resolveStrategy(s);
    assert.ok(r.ok);
    const onChart = r.ok && runStrategy(r.value, candles, { intraday: true });
    assert.ok(onChart && onChart.status === "unavailable" && onChart.missing.includes("classified-trades"), `${s.id} ran on candles`);
    const refused = runFlowStrategy(s, approx);
    assert.equal(refused.status, "unavailable");
    assert.match(refused.status === "unavailable" ? refused.reason : "", /quote snapshots/);
    const opted = runFlowStrategy(s, approx, { allowApproximate: true });
    assert.ok(opted.status === "ok" && opted.flow.approximate && opted.assumptions.some((x) => x.startsWith("APPROXIMATE")));
  }
});

test("bars still forming are left out, and side quality is reported with the result", () => {
  const open = footprintFromTrades(TRADES, OPTS); // no `now`: the last bar is still forming
  assert.equal(open.bars.at(-1)?.final, false);
  const r = runFlowStrategy(ORDER_FLOW_STRATEGIES[0], open);
  assert.ok(r.status === "ok");
  if (r.status !== "ok") return;
  assert.equal(r.flow.formingBars, 1);
  assert.equal(r.flow.finalBars, open.bars.length - 1);
  assert.ok(r.flow.unknownShare > 0 && r.flow.unknownShare < 0.2);
  assert.ok(Math.abs(Object.values(r.flow.sideMethods).reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(r.flow.sideMethods["exchange-flag"] > 0.8);
  const few = runFlowStrategy(ORDER_FLOW_STRATEGIES[0], { ...FP, bars: FP.bars.slice(0, 1) });
  assert.equal(few.status, "unavailable");
  const bad = runFlowStrategy(ORDER_FLOW_STRATEGIES[0], FP, { params: { range: 9999 } });
  assert.equal(bad.status, "unavailable");
});
