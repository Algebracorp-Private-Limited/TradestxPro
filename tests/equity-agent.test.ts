import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedHorizon, buildStockPlan, probAbove, scenarios, scoreStock, stockConviction, stockMetrics, type Bar } from "../lib/agent/equity/engine.ts";
import { explainMetrics, planGuide } from "../lib/agent/equity/explain.ts";

const DAY = 86400;
/** Synthetic daily bars: steady drift with noise, optional volume skew on up days. */
function series(n: number, start: number, driftPerDay: number, opts: { noise?: number; upVol?: number; t0?: number } = {}): Bar[] {
  const out: Bar[] = [];
  let c = start;
  for (let i = 0; i < n; i++) {
    const prev = c;
    c = c * (1 + driftPerDay + (opts.noise ?? 0.008) * Math.sin(i * 1.3));
    const up = c >= prev;
    out.push({ t: (opts.t0 ?? 1_700_000_000) + i * DAY, o: prev, h: Math.max(prev, c) * 1.006, l: Math.min(prev, c) * 0.994, c, v: up ? 1_000_000 * (opts.upVol ?? 1) : 1_000_000 });
  }
  return out;
}

const nifty = series(320, 20000, 0.0003);
const leader = series(320, 1000, 0.0016, { upVol: 1.5 });
const laggard = series(320, 1000, -0.0012);

test("metrics: trend, returns, relative strength, 52-week range, liquidity", () => {
  const m = stockMetrics(leader, nifty)!;
  assert.ok(m.dma200 && m.price > m.dma200, "leader above its 200-DMA");
  assert.ok(m.dma200Slope! > 0);
  assert.ok(m.ret6m! > 0 && m.rs6m! > 0, "beats NIFTY");
  assert.ok(m.fromHigh52 <= 0 && m.fromHigh52 > -10);
  assert.ok(m.upDownVolume! > 1.2);
  assert.ok(m.avgValueCr > 0);
  assert.ok(m.beta !== null);
  assert.equal(stockMetrics(leader.slice(0, 30)), null, "needs 60+ bars");
});

test("score and plan: leader is a BUY with consistent levels; laggard is AVOID", () => {
  const m = stockMetrics(leader, nifty)!;
  const s = scoreStock(m);
  assert.ok(s.total >= 65, `leader score ${s.total}`);
  const p = buildStockPlan(m, s, leader, { sizing: { capital: 500_000, riskPct: 1, maxPositionPct: 15 } });
  assert.equal(p.action, "BUY");
  assert.ok(p.stopLoss! < p.entryLow! && p.entryLow! <= p.entryHigh! && p.entryHigh! < p.target1! && p.target1! < p.target2!);
  assert.ok(p.riskPct! >= 5.9 && p.riskPct! <= 12.1, `stop distance ${p.riskPct}%`);
  assert.ok(Math.abs(p.rewardRisk! - 2) < 0.01);
  // sizing: risk ≤ 1% of capital and position ≤ 15% of capital
  assert.ok(p.maxLoss! <= 5000 + 1 && p.investment! <= 75_000 + p.entryHigh!);
  assert.ok(p.oddsT1BeforeStop! > 25 && p.oddsT1BeforeStop! < 45, `odds ${p.oddsT1BeforeStop}`);

  const lm = stockMetrics(laggard, nifty)!;
  const lp = buildStockPlan(lm, scoreStock(lm), laggard);
  assert.notEqual(lp.action, "BUY");
  assert.ok(scoreStock(lm).flags.some((f) => /downtrend/.test(f)));
});

test("12-month horizon only at conviction ≥ 90; conviction is not a probability", () => {
  assert.equal(allowedHorizon("12m", 92), "12m");
  assert.equal(allowedHorizon("12m", 89), "3m");
  assert.equal(allowedHorizon("3m", 99), "3m");
  assert.equal(stockConviction(80, { verdict: "BUY", confidence: 90 }), 85);
  assert.equal(stockConviction(80, { verdict: "WAIT", confidence: 90 }), 0);
  assert.equal(stockConviction(80, null), 72);
});

