import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AIClient } from "../lib/intelligence/ai-providers/client.ts";
import type { ConsensusMember } from "../lib/intelligence/ai-providers/consensus.ts";
import { MockProvider } from "../lib/intelligence/ai-providers/providers.ts";
import { reviewFacts, reviewPlan, reviewResearch, rulesReview, xiReviewChecks, type Review } from "../lib/intelligence/xi/ai-review.ts";
import type { MasterDecision, ResearchResult } from "../lib/intelligence/xi/types.ts";

/** A synthetic research run (not market data): two agents agree bullish. */
function run(master: Partial<MasterDecision> = {}): ResearchResult {
  const prov = { source: "nse-eod", exchangeTime: "2026-12-18T10:00:00Z", receivedAt: "2026-12-18T12:00:00Z", ageSeconds: 7200, freshness: "eod" as const, entitlement: "public-eod" as const, missing: [], validation: "valid" as const };
  return {
    request: { symbol: "TESTCO", assetClass: "equity" },
    instrument: { id: "NSE:TESTCO", assetClass: "equity", symbol: "TESTCO", name: "Test Co", industry: "Testing", series: "NSE:TESTCO", underlying: null },
    findings: [
      { agent: "technical", status: "ok", stance: "bullish", summary: "Uptrend on 1D and 1W.", evidence: [{ label: "Close", value: 1234.5 }, { label: "EMA50", value: 1180 }], warnings: [], blocking: [], missing: [], provenance: [prov], durationMs: 5 },
      { agent: "equity", status: "ok", stance: "bullish", summary: "Quality and momentum favourable.", evidence: [{ label: "ROE %", value: 18.2 }], warnings: [], blocking: [], missing: [], provenance: [prov], durationMs: 5 },
    ],
    master: { view: "bullish", agreement: { bullish: 2, bearish: 0, neutral: 0, directional: 2 }, basis: ["2 of 2 agree"], blockers: [], riskVetoes: [], warnings: [], researchOnly: true, note: "Research only.", ...master },
    shared: [], startedAt: "2026-12-18T12:00:00Z", durationMs: 10, version: "test",
  };
}
const good: Review = {
  interpretation: "Two directional agents read bullish; the close of 1234.5 is above the EMA50 of 1180.",
  technical: "The technical finding supports the view.", strategy: "A trend-following approach suits the evidence once entry conditions are met.",
  challenge: ["Only two agents ran."], contradictions: [], risk: ["End-of-day data."], explanation: "Bullish research view, research only.", verdict: "concur",
};
const resp = (v: unknown) => ({ text: JSON.stringify(v), model: "m", inputTokens: 100, outputTokens: 50 });
const member = (provider: ConsensusMember["provider"], script: ConstructorParameters<typeof MockProvider>[0]) => {
  const mock = new MockProvider(script);
  return { mock, m: { provider, model: `${provider}-model`, client: new AIClient({ providers: [mock], pricing: { [`${provider}-model`]: { input: 1, output: 1 } }, sleep: async () => {}, retries: 0 }) } as ConsensusMember };
};

test("selective routing: no AI on blocked or empty runs, one provider for neutral, independent review for a directional view", () => {
  assert.equal(reviewPlan(run(), []).mode, "skip");
  assert.equal(reviewPlan(run({ blockers: ["Stale data from nse-eod."] }), ["anthropic", "openai"]).mode, "skip");
  assert.equal(reviewPlan(run({ view: "no_decision", agreement: { bullish: 0, bearish: 0, neutral: 0, directional: 0 } }), ["anthropic"]).mode, "skip");
  const neutral = reviewPlan(run({ view: "neutral" }), ["anthropic", "openai"]);
  assert.deepEqual([neutral.mode, neutral.providers], ["single", ["anthropic"]]);
  const dir = reviewPlan(run(), ["anthropic", "openai", "gemini"], 2);
  assert.deepEqual([dir.mode, dir.providers, dir.tasks.length], ["independent", ["anthropic", "openai"], 7]);
});

test("the facts carry only computed findings, the Master decision and the grounding envelope", () => {
  const f = reviewFacts(run());
  assert.equal(f.master.agreementIsACountNotAProbability, true);
  assert.equal(f.findings.length, 2);
  assert.ok(f.grounding.limitations.some((l) => /does not change the Master decision/.test(l)));
});

test("XI checks reject invented contracts, invented chart patterns and concurrence with a blocked view", () => {
  const f = reviewFacts(run());
  assert.deepEqual(xiReviewChecks(good, f, false), []);
  assert.match(xiReviewChecks({ ...good, strategy: "Buy NIFTY26JAN25000CE." }, f, false)[0], /contracts not in the facts: NIFTY26JAN25000CE/);
  assert.match(xiReviewChecks({ ...good, technical: "A head and shoulders is forming." }, f, false)[0], /chart patterns not in the facts/);
  assert.match(xiReviewChecks(good, f, true)[0], /concurred with a view that has blockers/);
});

test("independent providers answer; an ungrounded answer abstains; the Master decision is untouched", async () => {
  const r = run();
  const before = JSON.stringify(r.master);
  const a = member("anthropic", [resp(good)]);
  const o = member("openai", [resp({ ...good, interpretation: "The close of 1500 is above resistance.", verdict: "challenge" })]);
  const rev = await reviewResearch(r, [a.m, o.m], { userId: 1 });
  assert.equal(rev.plan.mode, "independent");
  assert.equal(a.mock.calls[0].user, o.mock.calls[0].user, "both providers receive the identical prompt");
  assert.deepEqual(rev.run!.members.map((m) => m.status), ["answered", "abstained"]);
  assert.match(rev.limitations.join(" "), /openai abstained: .*numbers not in the verified facts: 1500/);
  assert.equal(rev.agreement!.agreement, "single");
  assert.equal(JSON.stringify(r.master), before);
  assert.equal(rev.masterUnchanged, true);
});

test("unavailable providers leave the rules-based review in place", async () => {
  const down = member("anthropic", [new Error("network down")]);
  const rev = await reviewResearch(run(), [down.m], { userId: 1 });
  assert.equal(rev.agreement!.answered, 0);
  assert.match(rev.limitations.join(" "), /rules-based review stands/);
  assert.equal(rev.rules.verdict, "concur");
  const blocked = rulesReview(run({ blockers: ["Stale data from nse-eod."] }));
  assert.equal(blocked.verdict, "insufficient");
  assert.ok(blocked.risk.includes("Stale data from nse-eod."));
});

test("the cost cap skips a provider whose worst case is unknown or too high", async () => {
  const a = member("anthropic", [resp(good)]);
  const rev = await reviewResearch(run(), [a.m], { userId: 1, capUsd: 0.000001, pricing: { "anthropic-model": { input: 1, output: 1 } } });
  assert.equal(rev.run, null);
  assert.equal(a.mock.calls.length, 0);
  assert.match(rev.limitations.join(" "), /would exceed the review cap/);
});

test("the review is opt-in on the owner-only page and API, and credentials stay server-side", () => {
  const page = readFileSync("app/(terminal)/agent/xintelligence/page.tsx", "utf8"), route = readFileSync("app/api/agent/xintelligence/route.ts", "utf8");
  assert.match(page, /sp\.review === "1"/);
  assert.match(route, /b\.review === true/);
  assert.match(readFileSync("lib/intelligence/xi/ai-review-server.ts", "utf8"), /^import "server-only";/);
  assert.doesNotMatch(page, /API_KEY/);
});
