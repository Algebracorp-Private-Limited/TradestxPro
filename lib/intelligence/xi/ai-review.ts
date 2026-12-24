/**
 * XI.15 multi-AI research review (pure; the AI clients are injected).
 *
 * Deterministic engines stay the source of truth for prices, indicators, levels, Greeks, P&L, valuation, sizing and
 * risk limits. AI is used selectively, after the agents have run, for the seven review tasks below. Each provider
 * receives the same validated facts (the agents' findings and the Master decision) and answers independently
 * through the B.29 consensus layer. Every answer passes the schema, the numeric grounding check, the status-upgrade
 * check and the XI checks here (no invented contracts or chart patterns, no concurrence with a blocked view).
 *
 * The review never changes the Master decision or a risk veto: it is shown beside them. When no provider is
 * configured or answers, the rules-based review below is shown with the limitation.
 */
import { compareCategorical, runIndependent, type ConsensusMember, type IndependentRun } from "../ai-providers/consensus.ts";
import { facts, registerPrompt, SHARED_RULES } from "../ai-providers/prompts.ts";
import { inputTokenUpperBound, SpendCap } from "../ai-providers/acceptance.ts";
import type { Pricing } from "../ai-providers/types.ts";
import type { JsonSchema } from "../core/schema.ts";
import { checkGrounded, withGrounding } from "../validation/grounding.ts";
import { agentDef } from "./registry.ts";
import type { ResearchResult } from "./types.ts";

export const REVIEW_TASKS = [
  { id: "interpretation", label: "Research interpretation" },
  { id: "technical", label: "Technical reasoning" },
  { id: "strategy", label: "Strategy comparison" },
  { id: "challenge", label: "Independent challenge" },
  { id: "contradictions", label: "Contradiction detection" },
  { id: "risk", label: "Risk review" },
  { id: "explanation", label: "Final reasoning and explanation" },
] as const;

export type Verdict = "concur" | "challenge" | "insufficient";
export type Review = {
  interpretation: string; technical: string; strategy: string;
  challenge: string[]; contradictions: string[]; risk: string[];
  explanation: string; verdict: Verdict;
};

const S = (n: number): JsonSchema => ({ type: "string", maxLength: n });
const A = (n: number, len = 300): JsonSchema => ({ type: "array", maxItems: n, items: S(len) });
const SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false,
  required: ["interpretation", "technical", "strategy", "challenge", "contradictions", "risk", "explanation", "verdict"],
  properties: {
    interpretation: S(600), technical: S(600), strategy: S(500),
    challenge: A(5), contradictions: A(5), risk: A(6),
    explanation: S(800), verdict: { type: "string", enum: ["concur", "challenge", "insufficient"] },
  },
};

export const XI_REVIEW = registerPrompt({
  id: "xi.review",
  version: "1",
  system: `${SHARED_RULES}
Task: review a research run of the TradestXPro XIntelligence agents. The findings and the Master decision were computed by deterministic engines from verified market data. Review them independently, as a second analyst:
- interpretation: what the evidence as a whole says;
- technical: whether the technical findings support the Master view, using only the evidence lines given;
- strategy: which kind of approach the evidence suits (trend-following, mean reversion, wait, avoid), without inventing levels or contracts;
- challenge: the strongest reasons the Master view could be wrong;
- contradictions: findings that disagree with each other or with the view;
- risk: risks the run shows (data freshness, blockers, risk vetoes, missing agents);
- explanation: a plain-English summary for the owner;
- verdict: "concur" if the evidence supports the Master view, "challenge" if it does not, "insufficient" if the facts cannot support any view.
Never invent prices, candles, indicator values, chart patterns, financial statements, news, contracts or probabilities. Name only chart patterns and contracts that appear in the facts. You cannot remove a blocker or a risk veto, and you must not concur with a view that has blockers.`,
  render: (v) => facts(v),
  schema: SCHEMA,
  maxTokens: 1800,
});

