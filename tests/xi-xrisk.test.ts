import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SCORING_MODELS, scoreOpportunity, withRisk, withStatus, type ComponentId, type Part } from "../lib/intelligence/xi/opportunity-score.ts";
import { correlation, DEFAULT_RISK, sanitizeRiskConfig, xrisk, type PortfolioState, type Proposed } from "../lib/intelligence/xi/xrisk-engine.ts";


const all = (v: number, ids: ComponentId[]): Partial<Record<ComponentId, Part>> => Object.fromEntries(ids.map((id) => [id, { value: v, reason: "test" }]));
const empty: PortfolioState = { holdings: [], realisedToday: 0, realisedWeek: 0, correlations: {} };
const stock: Proposed = { instrument: "TEST", kind: "equity", side: "LONG", entry: 100, stop: 95, targets: [110, 120], lotSize: null, marginPerLot: null, spreadPct: 0.05, medianTurnover: 1e9, worstGapPct: 4, slippagePct: 0.05, sector: "IT", events: [] };

test("every model's weights sum to 100, and the futures model is the programme's proposed directional weighting", () => {
  for (const m of Object.values(SCORING_MODELS)) assert.equal(Object.values(m.weights).reduce((a, b) => a + (b ?? 0), 0), 100, m.id);
  assert.deepEqual(SCORING_MODELS.futures.weights, { technical: 25, futures: 15, positioning: 15, volume: 10, volatility: 10, rewardRisk: 15, regime: 10 });
  assert.equal(Object.keys(SCORING_MODELS).length, 8);
});

test("bands follow the programme thresholds; missing weight above 30 or stale data blocks the score", () => {
  const ids = Object.keys(SCORING_MODELS.futures.weights) as ComponentId[];
  assert.equal(scoreOpportunity("futures", all(0.95, ids)).band, "exceptional");
  assert.equal(scoreOpportunity("futures", all(0.85, ids)).band, "qualified");
  assert.equal(scoreOpportunity("futures", all(0.75, ids)).band, "awaiting");
  assert.equal(scoreOpportunity("futures", all(0.65, ids)).band, "developing");
  assert.equal(scoreOpportunity("futures", all(0.3, ids)).band, "weak");
  const partial = scoreOpportunity("futures", all(1, ["technical", "futures", "volume"]));
  assert.equal(partial.band, "blocked");
  assert.equal(partial.total, null);
  const stale = scoreOpportunity("futures", all(1, ids), { blocking: ["nse-bhavcopy data is stale."] });
  assert.equal(stale.label, "Research blocked");
  assert.equal(stale.calibrated, false);
});

test("a high score never bypasses risk, and points alone never qualify an unqualified setup", () => {
  const ids = Object.keys(SCORING_MODELS.futures.weights) as ComponentId[];
  const s = scoreOpportunity("futures", all(1, ids));
  assert.equal(withRisk(s, "blocked").band, "blocked");
  assert.equal(withRisk(s, "reduce").band, "awaiting");
  assert.equal(withRisk(s, "approved").band, "exceptional");
  assert.equal(withStatus(s, false).band, "awaiting");
});

test("XRisk sizes from the risk budget and separates the loss at the stop from the maximum theoretical loss", () => {
  const r = xrisk(stock, DEFAULT_RISK, empty);
  assert.equal(r.units, Math.min(Math.floor(5000 / 5), Math.floor(100_000 / 100)));
  assert.equal(r.lossAtStop, r.units * 5);
  assert.ok(r.lossAtStopWithSlippage > r.lossAtStop);
  assert.equal(r.maxTheoreticalLoss, r.notional, "a long cash position can lose its full value");
  assert.ok(r.gapLoss! > r.lossAtStop);
  assert.equal(xrisk({ ...stock, side: "SHORT", entry: 100, stop: 105 }, DEFAULT_RISK, empty).maxTheoreticalLoss, "unbounded");
  assert.equal(xrisk({ ...stock, kind: "option-long" }, DEFAULT_RISK, empty).maxTheoreticalLoss, xrisk({ ...stock, kind: "option-long" }, DEFAULT_RISK, empty).notional);
});

