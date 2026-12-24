import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Provenance } from "../lib/intelligence/core/types.ts";
import type { Bar } from "../lib/intelligence/market-data/data.ts";
import type { ChainInput, LegIn } from "../lib/intelligence/options/contract.ts";
import { analyzeContract, metrics } from "../lib/intelligence/options/contract.ts";
import { bsGreeks, bsPrice } from "../lib/options/bs.ts";
import { yearsToExpiryAt } from "../lib/options/conventions.ts";
import { ResearchContext, type ContextSources } from "../lib/intelligence/xi/context.ts";
import { resolveRequest } from "../lib/intelligence/xi/resolve.ts";
import { candidates, feasibility, greekExposure, optionsResearch, payoffSeries, recommendation, scenarioGrid, selectContract } from "../lib/intelligence/xi/options-research.ts";
import type { TechnicalBrief } from "../lib/intelligence/xi/mtf-research.ts";

const NOW = new Date("2026-12-24T06:00:00Z");
const prov = (over: Partial<Provenance> = {}): Provenance => ({ source: "test-eod", exchangeTime: "2026-12-23T10:00:00.000Z", receivedAt: NOW.toISOString(), ageSeconds: 0, freshness: "eod", entitlement: "public-eod", missing: [], validation: "valid", ...over });

/** A synthetic Black-Scholes chain for tests (not market data): premiums priced at one volatility, OI on every strike. */
function chainFx(expiry: string, sigma = 0.2, spot = 1000, over: Partial<ChainInput> = {}): ChainInput {
  const T = yearsToExpiryAt(expiry, NOW);
  const leg = (K: number, right: "CE" | "PE"): LegIn => {
    const p = Math.round(bsPrice({ S: spot, K, T, r: 0.065, sigma, right }) * 20) / 20;
    return { ltp: p, bid: p - 0.5, ask: p + 0.5, oi: 50_000, oiChange: 1_000, volume: 2_000, iv: null, delta: null, gamma: null, theta: null, vega: null, greeksSource: null };
  };
  return { underlying: "TESTCO", kind: "stock", spot, expiry, lotSize: 250, tickSize: 0.05, rows: Array.from({ length: 21 }, (_, i) => 900 + i * 10).map((K) => ({ strike: K, ce: leg(K, "CE"), pe: leg(K, "PE") })), provenance: prov({ source: "nse-fo-bhavcopy" }), now: NOW, ...over };
}
const UP = { direction: 0.8, regime: "Strong bullish trend", atr: 20 };

test("target feasibility compares the implied move with the move to breakeven", () => {
  assert.equal(feasibility(2, 3), "feasible");
  assert.equal(feasibility(3, 2.7), "stretched");
  assert.equal(feasibility(5, 2), "unlikely");
  assert.equal(feasibility(null, 2), "unknown");
  assert.equal(feasibility(2, null), "unknown");
});

test("contract selection compares strikes and expiries and says why it is not the nearest ATM", () => {
  const near = chainFx("2026-12-29"), next = chainFx("2027-01-26");
  const list = candidates([near, next], "CE", UP);
  assert.ok(new Set(list.map((c) => c.expiry)).size === 2, "both expiries are compared");
  assert.ok(new Set(list.map((c) => c.strike)).size >= 9, "several strikes are compared");
  for (const c of list) {
    assert.equal(c.right, "CE");
    assert.match(c.id, /^NFO:OPT:TESTCO:\d{4}-\d{2}-\d{2}:\d+:CE$/);
    assert.ok(c.maxRiskPerLot !== null && c.maxRiskPerLot > 0);
    assert.ok(c.iv !== null && Math.abs(c.iv - 0.2) < 0.02, "IV is implied back from the premium");
  }
  const s = selectContract(list, near.expiry);
  assert.ok(s.selected);
  assert.equal(s.selected!.score, Math.max(...list.map((c) => c.score ?? -1)));
  if (s.selected!.expiry !== near.expiry) assert.ok(s.why.some((x) => /Not the nearest expiry/.test(x)));
  if (s.selected!.moneyness !== "ATM") assert.ok(s.why.some((x) => /Not ATM/.test(x)));
  const illiquid = chainFx("2026-12-29", 0.2, 1000);
  for (const r of illiquid.rows) { r.ce!.oi = 0; r.ce!.volume = 0; }
  assert.equal(selectContract(candidates([illiquid], "CE", UP), illiquid.expiry).selected, null, "no liquidity, no selection");
});

