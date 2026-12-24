import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Provenance } from "../lib/intelligence/core/types.ts";
import type { Bar } from "../lib/intelligence/market-data/data.ts";
import type { EquitySetup } from "../lib/intelligence/equity/setup.ts";
import { ResearchContext, type ContextSources } from "../lib/intelligence/xi/context.ts";
import { resolveRequest } from "../lib/intelligence/xi/resolve.ts";
import { EQUITY_HORIZONS, HORIZON_MAP, equityResearch, longTermOpportunity, tradingOpportunity } from "../lib/intelligence/xi/equity-research.ts";
import type { TechnicalBrief } from "../lib/intelligence/xi/mtf-research.ts";
import type { Combined, ValuationResult } from "../lib/intelligence/xi/valuation.ts";

const NOW = new Date("2026-12-24T06:00:00Z");
const prov = (over: Partial<Provenance> = {}): Provenance => ({ source: "test-eod", exchangeTime: "2026-12-23T10:00:00.000Z", receivedAt: NOW.toISOString(), ageSeconds: 0, freshness: "eod", entitlement: "public-eod", missing: [], validation: "valid", ...over });

const plan = (over: Partial<EquitySetup> = {}): EquitySetup => ({
  symbol: "TESTCO", name: "Test Co", sector: null, horizon: "swing", status: "WAIT FOR CONFIRMATION", direction: "long", setup: "Breakout", price: 100, asOf: null, freshness: "eod",
  entry: { low: 100, high: 101 }, confirmation: "Daily close above 100 on 1.5× volume", stop: 95, targets: [{ price: 108, label: "Target 1 (1.5R)" }], trailing: "trail", invalidation: "Close below 97",
  timeExit: "Exit if Target 1 is not reached within 10 sessions", riskPerShare: 5.5, rewardPerShare: 7.5, rewardRisk: 1.4, sizing: { quantity: 900, lots: null, capitalUsed: 90_450, plannedRisk: 4950, limitedBy: "risk", reasons: [] },
  costs: { total: 120 } as never, liquidity: { medianTradedValue: 1e9, ok: true }, volatility: { atrPct: 2, realisedVol: 20 }, regime: null, score: null, evidenceQuality: "medium", evidence: [], reasonsToAvoid: ["end-of-day data: confirm the price"], missing: [], ...over,
});
const brief = (status: "qualified" | "not-qualified" | "insufficient", direction: "bullish" | "bearish" | null): TechnicalBrief => ({
  qualification: { status, direction, summary: `${status} ${direction ?? ""}`.trim(), unmet: [], evaluated: 5, supporting: [], opposing: [] },
  votes: [{ group: "trend", label: "Trend", tf: "1D", lean: direction ?? "neutral", directional: true, supporting: [], contradicting: [], note: "" }, { group: "volatility", label: "Volatility", tf: "1D", lean: "neutral", directional: false, supporting: [], contradicting: [], note: "" }],
  frames: [], provenance: [],
} as unknown as TechnicalBrief);

test("each programme horizon maps to an engine horizon and a multi-timeframe profile", () => {
  assert.deepEqual([...EQUITY_HORIZONS], ["long-term", "medium-term", "swing", "positional", "intraday", "scalping"]);
  assert.equal(HORIZON_MAP["long-term"].engine, null, "long-term is a fundamental thesis, not an engine trade");
  assert.deepEqual(EQUITY_HORIZONS.map((h) => HORIZON_MAP[h].mtf), ["investment", "investment", "swing", "positional", "intraday", "scalping"]);
});

