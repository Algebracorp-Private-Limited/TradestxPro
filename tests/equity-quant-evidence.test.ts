// Package 6 (4.1A.4.5): quant-engine evidence for Equity AI. Additive, explicit about availability, grounded for AI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { QuantClient } from "../lib/quant/client.ts";
import { CalcRouter } from "../lib/quant/router.ts";
import { CalcCache } from "../lib/quant/cache.ts";
import { equityQuantEvidence, logReturns, quantFacts, relativeStrength } from "../lib/intelligence/equity/quant-evidence.ts";
import { equityFacts } from "../lib/intelligence/equity/explain.ts";
import { analyzeEquity } from "../lib/intelligence/equity/setup.ts";
import { checkExplanation } from "../lib/intelligence/validation/grounding.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
const DAY = 86_400;
function series(n: number, drift = 0.0006, seed = 7, start = 1_700_000_000): Bar[] {
  let s = seed, c = 100;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  return Array.from({ length: n }, (_, i) => {
    const o = c;
    c = c * Math.exp(drift + rnd() * 0.03);
    return { t: start + i * DAY, o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: 1e6 + i };
  });
}

// Responses in the engine's real shapes (checked against a local engine: /v1/stats/regression, /v1/regime/statistical,
// /v1/risk/var, /v1/patterns/chart).
const PROV = { engine: "python-statistics", engineVersion: "1.0.0" };
function fakeEngine(over: Partial<Record<string, unknown>> = {}, delayMs = 0) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    const bodies: Record<string, unknown> = {
      "/v1/stats/regression": { result: { coefficients: [{ name: "const", estimate: 4.6, t: 900, pValue: 0, significant: true }, { name: "t", estimate: 0.0008, t: 3.2, pValue: 0.0016, significant: true }], rSquared: 0.41 }, provenance: PROV },
      "/v1/regime/statistical": { result: {
        volatilityRegime: { level: "normal", direction: "rising", evidence: { rv20AnnualPct: 24.5, rv60AnnualPct: 21.25, rv20Percentile: 63 } },
        markovSwitching: { current: { state: "calm", probability: 0.82 } },
        garch: { nextVolAnnualPct: 23.1, longRunVolAnnualPct: 22 },
        changePoints: { periodsSinceLastChange: 37 },
      }, provenance: PROV },
      "/v1/risk/var": { result: { historical: { var: 0.0213, es: 0.0291 }, parametricNormal: { var: 0.0219 } }, provenance: { engine: "python-derivatives", engineVersion: "0.1.0" } },
      "/v1/patterns/chart": { result: { detections: [], counts: {}, swings: [], method: {} }, provenance: PROV },
      ...over,
    };
    const b = bodies[path];
    if (b instanceof Error) throw b;
    return new Response(JSON.stringify(b ?? { error: { code: "not_found", message: "no" } }), { status: b ? 200 : 404, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { client: new QuantClient({ baseUrl: "https://qe.example.test", token: "t", timeoutMs: 1000, clientId: "test", fetch: f }), calls };
}
const silent = () => {};

test("engine off: every engine item says so; relative strength is still computed locally", async () => {
  const bars = series(400), bench = series(400, 0.0002, 11);
  const q = await equityQuantEvidence(null, "NSE:TEST", bars, bench);
  for (const k of ["patterns", "trend", "volatility", "risk"] as const) assert.deepEqual(q[k], { available: false, reason: "the quant engine is not enabled" });
  assert.equal(q.relative.available, true);
  const off = await equityQuantEvidence(new CalcRouter(fakeEngine().client, "off", silent), "NSE:TEST", bars, bench);
  assert.equal(off.trend.available, false);
});

test("engine answers: values are mapped with provenance, nothing invented", async () => {
  const { client, calls } = fakeEngine();
  const q = await equityQuantEvidence(new CalcRouter(client, "shadow", silent), "NSE:TEST", series(400), series(400, 0.0002, 11));
  assert.deepEqual([...calls].sort(), ["/v1/patterns/chart", "/v1/regime/statistical", "/v1/risk/var", "/v1/stats/regression"]);
  assert.ok(q.trend.available);
  assert.equal(q.trend.slopePctPerYear, Math.round((Math.exp(0.0008 * 252) - 1) * 100 * 1e4) / 1e4);
  assert.equal(q.trend.provenance.source, "python-quant-engine");
  assert.equal(q.trend.provenance.engineVersion, "1.0.0");
  assert.ok(q.volatility.available);
  assert.deepEqual([q.volatility.rv20AnnualPct, q.volatility.markovState, q.volatility.markovProbability, q.volatility.periodsSinceChangePoint], [24.5, "calm", 0.82, 37]);
  assert.ok(q.risk.available);
  assert.deepEqual([q.risk.historicalVarPct, q.risk.historicalEsPct, q.risk.observations], [2.13, 2.91, 399]);
  assert.ok(q.patterns.available);
});

test("engine failures and slow answers are reported per item, never thrown or shown as neutral", async () => {
  const down = fakeEngine({ "/v1/risk/var": new TypeError("fetch failed") });
  const q = await equityQuantEvidence(new CalcRouter(down.client, "shadow", silent), "NSE:TEST", series(400), []);
  assert.equal(q.risk.available, false);
  assert.ok(q.trend.available, "other items are unaffected");
  assert.deepEqual(q.relative, { available: false, reason: "no NIFTY 50 history in the database" });

  const slow = fakeEngine({}, 200);
  const t0 = Date.now();
  const s = await equityQuantEvidence(new CalcRouter(slow.client, "shadow", silent), "NSE:TEST", series(400), [], 50);
  assert.ok(Date.now() - t0 < 180, "bounded by the budget");
  for (const k of ["patterns", "trend", "volatility", "risk"] as const) assert.deepEqual(s[k], { available: false, reason: "the quant engine did not answer in time" });
});

test("short histories are refused with the reason instead of being sent", async () => {
  const { client, calls } = fakeEngine();
  const q = await equityQuantEvidence(new CalcRouter(client, "shadow", silent), "NSE:TEST", series(100), []);
  assert.match((q.trend as { reason: string }).reason, /120 sessions/);
  assert.match((q.volatility as { reason: string }).reason, /120 daily returns/);
  assert.match((q.risk as { reason: string }).reason, /250 daily returns/);
  assert.ok(!calls.includes("/v1/risk/var"));
});

test("a withdrawn calculation is not sent and is reported unavailable", async () => {
  const { client, calls } = fakeEngine();
  const r = new CalcRouter(client, "shadow", silent, Date.now, { blockedOps: ["risk.var"] });
  const q = await equityQuantEvidence(r, "NSE:TEST", series(400), []);
  assert.equal(q.risk.available, false);
  assert.ok(!calls.includes("/v1/risk/var"));
});

test("cached evidence is reused for unchanged bars and refreshed when a candle changes", async () => {
  const { client, calls } = fakeEngine();
  const r = new CalcRouter(client, "shadow", silent, Date.now, {}, new CalcCache());
  const bars = series(400);
  await equityQuantEvidence(r, "NSE:TEST", bars, []);
  const again = await equityQuantEvidence(r, "NSE:TEST", bars, []);
  assert.equal(calls.length, 4, "second run served from the cache");
  assert.ok(again.trend.available && again.trend.provenance.cached);
  const corrected = bars.map((b, i) => (i === 10 ? { ...b, c: b.c * 1.01, h: b.h * 1.01 } : b));
  await equityQuantEvidence(r, "NSE:TEST", corrected, []);
  assert.equal(calls.length, 8, "a corrected candle is new data");
});

test("relative strength aligns on shared dates and uses simple returns", () => {
  const bars = series(80), bench = series(80, 0, 3).filter((_, i) => i !== 5); // one missing index date
  const r = relativeStrength(bars, bench, 60);
  assert.ok(r.available);
  const common = bars.filter((b) => bench.some((x) => x.t === b.t));
  const a = common[common.length - 61], z = common[common.length - 1];
  const ba = bench.find((x) => x.t === a.t)!.c, bz = bench.find((x) => x.t === z.t)!.c;
  assert.ok(Math.abs(r.relativePct - ((z.c / a.c - 1) * 100 - (bz / ba - 1) * 100)) < 1e-3);
  assert.equal(relativeStrength(bars.slice(0, 50), bench, 60).available, false);
  assert.equal(logReturns(bars).length, 79);
});

test("AI facts carry only citable values; a grounded answer passes and an invented number is caught", async () => {
  const { client } = fakeEngine();
  const q = await equityQuantEvidence(new CalcRouter(client, "shadow", silent), "NSE:TEST", series(400), series(400, 0.0002, 11));
  const f = quantFacts(q)!;
  assert.ok(!JSON.stringify(f).includes("provenance"));
  assert.ok(!JSON.stringify(f).includes("engineVersion"));
  const setup = analyzeEquity({ symbol: "TEST", name: "Test", sector: null, bars: series(400), provenance: { source: "t", kind: "eod-file", exchangeTime: "2026-12-04", receivedAt: "2026-12-04T12:00:00Z", freshness: "end-of-day", entitlement: "public-eod", missing: [], invalid: false } as never, horizon: "swing", constraints: { capital: 500000, maxRiskPerTrade: 5000, maxCapitalPerTrade: 100000, minRewardRisk: 1.5, minLiquidity: 0 } });
  const facts = equityFacts(setup, q);
  assert.deepEqual(checkExplanation({ summary: "Historical 1-day VaR is 2.13% with ES of 2.91%; 20-day volatility 24.5%." }, facts), []);
  assert.equal(checkExplanation({ summary: "Historical 1-day VaR is 9.87%." }, facts).length, 1);
});

test("the regime label is unchanged unless statistical evidence is passed (owner approval)", () => {
  const bars = series(400);
  const base = { symbol: "TEST", name: "Test", sector: null, bars, provenance: { source: "t", kind: "eod-file", exchangeTime: "2026-12-04", receivedAt: "2026-12-04T12:00:00Z", freshness: "end-of-day", entitlement: "public-eod", missing: [], invalid: false } as never, horizon: "swing" as const, constraints: { capital: 500000, maxRiskPerTrade: 5000, maxCapitalPerTrade: 100000, minRewardRisk: 1.5, minLiquidity: 0 } };
  const a = analyzeEquity(base), b = analyzeEquity({ ...base, statistical: null });
  assert.deepEqual(JSON.stringify(a), JSON.stringify(b));
  const router = new CalcRouter(fakeEngine().client, "shadow", silent);
  assert.equal(router.decide("regime.statistical").engine, "typescript", "shadow mode never feeds the classifier");
  const approved = new CalcRouter(fakeEngine().client, "primary", silent, Date.now, { primaryOps: ["regime.statistical"], blockedOps: [], localMaxPoints: 0, maxPointsPerCall: 2e6, engineLatencyMs: 0 });
  assert.equal(approved.decide("regime.statistical").engine, "python");
});
