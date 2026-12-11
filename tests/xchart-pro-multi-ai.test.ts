import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { AIClient } from "../lib/intelligence/ai-providers/client.ts";
import { MockProvider } from "../lib/intelligence/ai-providers/providers.ts";
import { compareCategorical, consensusRoster, runIndependent, type ConsensusMember } from "../lib/intelligence/ai-providers/consensus.ts";
import { consensusMembers, providerStatus } from "../lib/intelligence/ai-providers/config.ts";
import { ProviderError } from "../lib/intelligence/ai-providers/types.ts";
import {
  ACTIONS_NOT_OFFERED, CONSENSUS_ACTIONS, XCHART_CONSENSUS, acceptReadingDrawings, chartConsensus, consensusFacts, drawingAgreement, type ChartReading,
} from "../lib/intelligence/tradevision/consensus.ts";
import { buildEquitySpec } from "../lib/intelligence/tradevision/zones.ts";
import { validateChartSpec } from "../lib/intelligence/tradevision/spec.ts";
import { AI_ACTIONS } from "../lib/xchart-pro/contracts/ai-drawing.ts";
import { agreementText, drawingsToAdd, rosterSummary } from "../lib/xchart-pro/multi-ai.ts";
import { BOTTOM_PANEL, DRAWING_GROUPS, RIGHT_PANEL, TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

// ---------------- Fixture: a real engine spec ----------------
const DAY = 86400, IST = 19800;
function dailyBars(n: number) {
  const out: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
  let p = 1000, s = 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let d = Date.UTC(2025, 0, 1) / 1000; out.length < n; d += DAY) {
    const w = new Date(d * 1000).getUTCDay();
    if (w === 0 || w === 6) continue;
    const o = p; p *= 1 + (r() - 0.49) * 0.03;
    out.push({ t: d - IST + 9 * 3600 + 900, o, h: Math.max(o, p) * (1 + r() * 0.01), l: Math.min(o, p) * (1 - r() * 0.01), c: p, v: Math.round(1e6 * (0.5 + r())) });
  }
  return out;
}
const raw = buildEquitySpec("TCS", dailyBars(300), null);
const { spec } = validateChartSpec(raw, { window: raw.window, indicatorIds: ["ema"] });
const lvl = (role: string) => spec.elements.filter((e) => e.kind === "level" && e.role === role) as { id: string; price: number }[];
const [s0, s1] = lvl("support");
const [r0, r1] = lvl("resistance");

const ok = (v: unknown) => ({ text: JSON.stringify(v), model: "m", inputTokens: 100, outputTokens: 50 });
const reading = (r: ChartReading["reading"], extra: Partial<ChartReading> = {}): ChartReading => ({
  reading: r, summary: `Price is near support at ${s0.price} and below resistance at ${r0.price}.`, evidence: [s0.id, r0.id], drawings: [], ...extra,
});
const member = (provider: ConsensusMember["provider"], script: ConstructorParameters<typeof MockProvider>[0]) => {
  const mock = new MockProvider(script);
  return { mock, m: { provider, model: `${provider}-model`, client: new AIClient({ providers: [mock], pricing: {}, sleep: async () => {}, retries: 0 }) } as ConsensusMember };
};

test("fixture: the engine spec has the support and resistance levels the tests cite", () => {
  assert.ok(s0 && s1 && r0 && r1, "two supports and two resistances");
});

