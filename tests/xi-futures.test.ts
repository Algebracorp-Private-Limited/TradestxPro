import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Provenance } from "../lib/intelligence/core/types.ts";
import type { Bar, EodFutureRow } from "../lib/intelligence/market-data/data.ts";
import type { FuturesAnalysis } from "../lib/intelligence/futures/analyze.ts";
import { ResearchContext, type ContextSources } from "../lib/intelligence/xi/context.ts";
import { resolveRequest } from "../lib/intelligence/xi/resolve.ts";
import { basisChange, contractRows, futuresOpportunity, futuresResearch, positioning, rollover } from "../lib/intelligence/xi/futures-research.ts";
import type { TechnicalBrief } from "../lib/intelligence/xi/mtf-research.ts";

const NOW = new Date("2026-12-24T06:00:00Z");
const TODAY = "2026-12-24";
const prov = (over: Partial<Provenance> = {}): Provenance => ({ source: "test-eod", exchangeTime: "2026-12-23T10:00:00.000Z", receivedAt: NOW.toISOString(), ageSeconds: 0, freshness: "eod", entitlement: "public-eod", missing: [], validation: "valid", ...over });
/** Test fixture rows, not market data. */
const row = (expiry: string, close: number, prevClose: number, oi: number, oiChange: number, over: Partial<EodFutureRow> = {}): EodFutureRow => ({ underlying: "TESTCO", inst: "STF", expiry, close, prevClose, settle: close, underlyingPx: 1000, oi, oiChange, contracts: 500, lot: 250, d: "2026-12-23", ...over });

