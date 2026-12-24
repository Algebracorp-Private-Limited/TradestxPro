import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Provenance } from "../lib/intelligence/core/types.ts";
import type { Bar } from "../lib/intelligence/market-data/data.ts";
import { AGENTS, runLevels, runOrder } from "../lib/intelligence/xi/registry.ts";
import { runResearch } from "../lib/intelligence/xi/orchestrator.ts";
import { consolidate, verify } from "../lib/intelligence/xi/master.ts";
import { SPECIALISTS, stanceOf, STANCE_THRESHOLD } from "../lib/intelligence/xi/agents.ts";
import { DEFAULT_CONSTRAINTS } from "../lib/intelligence/xi/types.ts";
import { sizePosition } from "../lib/intelligence/risk/sizing.ts";
import { resolveRequest } from "../lib/intelligence/xi/resolve.ts";
import type { ContextSources } from "../lib/intelligence/xi/context.ts";
import type { AgentFinding, AgentId } from "../lib/intelligence/xi/types.ts";

const NOW = new Date("2026-12-24T06:00:00Z");
const prov = (over: Partial<Provenance> = {}): Provenance => ({
  source: "test-eod", exchangeTime: "2026-12-23T10:00:00.000Z", receivedAt: NOW.toISOString(), ageSeconds: 0,
  freshness: "eod", entitlement: "public-eod", missing: [], validation: "valid", ...over,
});

/** Deterministic daily bars with a drift (+ up, − down) and a small wave; test fixtures, not market data. */
function bars(n: number, drift: number, start = 1000): Bar[] {
  const out: Bar[] = [];
  let c = start;
  for (let i = 0; i < n; i++) {
    c = c * (1 + drift + 0.004 * Math.sin(i / 3));
    const t = Date.UTC(2025, 0, 1) / 1000 + i * 86_400;
    out.push({ t, o: c * 0.998, h: c * 1.01, l: c * 0.99, c, v: 2_000_000 + 10_000 * (i % 7) });
  }
  return out;
}

type Calls = Record<string, number>;
function fakeSources(o: { stockDrift?: number; marketDrift?: number; foEligible?: boolean; stale?: boolean; staleVix?: boolean; invalid?: boolean; breadthAsOf?: string; staleNextChain?: boolean; slowBreadth?: number; throwFutures?: boolean } = {}) {
  const calls: Calls = {};
  const hit = (k: string) => (calls[k] = (calls[k] ?? 0) + 1);
  const s: ContextSources = {
    async instrument(req) {
      hit("instrument");
      return resolveRequest(req, async (id) => (id === "NSE:TESTCO" || id === "NSEIDX:NIFTY 50" ? { id, name: id, industry: id.startsWith("NSE:") ? "Information Technology" : null, foEligible: o.foEligible ?? false } : null));
    },
    async dailyBars(series) {
      hit(`bars:${series}`);
      const drift = series === "NSE:TESTCO" ? (o.stockDrift ?? 0.003) : series === "NSEIDX:INDIA VIX" ? 0 : (o.marketDrift ?? 0.002);
      const p = o.stale && series === "NSE:TESTCO" ? { freshness: "stale" as const }
        : o.staleVix && series.includes("VIX") ? { source: "test-vix", freshness: "stale" as const }
        : o.invalid && series === "NSE:TESTCO" ? { source: "test-invalid", validation: "invalid" as const }
        : { source: `test-eod:${series}` };
      return { value: bars(300, drift, series.includes("VIX") ? 14 : 1000), provenance: prov(p) };
    },
    async breadth() {
      hit("breadth");
      if (o.slowBreadth) await new Promise((r) => setTimeout(r, o.slowBreadth));
      if (!o.breadthAsOf) return null;
      const pct = { above: 0, eligible: 0, pct: null };
      return { asOf: o.breadthAsOf, counts: { advances: 600, declines: 400, unchanged: 0, above: { ema20: pct, ema50: pct, ema200: pct } }, sectors: [{ sector: "Information Technology", members: 20, advancePct: 70, avgChangePct: 1.2 }] } as never;
    },
    async sectorPerformance() {
      hit("sectorPerformance");
      return null;
    },
    async chain() {
      hit("chain");
      if (!o.staleNextChain) return null;
      const ch = (expiry: string, p: Provenance) => ({ underlying: "TESTCO", kind: "stock" as const, spot: 1000, expiry, lotSize: 100, rows: [], provenance: p });
      const near = ch("2026-12-29", prov({ source: "broker:test", freshness: "real-time", entitlement: "broker-licensed" as never }));
      return { chain: near, source: "broker" as const, eodChains: [ch("2027-01-26", prov({ source: "test-fo-eod-old", freshness: "stale", exchangeTime: "2026-11-30T10:00:00.000Z" }))], expiries: ["2026-12-29", "2027-01-26"] } as never;
    },
    async futures() {
      hit("futures");
      if (o.throwFutures) throw new Error("futures source down");
      return { value: [], provenance: prov({ missing: ["fo_futures (migration 004)"] }) };
    },
    async fundamentals() {
      hit("fundamentals");
      return null;
    },
    async recommendations() {
      hit("recommendations");
      return { ready: false, recs: [] };
    },
  };
  return { s, calls };
}

