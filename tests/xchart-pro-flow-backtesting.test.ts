/**
 * B.48 order-flow and liquidity backtesting: the order-flow backtest reuses the B.47 runner and B.22 tester (no second
 * engine), the liquidity event study reads forward mid values correctly, never across gaps, de-clusters events and is
 * causal. All trades and order books here are synthetic test fixtures, not market measurements.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { DepthSnapshot, QuoteEvent, TradeEvent } from "../lib/xchart-pro/contracts/market-data.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import { footprintFromTrades, type Footprint } from "../lib/xchart-pro/flow/footprint.ts";
import { ORDER_FLOW_STRATEGIES, runFlowStrategy } from "../lib/xchart-pro/strategy/order-flow.ts";
import { COST_STEPS, defaultRanges, flowBacktest, flowWalkForward } from "../lib/xchart-pro/strategy/flow-backtest.ts";
import { IMBALANCE_BUCKETS, liquidityEventStudy } from "../lib/xchart-pro/liquidity/liquidity-backtest.ts";

const PT = (t: number): Provenance => ({ provider: "Test", instrument: "NSE:TEST", exchange: "NSE", exchangeTime: t, receiptTime: t, quality: "provider", freshness: "historical", entitlement: "licensed", nature: "observed", missing: [] });
function synth(days: number, seed: number, perMin = 20): TradeEvent[] {
  let s = seed;
  const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out: TradeEvent[] = [];
  let px = 250, n = 0;
  for (let d = 0; d < days; d++) {
    const open = Date.UTC(2026, 11, 7 + d, 3, 45) / 1000;
    for (let m = 0; m < 375; m++) for (let k = 0; k < perMin; k++) {
      const t = open + m * 60 + Math.floor((k * 60) / perMin), up = rnd() < 0.5;
      px = Math.round((px + (up ? 0.05 : -0.05) * Math.ceil(rnd() * 3)) * 20) / 20;
      const side: TradeEvent["side"] = d === 2 && rnd() < 0.5 ? "unknown" : rnd() < 0.7 ? (up ? "buy-aggressor" : "sell-aggressor") : up ? "sell-aggressor" : "buy-aggressor";
      out.push({ p: PT(t), price: px, qty: 1 + Math.floor(rnd() ** 3 * 200), tradeId: `t${++n}`, side, sideMethod: side === "unknown" ? "none" : "exchange-flag" });
    }
  }
  return out;
}
const FP = footprintFromTrades(synth(4, 5), { timeframeS: 60, tick: 0.05 }, Infinity);

test("order-flow backtest: the same trades as the B.47 runner, with sessions, cost sensitivity and break-even", () => {
  for (const s of ORDER_FLOW_STRATEGIES) {
    const bt = flowBacktest(s, FP);
    const run = runFlowStrategy(s, FP);
    assert.ok(bt.status === "ok" && run.status === "ok", s.id);
    if (bt.status !== "ok" || run.status !== "ok") continue;
    assert.deepEqual(bt.report.trades, run.trades, `${s.id}: the report must use the runner's trades`);
    assert.equal(bt.sessions.length, 4);
    assert.equal(bt.sessions.reduce((a, r) => a + r.trades, 0), run.trades.length);
    assert.equal(bt.sessions.reduce((a, r) => a + r.bars, 0), bt.flow.finalBars);
    // Day 3 has about half its volume with an unknown side; the others have all sides known.
    assert.ok(bt.sessions[2].knownSidePct! < 70 && bt.sessions[0].knownSidePct === 100, `${s.id}: known-side share per session`);
    assert.deepEqual(bt.costs.map((c) => c.costPct), COST_STEPS);
    for (let i = 1; i < bt.costs.length; i++) assert.ok((bt.costs[i].netReturnPct ?? 0) <= (bt.costs[i - 1].netReturnPct ?? 0) + 1e-9, `${s.id}: net return must not rise with cost`);
    // At the break-even cost per side, the average net trade is zero.
    if (bt.breakEvenCostPct !== null) {
      const avgNet = run.trades.reduce((a, t) => a + (t.grossPct - 2 * bt.breakEvenCostPct!), 0) / run.trades.length;
      assert.ok(Math.abs(avgNet) < 1e-3, `${s.id}: break-even ${bt.breakEvenCostPct}`);
    }
  }
});

test("order-flow walk-forward: bounded default grid, out-of-sample trades only after the first block, approximation gated", () => {
  const s = ORDER_FLOW_STRATEGIES.find((x) => x.id === "of-stacked-continuation")!;
  const rs = defaultRanges(s);
  for (const r of rs) { const p = s.params.find((x) => x.key === r.key)!; assert.ok(r.from >= p.min && r.to <= p.max && r.from <= r.to); }
  const wf = flowWalkForward(s, FP, { folds: 3, cscvBlocks: 4, minTrades: 5 });
  assert.equal(wf.status, "ok");
  if (wf.status !== "ok") return;
  assert.ok(wf.result.combos >= 2 && wf.result.combos <= 9);
  assert.equal(wf.result.unavailable, 0);
  assert.equal(wf.result.walkForward.folds.length, 2);
  const firstOos = wf.result.walkForward.folds[0].fromTime;
  assert.ok(wf.result.walkForward.folds.every((f) => f.fromTime >= firstOos));
  assert.ok(wf.result.pbo === null || (wf.result.pbo.pbo >= 0 && wf.result.pbo.pbo <= 100));
  const approx: Footprint = { ...FP, basis: "snapshot-approximation" };
  assert.equal(flowWalkForward(s, approx).status, "unavailable");
  assert.equal(flowBacktest(s, approx).status, "unavailable");
  const opted = flowBacktest(s, approx, { allowApproximate: true });
  assert.ok(opted.status === "ok" && opted.notes.some((n) => n.startsWith("APPROXIMATE")));
});

// ---------------------------------------------------------------- liquidity event study

const PD = (t: number) => ({ provider: "test", instrument: "NSE_EQ:X", exchange: "NSE_EQ", exchangeTime: null, receiptTime: t, quality: "provider" as const, freshness: "historical" as const, entitlement: "user-file" as const, nature: "observed" as const, missing: [] });
const D = (t: number, bid: number, bq: number, ask: number, aq: number): DepthSnapshot => ({ p: PD(t), bids: [{ price: bid, qty: bq }], asks: [{ price: ask, qty: aq }], levels: 1 });

test("liquidity study: forward mid and crossed values are exact on a hand-built book", () => {
  // Bid-heavy book at t = 0 and 10; the mid moves up 0.10 five seconds after each. Spread 0.10 throughout.
  const s = [D(0, 100, 900, 100.1, 100), D(5, 100.1, 500, 100.2, 500), D(10, 100.1, 900, 100.2, 100), D(15, 100.2, 500, 100.3, 500), D(20, 100.2, 500, 100.3, 500)];
  const st = liquidityEventStudy(s, [], { horizonsS: [5], keepSamples: true });
  const heavy = st.groups.find((g) => g.id === "imbalance:bid-heavy")!;
  assert.equal(heavy.events, 2);
  const h = heavy.horizons[0];
  assert.equal(h.n, 2);
  const bps0 = (100.15 / 100.05 - 1) * 1e4;
  assert.ok(Math.abs(heavy.samples![0].midBps - bps0) < 1e-9);
  // Long: buy at the ask 100.10, sell at the later bid 100.10 → 0; short: sell at 100.00, buy at 100.20 → −0.20.
  assert.ok(Math.abs(heavy.samples![0].longBps) < 1e-9);
  assert.ok(Math.abs(heavy.samples![0].shortBps - (-0.2 / 100.05) * 1e4) < 1e-9);
  assert.equal(h.upPct, 100);
  assert.equal(h.few, true);
  const base = st.groups[0];
  assert.equal(base.id, "baseline");
  assert.equal(base.horizons[0].n, 4, "the last snapshot has no forward value");
  assert.ok(h.excessBps !== null && Math.abs(h.excessBps - (h.meanBps! - base.horizons[0].meanBps!)) < 1e-3);
  assert.equal(IMBALANCE_BUCKETS.length, 5);
});

test("liquidity study: no value across a gap, and events closer than the horizon are skipped", () => {
  const s = [D(0, 100, 100, 100.1, 100), D(2, 100, 100, 100.1, 100), D(4, 100, 100, 100.1, 100), D(100, 101, 100, 101.1, 100), D(104, 101, 100, 101.1, 100)];
  const st = liquidityEventStudy(s, [], { horizonsS: [4], maxGapS: 30, keepSamples: true });
  assert.equal(st.segments, 2);
  const base = st.groups[0];
  // t=0 → t=4 (kept); t=2 is within 4 s of t=0 (skipped); t=4 → next ≥ 8 is t=100, across a gap (none); t=100 → 104.
  assert.deepEqual(base.samples!.map((x) => x.t), [0, 100]);
  assert.ok(base.samples!.every((x) => Math.abs(x.midBps) < 1e-9), "nothing is read across the gap");
});

test("liquidity study: causal — a prefix's samples are unchanged when later snapshots arrive", () => {
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const snaps: DepthSnapshot[] = [], quotes: QuoteEvent[] = [];
  let mid = 1000, vol = 0;
  for (let i = 0; i < 600; i++) {
    mid += Math.round((rnd() - 0.5) * 2) * 0.05;
    const b = +(mid - 0.025).toFixed(2), a = +(mid + 0.025).toFixed(2);
    const lv = (p: number, d: number) => Array.from({ length: 5 }, (_, k) => ({ price: +(p + d * k * 0.05).toFixed(2), qty: Math.round(50 + rnd() * 200 + (rnd() < 0.05 ? 3000 : 0)) }));
    snaps.push({ p: PD(i * 2), bids: lv(b, -1), asks: lv(a, 1), levels: 5 });
    vol += Math.round(rnd() * 300);
    quotes.push({ p: PD(i * 2 + 1), ltp: rnd() < 0.5 ? b : a, cumVolume: vol });
  }
  const full = liquidityEventStudy(snaps, quotes, { keepSamples: true });
  assert.ok(full.groups.length > 6, "touch, imbalance and baseline groups");
  assert.ok(full.groups.some((g) => g.family === "touch") && full.groups.some((g) => g.family === "imbalance"));
  const cut = 700;
  const pre = liquidityEventStudy(snaps.filter((s) => s.p.receiptTime <= cut), quotes.filter((q) => q.p.receiptTime <= cut), { keepSamples: true });
  const key = (x: { t: number; horizonS: number }) => `${x.t}:${x.horizonS}`;
  for (const g of pre.groups) {
    const f = full.groups.find((x) => x.id === g.id);
    assert.ok(f, g.id);
    const m = new Map(f!.samples!.map((x) => [key(x), x]));
    for (const x of g.samples!) assert.deepEqual(m.get(key(x)), x, `${g.id} ${key(x)}`);
  }
});
