import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeInvestment } from "../lib/intelligence/fundamentals/analysis.ts";
import { parseFundamentals, type Company, type Period } from "../lib/intelligence/fundamentals/dataset.ts";
import {
  announcements, capitalise, combineWithTechnical, datasetProvenance, dividendMethod, gordon, governance, industryGrowth, ownership, peerTable,
  quantile, statements, usablePeers, valuation, valueFromMultiple, COMBINE_RULE, MIN_METHODS,
} from "../lib/intelligence/xi/valuation.ts";
import { verify } from "../lib/intelligence/xi/master.ts";

/** Test fixture only: arithmetic statements, not any company's figures. */
function period(year: number, k: number, over: Partial<Period> = {}): Period {
  return {
    period: `FY${year}`, periodEnd: `${year}-03-31`, reportedAt: `${year}-05-15`, type: "annual", consolidated: true,
    revenue: 1000 * k, ebitda: 200 * k, operatingProfit: 150 * k, netProfit: 100 * k, eps: 10 * k, operatingCashFlow: 120 * k, capex: 40 * k,
    totalDebt: 200, cash: 100, equity: 800 * k, interestExpense: 10, sharesOutstanding: 10, dividendsPerShare: 4 * k, currentAssets: 500, currentLiabilities: 300, ...over,
  };
}
const company = (over: Partial<Company> = {}): Company => ({
  name: "Fixture Co", industry: "Widgets",
  periods: [period(2021, 1), period(2022, 1.1), period(2023, 1.21), period(2024, 1.331), period(2025, 1.4641)],
  ...over,
});
const peerCo = (k: number) => ({ ...company(), name: `Peer ${k}`, periods: [period(2024, k), period(2025, k * 1.1)] });
const ASOF = "2025-12-01";
function run(price: number, c = company(), peers = [1, 1.2, 0.9, 1.1].map((k, i) => ({ symbol: `P${i}`, company: peerCo(k), price: 150 * k }))) {
  const hp = { "2021-03-31": 120, "2022-03-31": 140, "2023-03-31": 150, "2024-03-31": 170 };
  const a = analyzeInvestment({ symbol: "FIX", company: c, price, priceDate: ASOF, asOf: ASOF, peers, historicalPrices: hp });
  return { a, v: valuation({ company: c, asOf: ASOF, price, analysis: a, peers, historicalPrices: hp }) };
}

test("the dataset accepts institutional holdings, holding history and announcements, and rejects bad ones", () => {
  const base = { format: "txp-fundamentals", version: 1, revision: "r1", provider: { id: "test", name: "Test", source: { name: "fixture" }, retrievedAt: "2025-12-01" } };
  const ok = parseFundamentals({ ...base, companies: { FIX: company({ shareholding: { asOf: "2025-09-30", promoterPct: 50, pledgedPct: 0, fiiPct: 20, diiPct: 15 }, shareholdingHistory: [{ asOf: "2025-06-30", promoterPct: 52, fiiPct: 18 }], announcements: [{ date: "2025-10-01", category: "Results", title: "Q2 results", source: "NSE filing" }, { date: "2025-11-01", category: "Board", title: "Dividend", source: "NSE filing" }] }) } });
  assert.equal(ok.companies.FIX.announcements![0].date, "2025-11-01", "announcements newest first");
  assert.throws(() => parseFundamentals({ ...base, companies: { FIX: company({ shareholding: { asOf: "2025-09-30", promoterPct: 150, pledgedPct: 0 } }) } }), /between 0 and 100/);
  assert.throws(() => parseFundamentals({ ...base, companies: { FIX: company({ announcements: [{ date: "x", category: "", title: "", source: "" }] }) } }), /announcements need/);
});

test("statements cover every published period with ratios from the investment engine", () => {
  const rows = statements(company().periods);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].ratios.revenueGrowth, null);
  assert.equal(rows[1].ratios.revenueGrowth, 0.1);
  assert.equal(rows[4].cashFlow.free, Math.round((120 - 40) * 1.4641 * 100) / 100);
  assert.equal(rows[4].balance.bookValuePerShare, Math.round((800 * 1.4641) / 10 * 100) / 100);
});