test("Greeks are per unit, per lot and per position, with the higher-order Greeks from the same model", () => {
  const c = chainFx("2027-01-26");
  const m = metrics(c, 1000, "CE")!;
  const rows = greekExposure(m, 1000, 250, 500, NOW);
  assert.deepEqual(rows.map((g) => g.greek), ["Delta", "Gamma", "Theta", "Vega", "Rho", "Vanna", "Charm", "Vomma", "Speed"]);
  const delta = rows[0];
  assert.ok(Math.abs(delta.perLot! - m.delta! * 250) < 0.02);
  assert.ok(Math.abs(delta.perPosition! - m.delta! * 500) < 0.02);
  for (const g of rows) { assert.ok(g.meaning.length > 20, `${g.greek} is explained`); assert.ok(g.perUnit !== null, `${g.greek} is computed`); }
  // Vomma (vega per vol point) matches a direct difference of vega.
  const T = yearsToExpiryAt("2027-01-26", NOW);
  const v = (s: number) => bsGreeks({ S: 1000, K: 1000, T, r: 0.065, sigma: s, right: "CE" }).vega;
  const direct = (v(m.iv! + 0.01) - v(m.iv! - 0.01)) / 2;
  assert.ok(Math.abs(rows[7].perUnit! - direct) < 1e-3);
  assert.ok(rows[8].perUnit! < 0.0001, "speed is small at ATM");
});

test("scenarios reprice up, down, IV and decay, and the payoff separates expiry from today", () => {
  const c = chainFx("2027-01-26");
  const m = metrics(c, 1000, "CE")!;
  const sc = scenarioGrid(m, 1000, 250, m.mid!, NOW);
  const by = (l: string) => sc.find((s) => s.label === l)!;
  assert.ok(Math.abs(by("Now (model)").pnlPerLot) < 0.06 * 250 * 2, "today's model value is close to the entry");
  assert.ok(by("Underlying +2%").pnlPerLot > by("Underlying +1%").pnlPerLot && by("Underlying +1%").pnlPerLot > 0);
  assert.ok(by("Underlying −1%").pnlPerLot < 0);
  assert.ok(by("IV +5 pts").pnlPerLot > 0 && by("IV −5 pts").pnlPerLot < 0);
  assert.ok(by("3 days pass").pnlPerLot < by("1 day passes").pnlPerLot && by("1 day passes").pnlPerLot < by("Now (model)").pnlPerLot, "time decay");
  assert.ok(sc.some((s) => /IV −3 pts/.test(s.label)), "combined scenarios");
  // Hours before expiry, the decay rows reach expiry instead of repeating today's value.
  const late = new Date("2027-01-26T06:00:00Z");
  const ml = metrics({ ...c, now: late }, 1000, "CE")!;
  const sl = scenarioGrid(ml, 1000, 250, ml.mid!, late);
  const decay = sl.filter((s) => /pass/.test(s.label));
  assert.ok(decay.length === 2 && decay.every((s) => s.days > 0 && s.value < sl[0].value), "fractional time left still decays");
  assert.ok(decay.every((s) => s.value < 0.01), "an ATM option at expiry is worth its intrinsic value (zero)");
  const pf = payoffSeries([{ side: "BUY", right: "CE", strike: 1000, expiry: "2027-01-26", ratio: 1, premium: m.mid!, iv: m.iv }], 1000, 250, NOW);
  const top = pf.at(-1)!, bottom = pf[0];
  assert.ok(Math.abs(top.expiry - (top.s - 1000 - m.mid!) * 250) < 1, "expiry payoff is intrinsic minus premium");
  assert.ok(Math.abs(bottom.expiry + m.mid! * 250) < 1, "loss is capped at the premium");
  assert.ok(pf.every((p) => p.now !== null && p.now >= p.expiry - 1), "a long option is worth at least its expiry value before expiry");
  // A narrow butterfly between grid points keeps its profit at the body.
  const fly = payoffSeries([
    { side: "BUY", right: "CE", strike: 24950, expiry: "2027-01-26", ratio: 1, premium: 100, iv: 0.15 },
    { side: "SELL", right: "CE", strike: 25000, expiry: "2027-01-26", ratio: 2, premium: 80, iv: 0.15 },
    { side: "BUY", right: "CE", strike: 25050, expiry: "2027-01-26", ratio: 1, premium: 90, iv: 0.15 },
  ], 25025, 1, NOW);
  assert.equal(Math.max(...fly.map((p) => p.expiry)), 20, "net debit 30, width 50: profit 20 at the body");
  assert.ok(fly.some((p) => p.s === 25000));
});