test("probability helper, scenarios and explanations", () => {
  assert.ok(Math.abs(probAbove(100, 100, 30, 63) - 0.5) < 0.05);
  assert.ok(probAbove(100, 130, 30, 63) < 0.2);
  const sc = scenarios(100, 10);
  assert.deepEqual(sc.find((x) => x.movePct === 10), { movePct: 10, price: 110, pnl: 100 });
  const m = stockMetrics(leader, nifty)!;
  const notes = explainMetrics("TEST", m);
  assert.ok(notes.length >= 10 && notes.every((n) => n.what && n.here));
  assert.equal(notes.find((n) => n.key === "dma200")!.effect, "helps");
  const p = buildStockPlan(m, scoreStock(m), leader);
  const guide = planGuide("TEST", p, m);
  assert.ok(guide.some((x) => x.title.startsWith("Taxes")) && guide.some((x) => x.title === "Stop-loss"));
});

import { defaultStockLevels, evaluateStock, tradingDaysBetween, type StockPosition } from "../lib/agent/equity/rules.ts";

const pos = (o: Partial<StockPosition> = {}): StockPosition => ({
  id: 1, symbol: "TEST", qty: 10, entryPrice: 100, entryDate: "2026-12-01", horizon: "3m", stopLoss: 92, initialSl: 92,
  target1: 116, target2: 128, hwm: 100, t1Hit: false, entryIndex: 25000, ...o,
});

test("stock rules: stop, T1 (book + stop to cost), trail, T2, trend break, time, lagging", () => {
  assert.equal(evaluateStock(pos(), 91, null, "2026-12-10").action, "EXIT");
  const a = evaluateStock(pos(), 117, null, "2026-12-20");
  assert.equal(a.action, "BOOK_PARTIAL");
  assert.equal(a.stopLoss, 100);
  assert.equal(evaluateStock(pos(), 130, null, "2026-12-20").action, "EXIT");
  // +1R (108) -> stop to break-even
  assert.equal(evaluateStock(pos(), 109, null, "2026-12-15").stopLoss, 100);
  const m = { dma200: 105, dma50: 110, atr14: 2 } as never;
  assert.ok(evaluateStock(pos(), 104, m, "2026-12-15").alerts.some((x) => x.code === "below_200"));
  assert.equal(evaluateStock(pos(), 104, null, "2027-03-05").action, "EXIT", "3-month plan over");
  assert.equal(evaluateStock(pos({ horizon: "12m" }), 104, null, "2027-03-05").action, "HOLD");
  assert.ok(evaluateStock(pos(), 101, null, "2026-12-20", 28500).alerts.some((x) => x.code === "lagging"));
  assert.equal(tradingDaysBetween("2026-12-04", "2026-12-07"), 1); // Fri -> Mon
  const d = defaultStockLevels(100, "3m");
  assert.deepEqual(d, { stopLoss: 92, target1: 116, target2: 128 });
});

import { parseStockBuy } from "../lib/agent/equity/parse.ts";

test("/stockbuy parsing", () => {
  assert.deepEqual(parseStockBuy("/stockbuy reliance @1450 qty 10 sl 1340 t1 1650 12m"),
    { symbol: "RELIANCE", price: 1450, qty: 10, sl: 1340, t1: 1650, t2: null, horizon: "12m" });
  assert.deepEqual(parseStockBuy("/stockbuy TCS 3500 5"), { symbol: "TCS", price: 3500, qty: 5, sl: null, t1: null, t2: null, horizon: "3m" });
  assert.equal(parseStockBuy("/stockbuy M&M x20").qty, 20);
  assert.throws(() => parseStockBuy("/stockbuy TCS @3500"), /number of shares/);
  assert.throws(() => parseStockBuy("/stockbuy TCS @3500 qty 5 foo"), /Didn't understand/);
});

test("a flat stock that lags the NIFTY is not a BUY even if it is calm and near its highs", () => {
  const flat = series(320, 300, 0, { noise: 0.012 });
  const m = stockMetrics(flat, nifty)!;
  const p = buildStockPlan(m, scoreStock(m), flat);
  assert.notEqual(p.action, "BUY", `flat score ${scoreStock(m).total}`);
  assert.match(p.summary, /lagging|isn't strong|200-DMA/);
});
