/**
 * XChart Multi-AI Intelligence on the /charts terminal (B.29): presentation helpers for the independent readings
 * returned by /api/intelligence/tradevision?consensus=1. The engine is lib/intelligence/ai-providers/consensus.ts
 * (shared, provider-independent) and lib/intelligence/tradevision/consensus.ts (chart prompt, grounding, drawings).
 * Nothing here computes a combined score: readings are counted and shown side by side.
 * Methodology: docs/project/XCHART_MULTI_AI_METHODOLOGY.md.
 */
import type { Agreement, RosterEntry } from "../intelligence/ai-providers/consensus.ts";
import type { ChartConsensus } from "../intelligence/tradevision/consensus.ts";
import type { DrawingSpec } from "../xchart-sdk/drawings/types.ts";

export type MultiAiConsensus = ChartConsensus & { roster: RosterEntry[] };

export const PROVIDER_LABEL: Record<string, string> = { anthropic: "Claude", openai: "OpenAI", gemini: "Gemini", deepseek: "DeepSeek", grok: "Grok", mistral: "Mistral", mock: "Mock" };
export const READING_COLOR: Record<string, string> = { bullish: "#22c55e", bearish: "#ef4444", neutral: "#64748b", insufficient: "#eab308" };

/** One line describing how the answering providers' readings compare. Counts only; never a score. */
export function agreementText(r: { agreement: Agreement; answered: number; abstained: number; counts: Record<string, string[]>; dissent: string[] }): string {
  const name = (ps: string[]) => ps.map((p) => PROVIDER_LABEL[p] ?? p).join(", ");
  const parts = Object.entries(r.counts).map(([k, ps]) => `${k} ${ps.length} (${name(ps)})`).join(" · ");
  const abst = r.abstained ? `; ${r.abstained} abstained` : "";
  switch (r.agreement) {
    case "none": return `No provider answered${abst}. There is no AI reading to compare.`;
    case "single": return `One reading only: ${parts}${abst}. Consensus needs at least two answering providers.`;
    case "unanimous": return `All ${r.answered} answering providers agree: ${parts}${abst}.`;
    case "majority": return `Majority, with dissent from ${name(r.dissent)}: ${parts}${abst}.`;
    default: return `Split, no majority: ${parts}${abst}.`;
  }
}

/** Configured providers that can take part, and the rest with their reason (nothing is activated here). */
export function rosterSummary(roster: readonly RosterEntry[]) {
  const configured = roster.filter((r) => r.status === "configured");
  return { configured, others: roster.filter((r) => r.status !== "configured"), canCompare: configured.length >= 2 };
}

/** Drawings to add for one provider, or for every answering provider when `provider` is null. */
export function drawingsToAdd(c: MultiAiConsensus, provider: string | null): DrawingSpec[] {
  return c.members.filter((m) => provider === null || m.provider === provider).flatMap((m) => m.drawings.map((d) => d.drawing));
}