test("the positioning matrix follows the programme and is labelled an inference", () => {
  assert.equal(positioning(1, 10)!.label, "long buildup");
  assert.equal(positioning(-1, 10)!.label, "short buildup");
  assert.equal(positioning(1, -10)!.label, "short covering");
  assert.equal(positioning(-1, -10)!.label, "long unwinding");
  assert.equal(positioning(0, 10)!.label, "no change");
  assert.equal(positioning(null, 10), null);
  assert.match(readFileSync("lib/intelligence/xi/futures-positioning.ts", "utf8"), /not proof of any participant's intention/);
});

test("every expiry gets its own row, and rollover is the share of OI beyond the near month", () => {
  const rows = contractRows("TESTCO", [row("2027-01-28", 1012, 1000, 300, 50), row("2026-12-30", 1005, 1010, 700, -100), row("2026-11-27", 990, 980, 5, 0)], 1000, TODAY);
  assert.deepEqual(rows.map((r) => r.expiry), ["2026-12-30", "2027-01-28"], "expired contracts drop out; near first");
  assert.equal(rows[0].id, "NFO:FUT:TESTCO:2026-12-30");
  assert.equal(rows[0].positioning!.label, "long unwinding");
  assert.equal(rows[1].positioning!.label, "long buildup");
  assert.equal(rows[0].basis, 5);
  const ro = rollover(rows);
  assert.equal(ro.pct, 30);
  assert.equal(ro.aggregate!.label, "long unwinding", "near price down, total OI down (−100 + 50)");
  assert.equal(rollover(rows.slice(0, 1)).pct, null);
});

test("basis expansion and contraction compare with the previous session's basis", () => {
  assert.equal(basisChange({ price: 1010, prevClose: 1004 }, 1000, 1000).state, "expanding");
  assert.equal(basisChange({ price: 1002, prevClose: 1008 }, 1000, 1000).state, "contracting");
  const flip = basisChange({ price: 995, prevClose: 1002 }, 1000, 1000);
  assert.match(flip.note, /flipped to a discount/);
  assert.equal(basisChange({ price: 1010, prevClose: null }, 1000, 1000).state, null, "no previous futures close, no comparison");
});

const analysis = (over: Partial<FuturesAnalysis> = {}): FuturesAnalysis => ({
  underlying: "TESTCO", status: "WAIT FOR CONFIRMATION", missing: [], near: { expiry: "2026-12-30", price: 1005, lot: 250, daysToExpiry: 6, oi: 700, oiChange: 100, priceChangePct: 0.5 }, next: null, spot: 1000,
  basis: 5, basisPct: 0.5, annualisedCarryPct: 30, rollSpread: null, rollNote: null, pattern: null,
  plan: { side: "LONG", entryTrigger: 1010, stop: 990, target: 1040, target2: 1060, rewardRisk: 1.5, sizing: { quantity: 250, lots: 1, capitalUsed: 252500, plannedRisk: 5000, limitedBy: "risk", reasons: [] }, costs: null, maxTheoreticalLoss: "", timeExit: "" },
  score: 70, scoreNote: "", reasons: ["trend favours a long position"], disclosures: ["Futures losses are not limited to the margin deposited."], executionValidated: false, requiredMargin: null, provenance: prov(), ...over,
});
const brief = (status: "qualified" | "not-qualified" | "insufficient", direction: "bullish" | "bearish" | null): TechnicalBrief => ({
  qualification: { status, direction, summary: `${status} ${direction ?? ""}`.trim(), unmet: [], evaluated: 5, supporting: [], opposing: [] },
  votes: [{ group: "trend", label: "Trend", tf: "1D", lean: direction ?? "neutral", directional: true, supporting: [], contradicting: [], note: "" }], frames: [], provenance: [],
} as unknown as TechnicalBrief);
const near = (oiChange: number, chg = 0.5) => contractRows("TESTCO", [row("2026-12-30", 1000 * (1 + chg / 100), 1000, 700, oiChange)], 1000, TODAY)[0];

test("a futures plan qualifies only with the engine, the profile and the positioning in agreement", () => {
  const q = futuresOpportunity("swing", analysis(), brief("qualified", "bullish"), near(100), TODAY);
  assert.equal(q.status, "qualified");
  assert.equal(q.contract!.id, "NFO:FUT:TESTCO:2026-12-30");
  assert.deepEqual(q.perLot && { loss: q.perLot.lossAtStop, t1: q.perLot.profitT1, notional: q.perLot.notional }, { loss: 5000, t1: 7500, notional: 252500 });
  assert.equal(q.margin.verified, false);
  assert.ok(q.supporting.some((x) => /long buildup/.test(x)));
  assert.ok(q.reversal.length >= 3);
  assert.ok(q.risk.some((x) => /not a guarantee/.test(x)));
  assert.equal(futuresOpportunity("swing", analysis(), brief("qualified", "bullish"), near(100, -0.5), TODAY).status, "watch", "a short buildup against a long is not qualified");
  assert.equal(futuresOpportunity("swing", analysis(), brief("not-qualified", null), near(100), TODAY).status, "watch");
  assert.equal(futuresOpportunity("swing", analysis(), brief("qualified", "bearish"), near(100), TODAY).status, "not-qualified");
  assert.equal(futuresOpportunity("swing", analysis({ status: "WATCHLIST" }), brief("qualified", "bullish"), near(100), TODAY).status, "watch", "end-of-day data is watched, never qualified");
  assert.equal(futuresOpportunity("swing", analysis({ near: { ...analysis().near!, daysToExpiry: 2 } }), brief("qualified", "bullish"), near(100), TODAY).status, "watch", "near expiry moves to the next month");
  assert.equal(futuresOpportunity("swing", null, null, null, TODAY).status, "insufficient");
});

function bars(n: number, drift: number, start: number): Bar[] {
  const out: Bar[] = [];
  let c = start;
  for (let i = 0; i < n; i++) { c *= 1 + drift + 0.004 * Math.sin(i / 3); out.push({ t: Date.UTC(2025, 11, 1) / 1000 + (i - n + 388) * 86400, o: c * 0.998, h: c * 1.01, l: c * 0.99, c, v: 2_000_000 }); }
  return out;
}
function sources(o: { futures?: EodFutureRow[]; stale?: boolean } = {}): ContextSources {
  return {
    instrument: (req) => resolveRequest(req, async (id) => (id === "NSE:TESTCO" || id === "NSEIDX:NIFTY 50" ? { id, name: id, industry: id.startsWith("NSE:") ? "Information Technology" : null, foEligible: id === "NSE:TESTCO" } : null)),
    dailyBars: async (series) => ({ value: bars(300, 0.002, 1000), provenance: prov(o.stale ? { freshness: "stale" } : { source: `test-eod:${series}` }) }),
    breadth: async () => null, sectorPerformance: async () => null, chain: async () => null,
    futures: async () => ({ value: o.futures ?? [], provenance: prov({ source: "nse-fo-bhavcopy" }) }), fundamentals: async () => null,
    recommendations: async () => ({ ready: true, recs: [] }),
  };
}

test("the research lists every contract, hides levels unless actionable, and never qualifies blocked data", async () => {
  const fut = [row("2026-12-30", 1005, 1000, 700, 100), row("2027-01-28", 1012, 1006, 300, 20)];
  const b = await futuresResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources({ futures: fut }), NOW), true);
  if ("error" in b) throw new Error(b.error);
  assert.equal(b.contracts.length, 2);
  assert.equal(b.rollover.pct, 30);
  assert.deepEqual(b.opportunities.map((o) => o.horizon), ["swing", "positional"]);
  assert.ok(b.opportunities.every((o) => o.status !== "qualified"), "end-of-day futures are watched at most");
  const off = await futuresResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources({ futures: fut }), NOW), false);
  if ("error" in off) throw new Error(off.error);
  for (const o of off.opportunities) { assert.equal(o.entryTrigger, null); assert.equal(o.stop, null); assert.deepEqual(o.targets, []); assert.equal(o.perLot?.lossAtStop ?? null, null); assert.ok(o.reversal.every((x) => !/\d{3,}/.test(x)), "no stop level in the reversal text"); for (const t of [o.thesis, ...o.unmet, ...o.contradicting]) assert.doesNotMatch(t, /\d\.\d{2}\b/, `no level in "${t}"`); }
  const np = await futuresResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources({ futures: fut }), NOW), true, false);
  if ("error" in np) throw new Error(np.error);
  assert.ok(np.opportunities.every((o) => o.sizing === null), "the personalised gate hides sizing");
  const st = await futuresResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources({ futures: fut, stale: true }), NOW), true);
  if ("error" in st) throw new Error(st.error);
  assert.ok(st.verification.blocking.length > 0);
  assert.ok(st.opportunities.every((o) => o.status !== "qualified" && o.status !== "watch"));
  const none = await futuresResearch(new ResearchContext({ symbol: "testco", assetClass: "equity" }, sources(), NOW), true);
  if ("error" in none) throw new Error(none.error);
  assert.ok(none.opportunities.every((o) => o.status === "insufficient"));
});