// ---------------- Independence and identical snapshots ----------------
test("every provider receives the identical snapshot; the hash is of that exact message", async () => {
  const a = member("anthropic", [ok(reading("bullish"))]);
  const b = member("openai", [ok(reading("bearish"))]);
  const c = member("gemini", [ok(reading("neutral"))]);
  const res = await chartConsensus([a.m, b.m, c.m], spec, 7);
  const users = [a, b, c].map((x) => x.mock.calls[0].user);
  assert.equal(new Set(users).size, 1, "identical rendered snapshot");
  assert.equal(res.snapshotHash, createHash("sha256").update(users[0]).digest("hex"));
  assert.equal(new Set([a, b, c].map((x) => x.mock.calls[0].system)).size, 1, "identical instructions");
  // One call each: no provider sees another provider's answer.
  for (const x of [a, b, c]) assert.equal(x.mock.calls.length, 1);
  for (const x of [b, c]) assert.ok(!x.mock.calls[0].user.includes("bullish"), "no answer leaks into another prompt");
  // The snapshot omits series points but keeps every element id.
  const f = consensusFacts(spec) as { elements: { id: string; points?: unknown }[] };
  assert.deepEqual(f.elements.map((e) => e.id), spec.elements.map((e) => e.id));
  assert.ok(f.elements.every((e) => e.points === undefined));
});

test("disagreement is preserved: each reading is kept, counted, never averaged into a score", async () => {
  const a = member("anthropic", [ok(reading("bullish"))]);
  const b = member("openai", [ok(reading("bearish"))]);
  const c = member("gemini", [ok(reading("neutral"))]);
  const res = await chartConsensus([a.m, b.m, c.m], spec, 7);
  assert.deepEqual(res.members.map((m) => m.reading), ["bullish", "bearish", "neutral"]);
  assert.equal(res.reading.agreement, "split");
  assert.deepEqual(res.reading.counts, { bullish: ["anthropic"], bearish: ["openai"], neutral: ["gemini"] });
  const json = JSON.stringify(res);
  for (const k of ["confidence", "probability", "\"score\"", "average"]) assert.ok(!json.includes(k), `no ${k} in the output`);
  assert.match(agreementText(res.reading), /^Split, no majority: bullish 1 \(Claude\) · bearish 1 \(OpenAI\) · neutral 1 \(Gemini\)\.$/);
  // The output schema itself has no confidence or probability field.
  assert.deepEqual(Object.keys(XCHART_CONSENSUS.schema.properties ?? {}).sort(), ["drawings", "evidence", "reading", "summary"]);
});

test("agreement classes: unanimous, majority with named dissent, single view, none", async () => {
  const run = async (rs: ChartReading["reading"][]) => chartConsensus(rs.map((r, i) => member((["anthropic", "openai", "gemini"] as const)[i], [ok(reading(r))]).m), spec, 1);
  assert.equal((await run(["bullish", "bullish"])).reading.agreement, "unanimous");
  const maj = await run(["bearish", "bullish", "bearish"]);
  assert.equal(maj.reading.agreement, "majority");
  assert.deepEqual(maj.reading.dissent, ["openai"]);
  assert.match(agreementText(maj.reading), /^Majority, with dissent from OpenAI: bearish 2 \(Claude, Gemini\) · bullish 1 \(OpenAI\)\.$/);
  const one = await run(["neutral"]);
  assert.equal(one.reading.agreement, "single");
  assert.match(agreementText(one.reading), /Consensus needs at least two answering providers/);
  const none = await chartConsensus([], spec, 1);
  assert.equal(none.reading.agreement, "none");
  assert.equal(none.members.length, 0);
});

// ---------------- Grounding, abstention, no fabricated opinions ----------------
test("an ungrounded or failing provider abstains; the deterministic fallback is never counted as an AI reading", async () => {
  const invented = member("anthropic", [ok(reading("bullish", { summary: "Price should reach 1612.35 next." }))]);
  const unknownId = member("openai", [ok(reading("bearish", { evidence: ["made-up-level"] }))]);
  const down = member("gemini", [new ProviderError("HTTP 500", false)]);
  const good = member("anthropic", [ok(reading("neutral"))]);
  good.m.provider = "openai";
  const res = await chartConsensus([invented.m, unknownId.m, down.m], spec, 3);
  assert.deepEqual(res.members.map((m) => m.status), ["abstained", "abstained", "abstained"]);
  assert.match(res.members[0].reason ?? "", /failed/);
  assert.match(res.members[0].attempts[0].error, /1612\.35/);
  assert.match(res.members[1].attempts[0].error, /unknown element/);
  assert.equal(res.reading.agreement, "none");
  assert.ok(res.members.every((m) => m.reading === null && m.summary === null));
  const mixed = await chartConsensus([invented.m, good.m], spec, 3);
  assert.equal(mixed.reading.agreement, "single");
  assert.equal(mixed.reading.abstained, 1);
});