const byAgent = (fs: AgentFinding[], id: AgentId) => fs.find((f) => f.agent === id)!;

test("the registry has the fifteen agents of the programme, in a dependency order with no cycle", () => {
  assert.equal(AGENTS.length, 15);
  assert.deepEqual(new Set(AGENTS.map((a) => a.id)).size, 15);
  const order = runOrder();
  for (const a of AGENTS) for (const d of a.dependsOn) assert.ok(order.indexOf(d) < order.indexOf(a.id), `${d} before ${a.id}`);
  const levels = runLevels();
  assert.deepEqual(levels.at(-1), ["master"]);
  assert.deepEqual(levels.at(-2), ["verification"]);
  assert.throws(() => runOrder([{ ...AGENTS[0], dependsOn: ["sector"] }, { ...AGENTS[1], dependsOn: ["market"] }]), /cycle/);
  for (const a of AGENTS) {
    if (a.wiring !== "wired") assert.ok(a.gaps.length, `${a.id} names what is missing`);
    assert.ok(a.deepenedIn.startsWith("XI."), a.id);
  }
});

test("shared inputs are loaded and computed once per run, however many agents use them", async () => {
  const { s, calls } = fakeSources();
  const r = await runResearch({ symbol: "testco", assetClass: "equity" }, s, { now: NOW });
  for (const [k, n] of Object.entries(calls)) assert.equal(n, 1, `${k} loaded once`);
  for (const st of r.shared) assert.equal(st.computations, 1, `${st.key} computed once`);
  const regime = r.shared.find((x) => x.key === "regime:NSE:TESTCO")!;
  assert.ok(regime.requests >= 3, "technical, equity setup and the option/futures context share one regime");
  assert.equal(r.findings.length, 15);
  assert.equal(r.instrument?.id, "NSE:TESTCO");
});

test("agents agree on a rising stock and market; the master view counts agents and is research only", async () => {
  const { s } = fakeSources({ stockDrift: 0.004, marketDrift: 0.003 });
  const r = await runResearch({ symbol: "TESTCO", assetClass: "equity" }, s, { now: NOW });
  const tech = byAgent(r.findings, "technical");
  assert.equal(tech.status, "ok");
  assert.equal(tech.stance, "bullish");
  assert.equal(byAgent(r.findings, "market").stance, "bullish");
  assert.equal(byAgent(r.findings, "futures").status, "not_applicable", "no F&O: futures say so");
  assert.equal(byAgent(r.findings, "options").status, "not_applicable");
  for (const id of ["commodity", "forex", "crypto"] as const) assert.equal(byAgent(r.findings, id).status, "not_applicable");
  assert.ok(r.master.agreement.bullish >= 2);
  const risk = byAgent(r.findings, "risk");
  assert.ok(!risk.blocking.some((b) => /Liquidity/.test(b)), "a placeholder liquidity value is not a breach");
  if (!risk.evidence.some((e) => e.label === "Equity planned risk")) assert.match(risk.summary, /No tradeable plan/, "no plan is not reported as within limits");
  assert.ok(["bullish", "mixed", "neutral"].includes(r.master.view));
  assert.equal(r.master.researchOnly, true);
  assert.match(r.master.note, /not a probability/);
  assert.doesNotMatch(JSON.stringify(r.master), /probability of (success|winning)|\d+% (chance|probability)/i);
});