test("relative valuation needs three comparables and applies the 25th / median / 75th percentile multiple", () => {
  const p = company().periods.at(-1)!;
  assert.equal(valueFromMultiple("pe", 20, p), 20 * p.eps);
  assert.equal(valueFromMultiple("evEbitda", 10, p), (10 * p.ebitda - 100) / 10);
  assert.equal(valueFromMultiple("pe", 20, { ...p, eps: -1 }), null, "no P/E value on a loss");
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  const { v } = run(150);
  const pe = v.methods.find((m) => m.id === "pe-peers")!;
  assert.equal(pe.applicable, true);
  assert.ok(pe.values!.bear! <= pe.values!.base! && pe.values!.base! <= pe.values!.bull!);
  const two = run(150, company(), [{ symbol: "P1", company: peerCo(1), price: 150 }, { symbol: "P2", company: peerCo(1.1), price: 160 }]).v;
  assert.equal(two.methods.find((m) => m.id === "pe-peers")!.applicable, false);
  assert.match(two.methods.find((m) => m.id === "pe-peers")!.reason, /at least 3/);
  assert.equal(v.methods.find((m) => m.id === "pe-history")!.applicable, true, "four past period ends with closes");
});

test("the dividend model applies only with three years of dividends and a 30–90% payout", () => {
  assert.equal(gordon(4, 0.12, 0.05)!.toFixed(4), (4 * 1.05 / 0.07).toFixed(4));
  assert.equal(capitalise(-5, 0.12, 0.05, 0, 10), null);
  const ok = dividendMethod(company().periods, 0.12);
  assert.equal(ok.applicable, true, ok.reason);
  const noDiv = company({ periods: company().periods.map((p, i) => (i === 3 ? { ...p, dividendsPerShare: 0 } : p)) });
  assert.match(dividendMethod(noDiv.periods, 0.12).reason, /not paid in each of the last three/);
  const lowPayout = company({ periods: company().periods.map((p) => ({ ...p, dividendsPerShare: 0.5 })) });
  assert.match(dividendMethod(lowPayout.periods, 0.12).reason, /payout ratio/);
});

test("scenarios take the median per family and average the families; one method is not enough", () => {
  const { v } = run(150);
  assert.equal(v.sufficient, true);
  const fam = (f: "intrinsic" | "relative") => v.families[f].base!;
  assert.equal(v.scenarios!.base, Math.round(((fam("intrinsic") + fam("relative")) / 2) * 100) / 100);
  assert.ok(v.scenarios!.bear! <= v.scenarios!.base! && v.scenarios!.base! <= v.scenarios!.bull!);
  // Negative free cash flow, no dividends, no peers, no history: only P/E-free methods fail → insufficient.
  const thin = company({ periods: company().periods.map((p) => ({ ...p, capex: p.operatingCashFlow + 10, dividendsPerShare: 0 })) });
  const a = analyzeInvestment({ symbol: "FIX", company: thin, price: 150, priceDate: ASOF, asOf: ASOF, peers: [], historicalPrices: {} });
  const t = valuation({ company: thin, asOf: ASOF, price: 150, analysis: a, peers: [], historicalPrices: {} });
  assert.equal(t.sufficient, false);
  assert.equal(t.scenarios, null);
  assert.match(t.insufficientReason!, new RegExp(`at least ${MIN_METHODS}`));
  assert.equal(t.verdict.label, "insufficient");
});

test("the verdict compares the price with the base value at ±15%", () => {
  const base = run(150).v.scenarios!.base!;
  assert.equal(run(base * 0.7).v.verdict.label, "below base value");
  assert.equal(run(base * 1.0).v.verdict.label, "near base value");
  assert.equal(run(base * 1.4).v.verdict.label, "above base value");
});

test("point in time: statements published after the research date are never read", () => {
  const c = company({ periods: [...company().periods, period(2026, 3, { reportedAt: "2026-05-15", periodEnd: "2026-03-31" })] });
  const { v } = run(150, c);
  const same = run(150).v;
  assert.deepEqual(v.scenarios, same.scenarios);
  assert.equal(statements(c.periods.filter((p) => p.reportedAt <= ASOF)).length, 5);
});