test("runIndependent is generic: members run in parallel and a thrown client error is an abstention", async () => {
  const bad = { provider: "openai", model: "x", client: { generate: async () => { throw new Error("boom"); } } } as unknown as ConsensusMember;
  const a = member("anthropic", [ok(reading("bullish"))]);
  const r = await runIndependent<ChartReading>([a.m, bad], { prompt: XCHART_CONSENSUS, vars: consensusFacts(spec), userId: null });
  assert.deepEqual(r.members.map((m) => [m.provider, m.status]), [["anthropic", "answered"], ["openai", "abstained"]]);
  assert.equal(r.members[1].reason, "boom");
  assert.equal(compareCategorical(r.members, (v) => v.reading).agreement, "single");
});

// ---------------- AI drawings: declarative, grounded, evidence-cited ----------------
test("AI drawings are accepted only at prices of the cited elements and become B.03.13 drawings with their evidence", () => {
  const v = reading("bullish", {
    drawings: [
      { action: "draw-support-zone", low: s1.price, high: s0.price, evidence: [s0.id, s1.id], rationale: "Two clustered supports" },
      { action: "draw-resistance-zone", low: r0.price, high: r1.price, evidence: [r0.id, r1.id], rationale: "Overhead resistance cluster" },
      { action: "draw-support-zone", low: s1.price - 37.5, high: s0.price, evidence: [s0.id, s1.id], rationale: "Invented lower bound" },
      { action: "draw-support-zone", low: r0.price, high: r1.price, evidence: [r0.id, r1.id], rationale: "Wrong role" },
      { action: "draw-entry", low: s0.price, high: s0.price, evidence: [s0.id], rationale: "No plan element" },
      { action: "draw-resistance-zone", low: r0.price, high: r1.price, evidence: [r0.id, "nope"], rationale: "Unknown element" },
      { action: "draw-resistance-zone", low: r0.price, high: r1.price, evidence: [r0.id, r1.id], rationale: "() => fetch('/x')" },
    ],
  });
  const { accepted, rejected } = acceptReadingDrawings("anthropic", v, spec, "1");
  assert.equal(accepted.length, 2);
  assert.equal(rejected.length, 5);
  assert.match(rejected.join("\n"), /prices are not prices of the cited elements/);
  assert.match(rejected.join("\n"), /no cited element has a support\/demand role/);
  assert.match(rejected.join("\n"), /no cited element has a entry role/);
  assert.match(rejected.join("\n"), /cites an unknown element/);
  assert.match(rejected.join("\n"), /code is not accepted/);
  const [zone] = accepted;
  assert.equal(zone.drawing.type, "rectangle");
  assert.deepEqual(zone.drawing.points.map((p) => p.price), [s0.price, s1.price]);
  assert.ok(zone.drawing.points.every((p) => p.time <= spec.window.to), "no anchor after the last bar");
  assert.match(zone.drawing.text ?? "", new RegExp(`^AI · anthropic · ${s0.id}, ${s1.id}`), "the drawing names its provider and evidence");
  assert.ok(CONSENSUS_ACTIONS.every((a) => (AI_ACTIONS as readonly string[]).includes(a)));
  assert.equal(CONSENSUS_ACTIONS.length + ACTIONS_NOT_OFFERED.length, AI_ACTIONS.length, "every B.03.13 action is offered or listed with a reason");
});

