/**
 * AI explanation of an equity setup. The model receives only the computed facts and must stay
 * grounded in them (numbers checked); otherwise the deterministic explanation is used.
 */
import { facts, registerPrompt, SHARED_RULES } from "../ai-providers/prompts.ts";
import type { AIClient, AIResult } from "../ai-providers/client.ts";
import type { JsonSchema } from "../core/schema.ts";
import { checkGrounded, withGrounding } from "../validation/grounding.ts";
import type { EquitySetup } from "./setup.ts";
import { quantFacts, type EquityQuantEvidence } from "./quant-evidence.ts";

export type Explanation = { summary: string; reasoning: string[]; risks: string[]; avoidIf: string[] };

const SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["summary", "reasoning", "risks", "avoidIf"],
  properties: {
    summary: { type: "string", maxLength: 600 },
    reasoning: { type: "array", maxItems: 6, items: { type: "string", maxLength: 400 } },
    risks: { type: "array", maxItems: 6, items: { type: "string", maxLength: 300 } },
    avoidIf: { type: "array", maxItems: 5, items: { type: "string", maxLength: 300 } },
  },
};

export const EQUITY_EXPLAIN = registerPrompt({
  id: "equity.explain",
  version: "2",
  system: `${SHARED_RULES}
Task: explain an equity trade setup that TradestXPro computed from end-of-day data. Explain why the setup was classified as it was, what must happen before entry (the confirmation), what invalidates it, and why a trader might avoid it. Keep the status exactly as given; do not upgrade it.
quantEvidence (when present) holds statistical descriptions of past prices from the quant engine: chart patterns, trend slope, volatility, historical VaR/ES and relative strength. You may cite them as supporting context. Items marked available false must be described as unavailable, never estimated. None of them is a forecast or a probability of profit.
The grounding section states data freshness, sources, limitations and the risk constraints the plan was sized under; respect them.`,
  render: (v) => facts(v),
  schema: SCHEMA,
  maxTokens: 1500,
});

/** Facts sent to the model: only computed values, no free text from outside sources. */
export function equityFacts(s: EquitySetup, quant: EquityQuantEvidence | null = null) {
  return withGrounding({
    symbol: s.symbol, name: s.name, sector: s.sector, horizon: s.horizon, status: s.status, setup: s.setup, price: s.price, asOf: s.asOf, dataFreshness: s.freshness,
    regime: s.regime ? { primary: s.regime.primary, flags: s.regime.flags, confidence: s.regime.confidence, metrics: s.regime.metrics } : null,
    entry: s.entry, confirmation: s.confirmation, stop: s.stop, targets: s.targets, invalidation: s.invalidation, timeExit: s.timeExit,
    riskPerShare: s.riskPerShare, rewardPerShare: s.rewardPerShare, rewardRisk: s.rewardRisk, quantity: s.sizing?.quantity ?? null, plannedRisk: s.sizing?.plannedRisk ?? null,
    estimatedCosts: s.costs?.total ?? null, score: s.score?.total ?? null, scoreIsNotAProbability: true, reasonsToAvoid: s.reasonsToAvoid,
    ...(quant ? { quantEvidence: quantFacts(quant) } : {}),
  }, {
    instrument: { id: s.symbol, name: s.name, kind: "equity", sector: s.sector },
    dataFreshness: { freshness: s.freshness, asOf: s.asOf, source: "end-of-day bars" },
    provenance: { engines: ["typescript-equity-setup", ...(quant ? ["python-quant-engine"] : [])], versions: { prompt: EQUITY_EXPLAIN.version, ...(quant ? { quantEvidence: quant.modelVersion } : {}) } },
    limitations: [
      "A stop is a planned exit, not a guaranteed fill; gaps can exceed the planned risk.",
      ...(s.costs ? [] : ["Transaction costs were not estimated for this plan."]),
    ],
    riskConstraints: s.sizing ? { quantity: s.sizing.quantity, plannedRisk: s.sizing.plannedRisk, capitalUsed: s.sizing.capitalUsed, limitedBy: s.sizing.limitedBy } : { notApplicable: "no plan was sized" },
  });
}

export function deterministicExplanation(s: EquitySetup): Explanation {
  const r = s.regime;
  return {
    summary: s.entry
      ? `${s.name}: ${s.setup.toLowerCase()} in a ${r?.primary.toLowerCase() ?? "unclassified"} market. Status: ${s.status}. Entry ${s.entry.low}–${s.entry.high} only after: ${s.confirmation}`
      : `${s.name}: ${s.status}. ${s.reasonsToAvoid[0] ?? ""}`,
    reasoning: (r?.evidence ?? []).slice(0, 5).map((e) => e.detail),
    risks: [s.invalidation ? `Invalidation: ${s.invalidation}` : "", ...(r?.flags ?? []).map((f) => `Regime flag: ${f}`)].filter(Boolean),
    avoidIf: s.reasonsToAvoid.slice(0, 5),
  };
}

export async function explainEquity(ai: AIClient, s: EquitySetup, userId: number | null, fresh = false, quant: EquityQuantEvidence | null = null): Promise<AIResult<Explanation>> {
  const f = equityFacts(s, quant);
  return ai.generate<Explanation>({ prompt: EQUITY_EXPLAIN, vars: f, userId, fresh, fallback: () => deterministicExplanation(s), check: (v) => checkGrounded(v, f, s.status) });
}