const brief = (status: "qualified" | "not-qualified", direction: "bullish" | "bearish" | null): TechnicalBrief => ({
  qualification: { status, direction, summary: `${status} ${direction ?? ""}`.trim(), unmet: [], evaluated: 5, supporting: [], opposing: [] },
  votes: [{ group: "trend", label: "Trend", tf: "1D", lean: direction ?? "neutral", directional: true, supporting: [], contradicting: [], note: "" }], frames: [], provenance: [],
} as unknown as TechnicalBrief);

test("the recommendation fills the underlying, option and quant fields and qualifies only in agreement", () => {
  const c = chainFx("2027-01-26", 0.2, 1000, { provenance: prov({ source: "broker:test", freshness: "real-time", entitlement: "broker-licensed" as never }) });
  const a = analyzeContract(c, 1000, "CE", UP, { capital: 500_000, riskPct: 2, holdingDays: 5, definedRiskOnly: true } as never)!;
  const cand = candidates([c], "CE", UP).find((x) => x.strike === 1000)!;
  const r = recommendation(a, cand, brief("qualified", "bullish"), 20);
  assert.equal(r.option.id, "NFO:OPT:TESTCO:2027-01-26:1000:CE");
  assert.equal(r.option.side, "BUY");
  assert.ok(r.underlying.t1! < r.underlying.t2! && r.underlying.t2! < r.underlying.t3!);
  assert.equal(r.quant.breakevenAtExpiry, Math.round((1000 + (r.option.entryPremium!.low + r.option.entryPremium!.high) / 2) * 100) / 100);
  assert.match(r.quant.worthlessIf, /at or below 1000/);
  assert.ok(r.disclosures.includes("A stop-loss is not a guarantee against a larger loss."));
  if (a.buy.status === "ENTER IF CONFIRMED" || a.buy.status === "WAIT FOR CONFIRMATION") assert.equal(r.status, "qualified");
  assert.equal(recommendation(a, cand, brief("qualified", "bearish"), 20).status, "not-qualified", "the profile opposes the call");
  assert.notEqual(recommendation(a, cand, brief("not-qualified", null), 20).status, "qualified");
  assert.notEqual(recommendation(a, { ...cand, feasibility: "unlikely" }, brief("qualified", "bullish"), 20).status, "qualified", "an unlikely target never qualifies");
});

function bars(n: number, drift: number, start: number): Bar[] {
  const out: Bar[] = [];
  let c = start;
  for (let i = 0; i < n; i++) { c *= 1 + drift + 0.004 * Math.sin(i / 3); out.push({ t: Date.UTC(2025, 11, 1) / 1000 + (i - n + 388) * 86400, o: c * 0.998, h: c * 1.01, l: c * 0.99, c, v: 2_000_000 }); }
  return out;
}
function sources(o: { chain?: boolean; stale?: boolean } = {}): ContextSources {
  return {
    instrument: (req) => resolveRequest(req, async (id) => (id === "NSE:TESTCO" || id === "NSEIDX:NIFTY 50" ? { id, name: id, industry: null, foEligible: id === "NSE:TESTCO" } : null)),
    dailyBars: async (series) => ({ value: bars(300, 0.002, 1000), provenance: prov(o.stale ? { freshness: "stale" } : { source: `test-eod:${series}` }) }),
    breadth: async () => null, sectorPerformance: async () => null,
    chain: async () => (o.chain === false ? null : { chain: chainFx("2026-12-29"), source: "eod" as const, eodChains: [chainFx("2026-12-29"), chainFx("2027-01-26")], expiries: ["2026-12-29", "2027-01-26"] }),
    futures: async () => ({ value: [], provenance: prov({ source: "nse-fo-bhavcopy" }) }), fundamentals: async () => null,
    recommendations: async () => ({ ready: true, recs: [] }),
  };
}