test("drawing agreement groups overlapping proposals across providers; drawingsToAdd picks one provider or all", async () => {
  const z = (lo: number, hi: number) => ({ action: "draw-support-zone" as const, low: lo, high: hi, evidence: [s0.id, s1.id], rationale: "Support cluster" });
  const a = member("anthropic", [ok(reading("bullish", { drawings: [z(s1.price, s0.price)] }))]);
  const b = member("openai", [ok(reading("bullish", { drawings: [z(s1.price, s0.price)] }))]);
  const c = member("gemini", [ok(reading("neutral"))]);
  const res = await chartConsensus([a.m, b.m, c.m], spec, 2);
  assert.deepEqual(res.drawingGroups.map((g) => [g.action, g.providers, g.of]), [["draw-support-zone", ["anthropic", "openai"], 3]]);
  const full = { ...res, roster: consensusRoster(providerStatus({})) };
  assert.equal(drawingsToAdd(full, null).length, 2);
  assert.equal(drawingsToAdd(full, "openai").length, 1);
  assert.equal(drawingsToAdd(full, "gemini").length, 0);
  assert.equal(drawingAgreement([], 0).length, 0);
});

// ---------------- No paid provider activation ----------------
test("only providers configured by the environment take part; nothing is activated implicitly", () => {
  assert.equal(consensusMembers(undefined, {}).length, 0, "no keys: no members");
  assert.deepEqual(consensusMembers(undefined, { AI_PROVIDERS: "anthropic,openai,gemini", ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k" }).map((m) => m.provider), ["anthropic"], "OpenAI needs its model too");
  assert.equal(consensusMembers(undefined, { ANTHROPIC_API_KEY: "k", AI_DISABLED: "1" }).length, 0);
  const roster = consensusRoster(providerStatus({ ANTHROPIC_API_KEY: "k" }));
  assert.deepEqual(roster.map((r) => [r.id, r.status]), [["anthropic", "configured"], ["openai", "not-configured"], ["gemini", "not-configured"], ["deepseek", "no-adapter"], ["grok", "no-adapter"], ["mistral", "no-adapter"]]);
  assert.match(roster[3].reason ?? "", /needs authorisation/);
  const sum = rosterSummary(roster);
  assert.equal(sum.canCompare, false);
  assert.equal(sum.configured.length, 1);
});

// ---------------- Wiring ----------------
test("workspace: Multi-AI Consensus is an active action; research history and reports stay planned", () => {
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("consensus"));
  const ai = TOP_MENUS.find((m) => m.id === "ai")!;
  assert.equal(ai.items.find((i) => i.id === "consensus")?.status, "active");
  const rc = RIGHT_PANEL.find((i) => i.id === "consensus")!;
  assert.equal(rc.status, "active");
  assert.equal("action" in rc ? rc.action : null, "consensus");
  for (const it of [RIGHT_PANEL.find((i) => i.id === "research-history")!, BOTTOM_PANEL.find((i) => i.id === "reports")!]) {
    assert.equal(it.status, "planned");
    assert.equal("package" in it ? it.package : null, "4.1G-O");
  }
  const aiGroup = DRAWING_GROUPS.find((g) => g.id === "ai")!;
  assert.ok(aiGroup.tools.every((t) => t.package !== "B.29"), "no tool is left planned under the finished package");
  assert.match(aiGroup.reason ?? "", /Multi-AI Consensus/);
});

test("route: consensus runs only on an explicit request, behind the research gate and its own rate limit", () => {
  const src = readFileSync(new URL("../app/api/intelligence/tradevision/route.ts", import.meta.url), "utf8");
  assert.match(src, /p\.get\("consensus"\) === "1" && g\.research/);
  assert.match(src, /rateLimit\("consensus", user\.id\)/);
  assert.match(src, /intelligenceConsensus\(\)/);
  assert.match(src, /requireFlag\("MARKET_ANALYTICS"\)/);
  const hook = readFileSync(new URL("../components/chart/pro/use-chart-vision.ts", import.meta.url), "utf8");
  assert.match(hook, /o\.run === key/, "requested only after a click for this symbol and horizon");
});