test("a trading opportunity qualifies only when the engine has a plan and the profile qualifies the same direction", () => {
  const q = tradingOpportunity("swing", plan(), brief("qualified", "bullish"), null);
  assert.equal(q.status, "qualified");
  assert.equal(q.entryZone!.low, 100);
  assert.equal(q.stop, 95);
  assert.equal(q.risk!.maxLoss, 4950);
  assert.ok(q.supporting.some((x) => /Trend \(1D\): bullish/.test(x)));
  assert.ok(!q.supporting.some((x) => /Volatility/.test(x)), "context groups are not listed as directional evidence");
  assert.equal(tradingOpportunity("swing", plan(), brief("not-qualified", null), null).status, "watch", "a plan without five-group confirmation is only watched");
  const opp = tradingOpportunity("swing", plan(), brief("qualified", "bearish"), null);
  assert.equal(opp.status, "not-qualified");
  assert.ok(opp.contradicting.length > 0);
  assert.equal(tradingOpportunity("swing", plan({ status: "NO TRADE", direction: null, entry: null }), brief("qualified", "bullish"), null).status, "not-qualified");
  const ins = tradingOpportunity("intraday", plan({ status: "INSUFFICIENT DATA", direction: null, entry: null, setup: "—", reasonsToAvoid: ["intraday bar history is not available"] }), brief("insufficient", null), null);
  assert.equal(ins.status, "insufficient");
  assert.equal(ins.thesis, "No plan (INSUFFICIENT DATA)");
  assert.ok(!ins.contradicting.some((x) => /intraday bar history/.test(x)), "a missing-data reason is unmet, not contradicting evidence");
  assert.ok(ins.unmet.some((x) => /intraday bar history/.test(x)));
  const unsupportive = { thesis: "unsupportive", thesisReason: "Price is 40% above the base value." } as Combined;
  assert.ok(tradingOpportunity("swing", plan(), brief("qualified", "bullish"), unsupportive).contradicting.some((x) => /Fundamentals/.test(x)));
  assert.ok(!q.contradicting.some((x) => /end-of-day data/.test(x)), "the generic data notice is not counted as contradicting evidence");
});

test("the long-term opportunity follows the fundamental thesis; technicals only colour the timing", () => {
  const v = { scenarios: { bear: 80, base: 120, bull: 150 }, verdict: { label: "below base value", deviation: -0.2, note: "Price 20% below base." } } as unknown as ValuationResult;
  const sup = (timing: Combined["timing"]): Combined => ({ thesis: "supportive", thesisReason: "Price 20% below base.", timing, timingReason: "t", summary: "", rule: "" });
  const a = longTermOpportunity(v, sup("unfavourable"), { low: 85, high: 102 }, ["Debt-to-equity rising above 1.5"], []);
  assert.equal(a.status, "qualified", "a bearish technical never disqualifies the long-term thesis");
  assert.match(a.entryTrigger!, /stagger/);
  assert.deepEqual(a.valuationScenarios, { bear: 80, base: 120, bull: 150 });
  assert.equal(a.stop, null);
  assert.deepEqual(a.invalidation, ["Debt-to-equity rising above 1.5"]);
  assert.equal(longTermOpportunity(v, sup("favourable"), null, [], []).status, "qualified");
  assert.equal(longTermOpportunity(null, { ...sup("neutral"), thesis: "insufficient", thesisReason: "No dataset." }, null, [], []).status, "insufficient");
});

function bars(n: number, drift: number): Bar[] {
  const out: Bar[] = [];
  let c = 1000;
  for (let i = 0; i < n; i++) { c *= 1 + drift + 0.004 * Math.sin(i / 3); out.push({ t: Date.UTC(2025, 0, 1) / 1000 + i * 86400, o: c * 0.998, h: c * 1.01, l: c * 0.99, c, v: 2_000_000 }); }
  return out;
}
function sources(o: { stale?: boolean; recs?: { id: number; instrument: string; action: string; researchDate: string; status: string; latestKind: string; latestAt: string }[] } = {}): ContextSources {
  return {
    instrument: (req) => resolveRequest(req, async (id) => (id === "NSE:TESTCO" || id === "NSEIDX:NIFTY 50" ? { id, name: id, industry: id.startsWith("NSE:") ? "Information Technology" : null, foEligible: false } : null)),
    dailyBars: async (series) => ({ value: bars(300, series === "NSE:TESTCO" ? 0.003 : 0.001), provenance: prov(o.stale && series === "NSE:TESTCO" ? { freshness: "stale" } : { source: `test-eod:${series}` }) }),
    breadth: async () => null, sectorPerformance: async () => null, chain: async () => null,
    futures: async () => ({ value: [], provenance: prov() }), fundamentals: async () => null,
    recommendations: async () => ({ ready: true, recs: o.recs ?? [] }),
  };
}