test("the research selects across expiries, hides levels unless actionable, and never qualifies EOD or blocked data", async () => {
  const b = await optionsResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources(), NOW), "positional", true);
  if ("error" in b) throw new Error(b.error);
  assert.ok(new Set([...b.calls, ...b.puts].map((c) => c.expiry)).size === 2);
  assert.ok(b.chain && b.chain.term.length === 2);
  assert.equal(b.regime.ivRank, null, "no IV history, no IV rank");
  assert.ok(b.selected && b.recommendation);
  assert.notEqual(b.recommendation!.status, "qualified", "end-of-day chains are watched at most");
  assert.equal(b.greeks.length, 9);
  assert.ok(b.scenarios.length >= 10 && b.payoff.length > 10);
  assert.ok(b.selling.every((x) => x.disclosures.length > 0));
  assert.ok(b.strategies.every((s) => s.risk === "defined"), "only defined-risk structures are researched");
  assert.match(b.views.manual, /^\/agent\/contract\?symbol=TESTCO&expiry=/);
  const off = await optionsResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources(), NOW), "positional", false);
  if ("error" in off) throw new Error(off.error);
  assert.equal(off.recommendation!.option.entryPremium, null);
  assert.equal(off.recommendation!.option.premiumStop, null);
  assert.equal(off.recommendation!.underlying.t1, null);
  assert.equal(off.recommendation!.quant.lossAtStopPerLot, null);
  assert.equal(off.recommendation!.underlying.invalidation, null, "the stop is not exposed under another name");
  assert.equal(off.recommendation!.option.trailing, "withheld"); assert.equal(off.recommendation!.option.timeExit, "withheld");
  assert.ok(off.strategies.length > 0 && off.strategies.every((s) => s.legs.length === 0), "strategy legs are withheld with the levels");
  for (const t of [...off.recommendation!.unmet, ...off.selling.flatMap((x) => x.reasons)]) assert.doesNotMatch(t, /\d\.\d{2}\b(?!%)/, `no level in "${t}"`);
  const np = await optionsResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources(), NOW), "positional", true, false);
  if ("error" in np) throw new Error(np.error);
  assert.equal(np.recommendation!.quant.lots, null); assert.equal(np.recommendation!.quant.capitalRequired, null);
  assert.ok(np.greeks.every((g) => g.perPosition === null), "the personalised gate hides position sizing");
  assert.ok(np.strategies.every((s) => s.lots === null));
  assert.equal(b.views.contract, null, "the pure research never guesses a contract chart; the server resolves the token");
  const st = await optionsResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources({ stale: true }), NOW), "intraday", true);
  if ("error" in st) throw new Error(st.error);
  assert.ok(st.verification.blocking.length > 0);
  if (st.recommendation) { assert.ok(!["qualified", "watch"].includes(st.recommendation.status)); assert.equal(st.recommendation.option.premiumStop, null); }
  const none = await optionsResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources({ chain: false }), NOW), "positional", true);
  if ("error" in none) throw new Error(none.error);
  assert.equal(none.selected, null);
  assert.deepEqual(none.calls, []);
});

test("XI.10 upgrades the Options Agent on the existing engines and keeps the boundaries", () => {
  const src = readFileSync("lib/intelligence/xi/options-research.ts", "utf8");
  for (const re of [/analyzeContract\(/, /quickView\(/, /ctx\.strategyRanking\(\)/, /bsVannaCharm\(/, /profileResearch\(ctx/]) assert.match(src, re);
  assert.doesNotMatch(src, /placeOrder|\/orders/i);
  assert.match(src, /definedRiskOnly: true/);
  assert.match(readFileSync("app/(terminal)/agent/xintelligence/options/page.tsx", "utf8"), /if \(!isAdmin\(user\)\) notFound\(\)/);
  assert.match(readFileSync("app/api/agent/xintelligence/options/route.ts", "utf8"), /adminHandler/);
  const server = readFileSync("lib/intelligence/xi/options-server.ts", "utf8");
  assert.match(server, /optionsResearch\(ctx, horizon, g\.actionable, g\.personalized\)/);
  assert.match(server, /contractChartHref\("NFO", rows\[0\]\?\.token\)/, "the contract chart uses the contract-master token");
  assert.match(readFileSync("components/agent/agent-app.tsx", "utf8"), /\/agent\/xintelligence\/options/, "the existing Options Agent links to the upgrade");
  assert.match(readFileSync("components/intelligence/fo-detail.tsx", "utf8"), /theoretical/, "the existing payoff chart draws the pre-expiry curve");
});