/** The facts every provider receives: the agents' computed output only. */
export function reviewFacts(r: ResearchResult) {
  const m = r.master;
  return withGrounding({
    instrument: r.instrument ? { id: r.instrument.id, symbol: r.instrument.symbol, name: r.instrument.name, assetClass: r.instrument.assetClass, industry: r.instrument.industry } : { symbol: r.request.symbol, resolved: false },
    master: { view: m.view, agreement: m.agreement, basis: m.basis, blockers: m.blockers, riskVetoes: m.riskVetoes, warnings: m.warnings, researchOnly: true, agreementIsACountNotAProbability: true },
    findings: r.findings.filter((f) => f.agent !== "master").map((f) => ({
      agent: agentDef(f.agent).name, status: f.status, stance: f.stance, summary: f.summary,
      evidence: f.evidence.slice(0, 12).map((e) => ({ label: e.label, value: e.value, detail: e.detail })),
      warnings: f.warnings, blocking: f.blocking, missing: f.missing,
    })),
  }, {
    instrument: { id: r.instrument?.id ?? r.request.symbol, name: r.instrument?.name ?? null, kind: r.instrument?.assetClass === "index" ? "index" : "equity", sector: r.instrument?.industry ?? null },
    dataFreshness: { freshness: freshnessOf(r), asOf: latestAsOf(r), source: [...new Set(r.findings.flatMap((f) => f.provenance.map((p) => p.source)))].join(", ") || null },
    provenance: { engines: ["xi-orchestrator"], versions: { orchestrator: r.version, prompt: XI_REVIEW.version } },
    limitations: ["The review is an AI reading of computed findings. It does not change the Master decision, a blocker or a risk veto.", "No order is placed or prepared."],
    riskConstraints: { notApplicable: "the review sizes nothing; risk limits stay with the deterministic engines" },
  });
}
const freshnessOf = (r: ResearchResult) => {
  const f = r.findings.flatMap((x) => x.provenance.map((p) => p.freshness));
  return f.includes("stale") ? "stale" : f.includes("eod") ? "eod" : f[0] ?? null;
};
const latestAsOf = (r: ResearchResult) => r.findings.flatMap((x) => x.provenance.map((p) => p.exchangeTime)).filter((x): x is string => !!x).sort().at(-1) ?? null;

/** Derivative contract symbols written like NSE/MCX trading symbols (NIFTY24DEC25000CE, GOLD25FEBFUT). */
const CONTRACT = /\b[A-Z][A-Z&-]{1,19}\d{2}(?:[A-Z]{3}|\d{1,2}[A-Z0-9]{0,3})\d*(?:CE|PE|FUT)\b/g;
const PATTERNS = /\b(head and shoulders|inverse head and shoulders|double top|double bottom|triple top|triple bottom|cup and handle|ascending triangle|descending triangle|symmetrical triangle|rising wedge|falling wedge|bull flag|bear flag|pennant|rounding bottom|harmonic|gartley|butterfly pattern|bat pattern|crab pattern)\b/gi;

/** XI-specific checks on top of the shared grounding: contracts and chart patterns must come from the facts. */
export function xiReviewChecks(v: Review, f: unknown, blocked: boolean): string[] {
  const text = [v.interpretation, v.technical, v.strategy, ...v.challenge, ...v.contradictions, ...v.risk, v.explanation].join("\n");
  const factText = JSON.stringify(f).toLowerCase();
  const problems: string[] = [];
  const contracts = [...new Set([...text.matchAll(CONTRACT)].map((m) => m[0]))].filter((c) => !factText.includes(c.toLowerCase()));
  if (contracts.length) problems.push(`contracts not in the facts: ${contracts.join(", ")}`);
  const pats = [...new Set([...text.matchAll(PATTERNS)].map((m) => m[0].toLowerCase()))].filter((p) => !factText.includes(p));
  if (pats.length) problems.push(`chart patterns not in the facts: ${pats.join(", ")}`);
  if (blocked && v.verdict === "concur") problems.push("concurred with a view that has blockers");
  return problems;
}

export type ReviewMode = "skip" | "single" | "independent";
export type ReviewPlan = { mode: ReviewMode; providers: string[]; tasks: string[]; reason: string };

/**
 * Selective routing, to keep cost and latency proportionate. A run blocked by data issues, or with no directional
 * evidence, gets no AI call: the rules-based review says everything there is to say. A neutral or mixed view gets one
 * provider. A directional view, the one an owner might act on, gets independent review by up to `maxProviders`.
 */
export function reviewPlan(r: ResearchResult, configured: readonly string[], maxProviders = 2): ReviewPlan {
  const all = REVIEW_TASKS.map((t) => t.id);
  if (!configured.length) return { mode: "skip", providers: [], tasks: [], reason: "No AI provider is configured; the rules-based review is shown." };
  if (r.master.blockers.length) return { mode: "skip", providers: [], tasks: [], reason: "The run has blocking data issues; no AI call is made on blocked data." };
  if (!r.instrument || r.master.agreement.directional === 0) return { mode: "skip", providers: [], tasks: [], reason: "No directional agent ran on real data; there is nothing for AI to review." };
  if (r.master.view === "bullish" || r.master.view === "bearish") {
    const providers = configured.slice(0, Math.max(1, maxProviders));
    return { mode: providers.length > 1 ? "independent" : "single", providers, tasks: all, reason: `Directional ${r.master.view} view: independent review by ${providers.length} provider(s).` };
  }
  return { mode: "single", providers: configured.slice(0, 1), tasks: ["interpretation", "contradictions", "risk", "explanation"], reason: `A ${r.master.view.replace("_", " ")} view gets one provider for interpretation and risk review.` };
}