test("technical signals change timing only: the thesis is the same whatever the technical result", () => {
  const f = { status: "ANALYSED" as const, verdict: { label: "below base value" as const, deviation: -0.3, note: "Price is 30% below the base value." }, flags: [] };
  const tech = [
    null,
    { status: "qualified" as const, direction: "bullish" as const, summary: "Qualified bullish." },
    { status: "qualified" as const, direction: "bearish" as const, summary: "Qualified bearish." },
    { status: "insufficient" as const, direction: null, summary: "Insufficient." },
  ];
  const out = tech.map((t) => combineWithTechnical(f, t));
  assert.ok(out.every((c) => c.thesis === "supportive"), "a short-term signal never invalidates the thesis");
  assert.deepEqual(out.map((c) => c.timing), ["not available", "favourable", "unfavourable", "neutral"]);
  assert.match(out[2].summary, /thesis stands/);
  assert.match(out[2].timingReason, /not the thesis/);
  assert.equal(out[0].rule, COMBINE_RULE);
  assert.equal(combineWithTechnical({ ...f, verdict: { label: "above base value", deviation: 0.3, note: "x" } }, tech[1]).thesis, "unsupportive");
  assert.equal(combineWithTechnical({ ...f, flags: ["a", "b", "c"] }, tech[1]).thesis, "unsupportive");
});

test("ownership, governance, peers, industry growth and announcements report what the dataset holds and nothing more", () => {
  const c = company({
    shareholding: { asOf: "2025-09-30", promoterPct: 47, pledgedPct: 12, fiiPct: 21, diiPct: null },
    shareholdingHistory: [{ asOf: "2025-06-30", promoterPct: 50, fiiPct: 19 }],
    governance: { asOf: "2025-05-15", auditorObservations: ["Emphasis of matter on receivables"], contingentLiabilities: 500 },
    announcements: [{ date: "2026-01-10", category: "Results", title: "Later", source: "NSE" }, { date: "2025-11-01", category: "Board", title: "Dividend", source: "NSE" }],
  });
  const o = ownership(c, ASOF).indicators;
  assert.equal(o[0].status, "caution", "promoters sold 3 points");
  assert.equal(o[1].status, "caution", "pledge above 10%");
  assert.match(o[2].note, /\+2 pts/);
  assert.equal(o[3].status, "unknown");
  const g = governance(c, c.periods);
  assert.equal(g.find((x) => x.name === "Auditor observations")!.status, "caution");
  assert.equal(g.find((x) => x.name.startsWith("Contingent"))!.status, "caution");
  assert.equal(ownership(company(), ASOF).indicators[0].status, "unknown");
  assert.equal(governance(company(), company().periods)[0].status, "unknown");
  const an = announcements(c, ASOF);
  assert.deepEqual(an.items.map((x) => x.title), ["Dividend"], "announcements after the research date are left out");
  assert.equal(announcements(company(), ASOF).available, false);
  const ig = industryGrowth("Widgets", [company(), peerCo(1), peerCo(2), peerCo(3)], ASOF);
  assert.equal(ig.companies, 4);
  assert.equal(ig.revenueGrowth, Math.round(((1464.1 + 1100 + 2200 + 3300) / (1331 + 1000 + 2000 + 3000) - 1) * 10000) / 10000);
  assert.equal(industryGrowth("Widgets", [company(), peerCo(1)], ASOF).revenueGrowth, null);
  const pt = peerTable({ symbol: "FIX", company: company(), price: 150 }, [{ symbol: "P1", company: peerCo(1), price: 150 }], ASOF);
  assert.equal(pt[0].isSubject, true);
  assert.equal(pt[1].pe, Math.round((150 / 11) * 100) / 100);
});

test("synthetic datasets are blocked by verification and old statements count as stale", () => {
  const provider = { id: "synthetic-fixture", name: "Synthetic fixture", source: { name: "test" }, retrievedAt: "2025-12-01" };
  const syn = datasetProvenance({ company: company(), provider }, ASOF, new Date("2025-12-01T12:00:00Z"));
  assert.ok(verify([], [syn]).blocking.some((b) => /Synthetic/.test(b)));
  const real = { ...provider, id: "licensed" , name: "Licensed" };
  assert.equal(datasetProvenance({ company: company(), provider: real }, ASOF, new Date("2025-12-01T12:00:00Z")).freshness, "delayed");
  assert.equal(datasetProvenance({ company: company(), provider: real }, "2027-01-01", new Date("2027-01-01T12:00:00Z")).freshness, "stale", "no annual report for over 15 months");
});