test("hard limits block: lot too large, daily loss used, max positions, liquidity, spread, undefined-risk legs", () => {
  const fut = xrisk({ ...stock, kind: "future", entry: 24000, stop: 23700, lotSize: 75 }, DEFAULT_RISK, empty);
  assert.equal(fut.verdict, "blocked");
  assert.equal(fut.units, 0);
  assert.equal(fut.minimumSize.lossAtStop, 75 * 300);
  assert.equal(xrisk(stock, DEFAULT_RISK, { ...empty, realisedToday: -9000 }).verdict, "blocked");
  const full = { ...empty, holdings: Array.from({ length: 10 }, (_, i) => ({ instrument: `S${i}`, notional: 10_000, riskAtStop: 500, sector: "Bank" })) };
  assert.equal(xrisk(stock, DEFAULT_RISK, full).checks.find((c) => c.id === "positions")!.status, "fail");
  assert.equal(xrisk({ ...stock, medianTurnover: 1e6 }, DEFAULT_RISK, empty).verdict, "blocked");
  assert.equal(xrisk({ ...stock, spreadPct: 3 }, DEFAULT_RISK, empty).verdict, "blocked");
  const naked = xrisk({ ...stock, kind: "option-short", legs: [{ side: "SELL", kind: "option-short", price: 100, units: 50, maxLossPerUnit: null }] }, DEFAULT_RISK, empty);
  assert.equal(naked.checks.find((c) => c.id === "legs")!.status, "fail");
  assert.equal(naked.verdict, "blocked");
});

test("missing inputs are unavailable, never assumed to pass; concentration and correlation reduce", () => {
  const r = xrisk({ ...stock, spreadPct: null, medianTurnover: null, worstGapPct: null }, DEFAULT_RISK, { ...empty, realisedToday: null, realisedWeek: null });
  for (const id of ["spread", "liquidity", "gap", "daily-loss", "weekly-loss"]) assert.equal(r.checks.find((c) => c.id === id)!.status, "unavailable", id);
  const held = { ...empty, holdings: [{ instrument: "INFY", notional: 50_000, riskAtStop: 2000, sector: "IT" }], correlations: { INFY: 0.85 } };
  const c = xrisk(stock, DEFAULT_RISK, held);
  assert.equal(c.checks.find((x) => x.id === "concentration")!.status, "warn");
  assert.equal(c.verdict, "reduce");
});

test("the risk budget is clamped; correlation needs 40 common sessions", () => {
  const c = sanitizeRiskConfig({ capital: 50_000, maxRiskPerTrade: 1e8, maxLeverage: 99, maxPositions: 3.6, junk: 1 });
  assert.equal(c.maxRiskPerTrade, 50_000);
  assert.equal(c.maxLeverage, 20);
  assert.equal(c.maxPositions, 4);
  assert.equal("junk" in c, false);
  const bars = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ t: 1_700_000_000 + i * 86400, o: 1, h: 1, l: 1, c: f(i), v: 1 }));
  const a = bars(80, (i) => 100 + Math.sin(i) * 3);
  assert.equal(correlation(a, a), 1);
  assert.equal(correlation(a.slice(0, 20), a.slice(0, 20)), null);
});

test("the page and route are owner-only and place no orders", () => {
  const page = readFileSync("app/(terminal)/agent/xintelligence/xrisk/page.tsx", "utf8"), route = readFileSync("app/api/agent/xintelligence/xrisk/route.ts", "utf8");
  assert.match(page, /isAdmin\(user\)\) notFound\(\)/);
  assert.match(route, /adminHandler/);
  assert.doesNotMatch(page + route + readFileSync("lib/intelligence/xi/xrisk-engine.ts", "utf8"), /placeOrder|orders\/|executeOrder/);
});