test("a contradiction between agents on the instrument blocks the view", () => {
  const f = (agent: AgentId, stance: AgentFinding["stance"]): AgentFinding => ({ agent, status: "ok", stance, summary: "", evidence: [], warnings: [], blocking: [], missing: [], provenance: [prov()], durationMs: 0 });
  const findings = [f("technical", "bullish"), f("equity", "bearish"), f("market", "bullish")];
  const v = { ...verify(findings), durationMs: 0 };
  assert.match(v.blocking[0], /contradict/);
  const m = consolidate([...findings, v]);
  assert.equal(m.view, "no_decision");
  // Backdrop disagreeing with the instrument is a warning, not a blocker.
  const g = [f("technical", "bullish"), f("equity", "bullish"), f("market", "bearish")];
  const v2 = { ...verify(g), durationMs: 0 };
  assert.equal(v2.blocking.length, 0);
  assert.ok(v2.warnings.some((w) => /against the backdrop/.test(w)));
  assert.equal(consolidate([...g, v2]).view, "mixed");
  // One directional agent is not enough for a view.
  const one = [f("technical", "bullish")];
  assert.equal(consolidate([...one, { ...verify(one), durationMs: 0 }]).view, "no_decision");
  assert.equal(stanceOf(STANCE_THRESHOLD), "neutral");
  assert.equal(stanceOf(0.3), "bullish");
  assert.equal(stanceOf(null), null);
});

test("stale or synthetic data blocks the view; the equity engine refuses stale bars", async () => {
  const { s } = fakeSources({ stale: true });
  const r = await runResearch({ symbol: "TESTCO", assetClass: "equity" }, s, { now: NOW });
  assert.ok(r.master.blockers.some((b) => /Stale data/.test(b)));
  assert.equal(r.master.view, "no_decision");
  assert.equal(byAgent(r.findings, "equity").status, "insufficient_data");
  const syn = verify([{ agent: "technical", status: "ok", stance: "bullish", summary: "", evidence: [], warnings: [], blocking: [], missing: [], provenance: [prov({ entitlement: "synthetic", source: "synthetic" })], durationMs: 0 }]);
  assert.match(syn.blocking.join(" "), /Synthetic/);
});

test("sources an agent loaded are verified even when that agent fails; invalid data blocks the view", async () => {
  const { s } = fakeSources({ staleVix: true, slowBreadth: 300 });
  const r = await runResearch({ symbol: "TESTCO", assetClass: "equity" }, s, { now: NOW, timeoutMs: 100 });
  assert.equal(byAgent(r.findings, "market").status, "error");
  assert.ok(r.master.blockers.some((b) => /Stale data from test-vix/.test(b)), "the stale VIX loaded by the failed market agent still blocks");
  assert.equal(r.master.view, "no_decision");
  const bad = await runResearch({ symbol: "TESTCO", assetClass: "equity" }, fakeSources({ invalid: true }).s, { now: NOW });
  assert.ok(bad.master.blockers.some((b) => /test-invalid failed validation/.test(b)));
  assert.equal(bad.master.view, "no_decision");
});

test("risk vetoes a futures plan that cannot be sized within the limits (index research has no equity plan)", async () => {
  const fut = (sizing: ReturnType<typeof sizePosition> | null, rr: number) => ({
    status: "WATCHLIST", disclosures: ["Futures losses are not limited to the margin."], plan: { side: "LONG", sizing, rewardRisk: rr },
  });
  const ctx = (f: unknown) => ({ request: { symbol: "NIFTY", assetClass: "index" }, constraints: DEFAULT_CONSTRAINTS, equitySetup: async () => null, futuresAnalysis: async () => f }) as never;
  // NIFTY future at 24,000, stop 300 points away, lot 75: one lot risks ₹22,500 and needs ₹18 lakh, beyond both limits.
  const zero = sizePosition(24_000, 23_700, DEFAULT_CONSTRAINTS, 75);
  assert.equal(zero.quantity, 0);
  const r = await SPECIALISTS.risk!(ctx(fut(zero, 2)), new Map());
  assert.ok(r.blocking.some((b) => /Futures: position size rounds to zero/.test(b)), r.blocking.join(" | "));
  assert.doesNotMatch(r.summary, /within the risk limits/);
  const lowRr = await SPECIALISTS.risk!(ctx(fut(sizePosition(240, 238, DEFAULT_CONSTRAINTS, 75), 1.1)), new Map());
  assert.ok(lowRr.blocking.some((b) => /Futures: reward:risk 1\.10/.test(b)));
  const ok = await SPECIALISTS.risk!(ctx(fut(sizePosition(240, 238, DEFAULT_CONSTRAINTS, 75), 2)), new Map());
  assert.equal(ok.blocking.length, 0);
  assert.match(ok.summary, /futures plan stays within the risk limits/);
  const none = await SPECIALISTS.risk!(ctx(null), new Map());
  assert.match(none.summary, /No tradeable plan/);
});