test("XI.07 reuses the investment engine and keeps the owner-only, research-only boundaries", () => {
  const v = readFileSync("lib/intelligence/xi/valuation.ts", "utf8");
  assert.match(v, /from "..\/fundamentals\/analysis.ts"/);
  assert.doesNotMatch(v, /function dcfValue|function reverseDcf/, "the DCF is not reimplemented");
  const server = readFileSync("lib/intelligence/xi/valuation-server.ts", "utf8");
  assert.match(server, /analyzeInvestment\(/);
  assert.match(server, /loadInvestmentInputs\(/);
  assert.match(server, /"investment", now/, "timing comes from the XI.06 investment profile");
  assert.match(server, /ds = dataset \? verify\(\[\], \[dataset\]\)/, "statements are verified apart from the price sessions");
  assert.doesNotMatch(v, /₹\$\{p\.(eps|dividendsPerShare|ebitda)\}/, "per-share figures in the text are rounded");
  assert.match(readFileSync("app/api/intelligence/investment/analyze/route.ts", "utf8"), /loadInvestmentInputs\(/, "Investment AI shares the loader");
  for (const s of [v, server]) assert.doesNotMatch(s, /placeOrder|\/orders/i);
  assert.match(readFileSync("app/(terminal)/agent/xintelligence/fundamentals/page.tsx", "utf8"), /if \(!isAdmin\(user\)\) notFound\(\)/);
  assert.match(readFileSync("app/api/agent/xintelligence/fundamentals/route.ts", "utf8"), /adminHandler/);
  assert.match(readFileSync("lib/intelligence/xi/agents.ts", "utf8"), /Valuation \(XI\.07\)/);
  assert.ok(readFileSync("app/(terminal)/ai-intelligence/investment/page.tsx", "utf8").length > 0, "the existing Investment AI page is kept");
});

test("peers with synthetic or stale statements, or a stale close, are left out of the relative valuation", () => {
  const now = new Date("2025-12-01T12:00:00Z");
  const good = { source: "nse-equity-bhavcopy", exchangeTime: "2025-12-01", receivedAt: "", ageSeconds: 0, freshness: "eod" as const, entitlement: "public-eod" as const, missing: [], validation: "valid" as const };
  const licensed = { id: "licensed", name: "Licensed", source: { name: "filings" }, retrievedAt: "2025-12-01" };
  const peer = (symbol: string, over: Record<string, unknown> = {}) => ({ symbol, company: peerCo(1), price: 150, provider: licensed, priceProvenance: good, ...over });
  const { usable, excluded } = usablePeers([
    peer("OK1"), peer("OK2"),
    peer("SYN", { provider: { ...licensed, id: "synthetic-x" } }),
    peer("OLD", { company: { ...peerCo(1), periods: [period(2022, 1), period(2023, 1.1)] } }),
    peer("STALEPX", { priceProvenance: { ...good, freshness: "stale" } }),
    peer("BADPX", { priceProvenance: { ...good, validation: "invalid" } }),
  ], ASOF, now);
  assert.deepEqual(usable.map((p) => p.symbol), ["OK1", "OK2"]);
  assert.deepEqual(excluded.map((p) => p.symbol), ["SYN", "OLD", "STALEPX", "BADPX"]);
  assert.match(excluded[0].reason, /synthetic/);
  assert.match(excluded[1].reason, /stale/);
  const server = readFileSync("lib/intelligence/xi/valuation-server.ts", "utf8");
  assert.match(server, /usablePeers\(inp\.peers, asOf, now\)/);
  assert.doesNotMatch(server, /peers: inp\.peers/, "unscreened peers never reach the valuation");
  assert.match(readFileSync("lib/intelligence/xi/agents.ts", "utf8"), /usablePeers\(await ctx\.peers\(\)/);
});

test("an equity-value shortfall is nil, never negative, and every scenario uses the same method sample", () => {
  assert.equal(capitalise(1, 0.12, 0.05, 1000, 10), 0, "net debt above the capitalised value leaves nil equity");
  const heavy = (y: number, k: number) => period(y, k, { operatingCashFlow: 41, capex: 40, totalDebt: 1100, cash: 100, sharesOutstanding: 10, dividendsPerShare: 4 });
  const c = company({ periods: [heavy(2021, 1), heavy(2022, 1.1), heavy(2023, 1.21), heavy(2024, 1.331), heavy(2025, 1.4641)] });
  const { v } = run(150, c, []);
  for (const m of v.methods.filter((x) => x.applicable)) {
    const t = m.values!;
    assert.ok(t.bear! >= 0 && t.bear! <= t.base! && t.base! <= t.bull!, `${m.id} ordered and non-negative: ${JSON.stringify(t)}`);
  }
  for (const f of Object.values(v.families)) if (f.methods) assert.ok(f.bear! <= f.base! && f.base! <= f.bull!, JSON.stringify(f));
  if (v.scenarios) assert.ok(v.scenarios.bear! <= v.scenarios.base! && v.scenarios.base! <= v.scenarios.bull!);
  if (v.verdict.label === "below base value") assert.ok(v.scenarios!.base! > 150, "undervaluation needs a positive base above the price");
  assert.ok(v.verdict.deviation === null || v.verdict.deviation > -1, "deviation can never exceed −100%");
  const src = readFileSync("lib/intelligence/xi/valuation.ts", "utf8");
  assert.match(src, /base case leaves no equity value/);
});

test("technical-source blockers withhold only the timing, never the fundamental thesis", () => {
  const server = readFileSync("lib/intelligence/xi/valuation-server.ts", "utf8");
  assert.match(server, /verify\(\[\], \[inp\.priceProvenance\]\)/, "the thesis is verified on the cash close");
  assert.match(server, /thesisBlock = \[\.\.\.fv\.blocking, \.\.\.\(ds\?\.blocking/);
  assert.match(server, /Timing only: /);
  assert.doesNotMatch(server, /verify\(\[\], prov\)/, "technical provenance is not merged into the thesis check");
  const c = combineWithTechnical({ status: "ANALYSED", verdict: { label: "below base value", deviation: -0.3, note: "Price 30% below base." }, flags: [] }, { status: "insufficient", direction: null, summary: "Timing withheld." });
  assert.equal(c.thesis, "supportive");
  assert.equal(c.timing, "neutral");
});

test("the XI.04 Equity agent screens the subject's statements before showing quality or valuation evidence", async () => {
  const { ResearchContext } = await import("../lib/intelligence/xi/context.ts");
  const { SPECIALISTS } = await import("../lib/intelligence/xi/agents.ts");
  const now = new Date("2025-12-01T12:00:00Z");
  const bars = Array.from({ length: 300 }, (_, i) => { const c = 150 * (1 + 0.001 * i); return { t: Date.UTC(2025, 0, 1) / 1000 + i * 86400 - 60 * 86400, o: c, h: c * 1.01, l: c * 0.99, c, v: 1e6 }; });
  const src = (providerId: string) => ({
    instrument: async () => ({ id: "NSE:FIX", assetClass: "equity", symbol: "FIX", name: "Fixture", industry: null, series: "NSE:FIX", underlying: null }),
    dailyBars: async () => ({ value: bars, provenance: { source: "test-eod", exchangeTime: "2025-12-01", receivedAt: "", ageSeconds: 0, freshness: "eod", entitlement: "public-eod", missing: [], validation: "valid" } }),
    fundamentals: async () => ({ symbol: "FIX", company: company(), provider: { id: providerId, name: providerId, source: { name: "test" }, retrievedAt: "2025-12-01" } }),
    peers: async () => [], chain: async () => null, futures: async () => null, breadth: async () => null, sectorPerformance: async () => null,
    recommendations: async () => ({ ready: false, recs: [] }),
  }) as never;
  const run = async (id: string) => SPECIALISTS.equity!(new ResearchContext({ symbol: "FIX", assetClass: "equity" }, src(id), now), new Map());
  const syn = await run("synthetic-fixture");
  assert.ok(!syn.evidence.some((e) => /Valuation \(XI\.07\)|ROE/.test(e.label)), "synthetic statements give no quality or valuation evidence");
  assert.ok(syn.missing.some((m) => /fundamentals withheld: .*Synthetic/i.test(m)));
  assert.ok(verify([{ ...syn, durationMs: 0 }]).blocking.length > 0, "the orchestrator sees the synthetic statements");
  const ok = await run("licensed");
  assert.ok(ok.evidence.some((e) => e.label === "ROE"), "verified statements are used");
  assert.ok(ok.provenance.some((p) => p.entitlement !== "synthetic"));
});