test("XI.09 reuses the futures engine, feeds the Equity and Options agents, and keeps the boundaries", () => {
  const src = readFileSync("lib/intelligence/xi/futures-research.ts", "utf8");
  assert.match(src, /ctx\.futuresAnalysis\(\)/);
  assert.match(src, /profileResearch\(ctx, "swing"/);
  assert.doesNotMatch(src, /placeOrder|\/orders/i);
  assert.doesNotMatch(src, /requiredMargin:\s*\d/, "margin is never estimated");
  const agents = readFileSync("lib/intelligence/xi/agents.ts", "utf8");
  assert.match(agents, /Futures basis and positioning/, "the Options agent reads the futures");
  assert.match(agents, /Positioning \(inference\)/);
  assert.match(readFileSync("lib/intelligence/xi/equity-research.ts", "utf8"), /contractRows\(/, "the Equity agent reads the futures");
  assert.match(readFileSync("app/(terminal)/agent/xintelligence/futures/page.tsx", "utf8"), /if \(!isAdmin\(user\)\) notFound\(\)/);
  assert.match(readFileSync("app/api/agent/xintelligence/futures/route.ts", "utf8"), /adminHandler/);
  assert.match(readFileSync("lib/intelligence/xi/futures-server.ts", "utf8"), /futuresResearch\(ctx, g\.actionable, g\.personalized\)/);
});