test("the research covers every horizon on one shared context and reports monitoring from the archive", async () => {
  const ctx = new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources({ recs: [{ id: 7, instrument: "NSE:TESTCO", action: "BUY", researchDate: "2026-12-20", status: "open", latestKind: "created", latestAt: "" }] }), NOW);
  const b = await equityResearch(ctx, true);
  assert.ok(!("error" in b));
  if ("error" in b) return;
  assert.deepEqual(b.opportunities.map((o) => o.horizon), [...EQUITY_HORIZONS]);
  assert.equal(b.opportunities[0].status, "insufficient", "no fundamentals dataset");
  for (const h of ["intraday", "scalping", "positional"] as const) assert.notEqual(b.opportunities.find((o) => o.horizon === h)!.status, "qualified", `${h} needs intraday bars`);
  assert.equal(b.monitoring.status, "monitored");
  assert.equal(b.monitoring.recs[0].id, 7);
  for (const status of ["superseded", "cancelled", "failed", "not_triggered", "closed", "expired"]) {
    const t = await equityResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources({ recs: [{ id: 8, instrument: "NSE:TESTCO", action: "BUY", researchDate: "2026-12-20", status, latestKind: "created", latestAt: "" }] }), NOW), true);
    if ("error" in t) throw new Error(t.error);
    assert.equal(t.monitoring.status, "not monitored", `${status} is terminal`);
  }
  assert.equal(b.chartUrl, "/charts?symbol=NSE:TESTCO");
  for (const id of ["fundamentals", "valuation", "structure", "breakout", "breakdown", "continuation", "sr", "volume", "demand-supply", "sector", "rs", "accumulation", "bos"]) assert.ok(b.analysis.some((x) => x.id === id), id);
  assert.match(b.analysis.find((x) => x.id === "rs")!.value, /3 months/);
  assert.ok(ctx.stats().filter((s) => s.key.startsWith("equity setup")).every((s) => s.computations === 1));
  assert.equal(ctx.stats().filter((s) => s.key.startsWith("equity setup")).length, 5, "one engine run per trading horizon");
});

test("levels are hidden when actionable output is off, and blocked data never qualifies", async () => {
  const off = await equityResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources(), NOW), false);
  if ("error" in off) throw new Error(off.error);
  for (const o of off.opportunities) { assert.equal(o.entryZone, null); assert.equal(o.stop, null); assert.deepEqual(o.targets, []); assert.equal(o.entryTrigger, null); }
  for (const o of off.opportunities.filter((x) => x.thesisKind === "technical")) for (const t of [o.thesis, ...o.unmet, ...o.supporting, ...o.contradicting]) assert.doesNotMatch(t, /\d\.\d{2}\b|(?<![\d-])\d{3,}(?![\d-])/, `no level in "${t}"`);
  const st = await equityResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources({ stale: true }), NOW), true);
  if ("error" in st) throw new Error(st.error);
  assert.ok(st.verification.blocking.length > 0);
  assert.ok(st.opportunities.every((o) => o.status !== "qualified" && o.status !== "watch"));
  for (const o of st.opportunities.filter((x) => x.thesisKind === "technical")) {
    assert.equal(o.entryTrigger, null); assert.deepEqual(o.invalidation, []);
    assert.equal(o.risk?.trailing ?? null, null); assert.equal(o.risk?.timeExit ?? null, null);
    assert.doesNotMatch(o.thesis, /\d{3,}/, "no level inside the thesis");
  }
  const np = await equityResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources(), NOW), true, false);
  if ("error" in np) throw new Error(np.error);
  for (const o of np.opportunities) { assert.equal(o.risk?.quantity ?? null, null); assert.equal(o.risk?.capital ?? null, null); assert.equal(o.risk?.maxLoss ?? null, null); }
  const idx = await equityResearch(new ResearchContext({ symbol: "NIFTY 50", assetClass: "index" }, sources(), NOW), true);
  assert.ok("error" in idx);
});