/** What the rules alone say: always shown, and the only review when AI is skipped or unavailable. */
export function rulesReview(r: ResearchResult): Review {
  const m = r.master;
  const dir = r.findings.filter((f) => f.status === "ok" && f.stance);
  const missing = r.findings.filter((f) => f.status === "unavailable" || f.status === "insufficient_data").map((f) => agentDef(f.agent).name);
  return {
    interpretation: `Master view ${m.view.replace("_", " ")}: ${m.agreement.bullish} bullish, ${m.agreement.bearish} bearish, ${m.agreement.neutral} neutral of ${m.agreement.directional} directional agents (a count, not a probability).`,
    technical: r.findings.find((f) => f.agent === "technical")?.summary ?? "No technical finding.",
    strategy: m.blockers.length ? "Wait: blockers prevent a view." : m.view === "bullish" || m.view === "bearish" ? `Evidence suits a ${m.view === "bullish" ? "long" : "short"}-side approach only after the engines' entry conditions are met.` : "No directional approach: wait for agreement.",
    challenge: dir.filter((f) => f.stance !== m.view && f.stance !== "neutral").map((f) => `${agentDef(f.agent).name} reads ${f.stance}.`),
    contradictions: m.blockers.filter((b) => /contradict/i.test(b)),
    risk: [...m.blockers, ...m.riskVetoes, ...m.warnings, ...(missing.length ? [`Not available: ${missing.join(", ")}.`] : [])],
    explanation: m.note,
    verdict: m.blockers.length || m.agreement.directional === 0 ? "insufficient" : m.view === "mixed" ? "challenge" : "concur",
  };
}

export type XiReview = {
  plan: ReviewPlan;
  rules: Review;
  run: IndependentRun<Review> | null;
  agreement: ReturnType<typeof compareCategorical<Review>> | null;
  limitations: string[];
  costUsd: number | null;
  masterUnchanged: true;
};

/** Runs the plan. `cap` bounds the worst-case spend of this review; a provider that would cross it abstains. */
export async function reviewResearch(r: ResearchResult, members: readonly ConsensusMember[], opts: { userId: number | null; maxProviders?: number; capUsd?: number; pricing?: Pricing } ): Promise<XiReview> {
  const rules = rulesReview(r);
  const plan = reviewPlan(r, members.map((m) => m.provider), opts.maxProviders);
  const limitations: string[] = [];
  if (plan.mode === "skip") return { plan, rules, run: null, agreement: null, limitations: [plan.reason], costUsd: 0, masterUnchanged: true };
  const f = reviewFacts(r);
  const blocked = r.master.blockers.length > 0;
  let chosen = members.filter((m) => plan.providers.includes(m.provider));
  if (opts.capUsd !== undefined && opts.pricing) {
    const cap = new SpendCap(opts.capUsd);
    const input = inputTokenUpperBound({ system: XI_REVIEW.system, user: XI_REVIEW.render(f), schema: XI_REVIEW.schema });
    chosen = chosen.filter((m) => {
      const ok = cap.reserve(SpendCap.worstCase(opts.pricing!, m.model, input, XI_REVIEW.maxTokens));
      if (!ok) limitations.push(`${m.provider} skipped: its worst-case cost is unknown or would exceed the review cap of $${opts.capUsd}.`);
      return ok;
    });
  }
  if (!chosen.length) return { plan, rules, run: null, agreement: null, limitations: [...limitations, "No provider within the cost cap; the rules-based review is shown."], costUsd: 0, masterUnchanged: true };
  const statusLabel = blocked ? "INSUFFICIENT DATA" : r.master.view === "bullish" || r.master.view === "bearish" ? "RESEARCH ONLY" : "WAIT";
  const run = await runIndependent<Review>(chosen, {
    prompt: XI_REVIEW, vars: f, userId: opts.userId,
    check: (v) => [...checkGrounded(v, f, statusLabel), ...xiReviewChecks(v, f, blocked)],
  });
  const agreement = compareCategorical(run.members, (v) => v.verdict);
  for (const m of run.members.filter((x) => x.status === "abstained")) limitations.push(`${m.provider} abstained: ${m.reason}${m.attempts.length ? ` (${m.attempts.map((a) => a.error).join("; ").slice(0, 300)})` : ""}`);
  if (agreement.answered === 0) limitations.push("No provider gave a valid answer; the rules-based review stands.");
  const costs = run.members.map((m) => m.costUsd);
  return { plan, rules, run, agreement, limitations, costUsd: costs.some((c) => c === null) ? null : costs.reduce((a, b) => a! + b!, 0), masterUnchanged: true };
}