test("an old breadth session is verified like any other source and blocks the view", async () => {
  const fresh = await runResearch({ symbol: "TESTCO", assetClass: "equity" }, fakeSources({ breadthAsOf: "2026-12-23" }).s, { now: NOW });
  assert.equal(byAgent(fresh.findings, "sector").stance, "bullish");
  assert.ok(!fresh.master.blockers.some((b) => /market-breadth/.test(b)));
  const old = await runResearch({ symbol: "TESTCO", assetClass: "equity" }, fakeSources({ breadthAsOf: "2026-11-01" }).s, { now: NOW });
  assert.ok(old.master.blockers.some((b) => /Stale data from market-breadth/.test(b)), old.master.blockers.join(" | "));
  assert.equal(old.master.view, "no_decision");
});

test("the next-expiry chain used by strategy ranking is verified too", async () => {
  const r = await runResearch({ symbol: "TESTCO", assetClass: "equity" }, fakeSources({ foEligible: true, staleNextChain: true }).s, { now: NOW });
  assert.ok(r.shared.some((x) => x.key === "strategy ranking"));
  assert.ok(r.master.blockers.some((b) => /Stale data from test-fo-eod-old/.test(b)), r.master.blockers.join(" | "));
});

test("one failing or slow agent never stops the others", async () => {
  const { s } = fakeSources({ foEligible: true, throwFutures: true, slowBreadth: 300 });
  const r = await runResearch({ symbol: "TESTCO", assetClass: "equity" }, s, { now: NOW, timeoutMs: 100 });
  assert.equal(byAgent(r.findings, "futures").status, "error");
  assert.match(byAgent(r.findings, "futures").summary, /futures source down/);
  assert.equal(byAgent(r.findings, "market").status, "error");
  assert.match(byAgent(r.findings, "market").summary, /timed out/);
  assert.equal(byAgent(r.findings, "technical").status, "ok");
  assert.ok(byAgent(r.findings, "verification").warnings.some((w) => /failed/.test(w)));
});

test("an index is resolved by key or F&O underlying; unwired asset classes say what is missing", async () => {
  const look = async (id: string) => (id === "NSEIDX:NIFTY 50" ? { id, name: "Nifty 50", industry: null, foEligible: false } : null);
  const a = await resolveRequest({ symbol: "nifty", assetClass: "index" }, look);
  assert.equal(a?.series, "NSEIDX:NIFTY 50");
  assert.equal(a?.underlying, "NIFTY");
  assert.equal((await resolveRequest({ symbol: "NIFTY 50", assetClass: "index" }, look))?.underlying, "NIFTY");
  assert.equal(await resolveRequest({ symbol: "NOPE", assetClass: "equity" }, look), null);
  const { s } = fakeSources();
  const r = await runResearch({ symbol: "GOLD", assetClass: "commodity" }, s, { now: NOW });
  const c = byAgent(r.findings, "commodity");
  assert.equal(c.status, "unavailable");
  assert.ok(c.missing.some((m) => /MCX/.test(m)));
  assert.equal(byAgent(r.findings, "technical").status, "unavailable");
  assert.equal(byAgent(r.findings, "equity").status, "not_applicable");
  assert.equal(r.master.view, "no_decision");
  const unknown = await runResearch({ symbol: "NOPE", assetClass: "equity" }, s, { now: NOW });
  assert.equal(unknown.instrument, null);
  assert.ok(unknown.findings.filter((f) => f.agent !== "verification" && f.agent !== "master").every((f) => f.missing.includes("instrument")));
});

test("the orchestrator wraps the existing engines: no second regime, pricing or strategy engine", () => {
  const src = ["agents.ts", "context.ts", "master.ts", "orchestrator.ts"].map((f) => readFileSync(`lib/intelligence/xi/${f}`, "utf8")).join("\n");
  assert.equal((src.match(/detectRegime\(/g) ?? []).length, 1, "the regime is classified in one place, the shared context");
  assert.match(src, /analyzeEquity\(\{[\s\S]*regime: reg/, "the equity engine reuses the shared regime");
  assert.match(src, /chainAnalytics\(c\.chain, ctx\)/);
  assert.match(src, /rankStrategies\(defs, inputs, ctx/);
  assert.doesNotMatch(src, /\bblackScholes|function (price|greeks|iv)\(/, "no pricing maths of its own");
  assert.doesNotMatch(src, /placeOrder|brokerOrder|\/orders/i, "research only: no broker order path");
});