test("XI.08 reuses the engines and keeps the owner-only, research-only boundaries", () => {
  const src = readFileSync("lib/intelligence/xi/equity-research.ts", "utf8");
  assert.match(src, /ctx\.equitySetupFor\(/);
  assert.match(src, /profileResearch\(ctx/);
  assert.match(src, /valuation\(\{/);
  assert.match(src, /SPECIALISTS\.sector/);
  assert.match(src, /usablePeers\(/, "peers are screened before valuing");
  assert.match(src, /o\.thesisKind === "fundamental" \? thesisBlock : ver\.blocking/, "technical blockers never withhold the long-term thesis");
  assert.doesNotMatch(src, /ta\.(ema|atr|rsi)\(/, "no indicator math of its own");
  assert.doesNotMatch(src, /placeOrder|\/orders/i);
  assert.match(readFileSync("app/(terminal)/agent/xintelligence/equity/page.tsx", "utf8"), /if \(!isAdmin\(user\)\) notFound\(\)/);
  assert.match(readFileSync("app/api/agent/xintelligence/equity/route.ts", "utf8"), /adminHandler/);
  assert.match(readFileSync("lib/intelligence/xi/equity-server.ts", "utf8"), /equityResearch\(ctx, g\.actionable, g\.personalized\)/, "both presentation gates apply");
});

test("synthetic statements withhold the fundamental verdict, and the personalised gate hides costs even on blocked data", async () => {
  /** Fixture statements (not company data). */
  const period = (year: number, k: number) => ({
    period: `FY${year}`, periodEnd: `${year}-03-31`, reportedAt: `${year}-05-15`, type: "annual" as const, consolidated: true,
    revenue: 1000 * k, ebitda: 200 * k, operatingProfit: 150 * k, netProfit: 100 * k, eps: 10 * k, operatingCashFlow: 120 * k, capex: 40 * k,
    totalDebt: 200, cash: 100, equity: 800 * k, interestExpense: 10, sharesOutstanding: 10, dividendsPerShare: 4 * k, currentAssets: 500, currentLiabilities: 300,
  });
  const co = { symbol: "TESTCO", revision: 1, company: { name: "Test Co", industry: "Widgets", periods: [2022, 2023, 2024, 2025, 2026].map((y, i) => period(y, 1.1 ** i)) }, provider: { id: "synthetic-fixture", name: "Synthetic fixture", source: { name: "test" }, retrievedAt: "2026-12-01" } };
  const src = { ...sources(), fundamentals: async () => co, peers: async () => [] } as unknown as ContextSources;
  const b = await equityResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, src, NOW), true);
  if ("error" in b) throw new Error(b.error);
  assert.equal(b.fundamentals!.combined.thesis, "insufficient");
  assert.match(b.fundamentals!.combined.thesisReason, /Verification blocks/);
  assert.equal(b.analysis.find((x) => x.id === "fundamentals")!.lean, null, "no bullish fundamentals row from rejected statements");
  const st = await equityResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources({ stale: true }), NOW), true, false);
  if ("error" in st) throw new Error(st.error);
  for (const o of st.opportunities) assert.equal(o.risk?.costs ?? null, null, "sizing-based costs never survive the personalised gate");
});

test("level redaction removes prices from engine text and keeps dates, counts and percentages", async () => {
  const { redactLevels } = await import("../lib/intelligence/xi/redact.ts");
  assert.equal(redactLevels("wait for a pullback toward 2381.28"), "wait for a pullback toward [level withheld]");
  assert.equal(redactLevels("stop ₹1,246 and target 25,800."), "stop [level withheld] and target [level withheld].");
  assert.equal(redactLevels("as of 2026-12-18 (5 sessions, 20-day), RSI 72, up 3.5%"), "as of 2026-12-18 (5 sessions, 20-day), RSI 72, up 3.5%");
});
