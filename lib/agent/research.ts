// XI.01: research visibility, recommendation qualification and notification are separate thresholds.
//
// Before this, a scan row was only shown as an "idea" at conviction 80+, and conviction without a Claude TAKE
// is |bias| × 1.25 × 0.9 (rounded), so a rules-only idea needed |bias| ≥ 71 while the engine already calls BUY at |bias| ≥ 22.
// Almost every scan therefore produced research but no visible ideas, and the reason was never shown.
//
// The fix does NOT lower any standard. The qualification bar (IDEA_MIN_CONVICTION = 80) and the Telegram
// threshold (the owner's setting, default 85) are unchanged. What changes is that every analysed instrument is
// now visible as research, sorted into a tier with the reason it did or did not qualify and what is missing.
// Pure functions; unit tested in tests/agent-research.test.ts.
import { IDEA_MIN_CONVICTION } from "./scanplan.ts";

/** Engine thresholds, in one place so the page can explain them. `signal` is buildPlan's default. */
export const AGENT_THRESHOLDS = {
  /** Every analysed instrument is research and is shown; there is no visibility cut. */
  research: 0,
  /** |bias score| at which the rule engine proposes a contract (lib/agent/engine.ts buildPlan). */
  signal: 22,
  /** |bias score| at which a no-signal instrument is listed as "developing" rather than "no edge". */
  developing: 15,
  /** Conviction at which a signal becomes a qualified recommendation (contracts and strategies). */
  qualify: IDEA_MIN_CONVICTION,
} as const;

/** Why a row stopped where it did. Older stored rows have no stage; it is derived from their text then. */
export type Stage = "error" | "no_edge" | "no_contract" | "cutoff" | "claude_wait" | "claude_avoid" | "signal";
export type Tier = "qualified" | "awaiting" | "developing" | "rejected";

export const TIER_LABEL: Record<Tier, string> = {
  qualified: "Qualified recommendation",
  awaiting: "Awaiting confirmation",
  developing: "Developing (watchlist)",
  rejected: "Rejected",
};
export const TIER_MEANING: Record<Tier, string> = {
  qualified: `Signal with conviction ${AGENT_THRESHOLDS.qualify}+ and a contract or defined-risk strategy. Conviction is the strength of the setup, not a probability of profit.`,
  awaiting: `The rules found a direction and a contract, but conviction is below ${AGENT_THRESHOLDS.qualify} or Claude asked to wait.`,
  developing: `A bias of ${AGENT_THRESHOLDS.developing}–${AGENT_THRESHOLDS.signal - 1}: not yet a signal; watch the listed levels.`,
  rejected: "No usable analysis: data failed, no edge, no liquid contract, past the intraday cutoff, or Claude advised against it.",
};

export const STAGE_LABEL: Record<Stage, string> = {
  error: "Data or broker error",
  no_edge: "No clear edge",
  no_contract: "No liquid contract in the delta band",
  cutoff: "Past the intraday entry cutoff",
  claude_wait: "Claude review: WAIT",
  claude_avoid: "Claude review: AVOID",
  signal: `Rule signal below conviction ${IDEA_MIN_CONVICTION}`,
};

/** The fields of a stored scan row this module reads (lib/agent/service.ts ScanRow). */
export type ResearchRowInput = {
  symbol: string; style: string; action: string; score: number; summary: string; claude: string | null; signal: boolean;
  conviction: number; error?: string; stage?: Stage; strength?: number;
  ideas?: { contract: unknown | null; strategies: { conviction?: number }[] } | null;
};

/** Rule strength without Claude (same formula as scanplan conviction() with no review). */
export const ruleStrength = (score: number) => Math.round(Math.min(100, Math.abs(score) * 1.25) * 0.9);

/** Smallest |bias score| whose rules-only strength reaches `conviction` (71 for 80). */
export function minBiasFor(conviction: number): number {
  for (let s = 0; s <= 100; s++) if (ruleStrength(s) >= conviction) return s;
  return 101;
}

/** The stage of a row: the stored one, or derived from the fields older rows already had. */
export function stageOf(r: ResearchRowInput): Stage {
  if (r.stage) return r.stage;
  if (r.error || r.action === "ERROR") return "error";
  if (r.signal) return "signal";
  if (r.action === "BUY") return r.claude === "AVOID" ? "claude_avoid" : r.claude === "WAIT" ? "claude_wait" : "cutoff";
  return /no liquid contract/i.test(r.summary) ? "no_contract" : "no_edge";
}

export type Classified = {
  tier: Tier; stage: Stage; reason: string;
  /** Conditions still unmet before this becomes a qualified recommendation (empty when qualified or not applicable). */
  unmet: string[];
  /** Rule strength 0–100 (no Claude), shown for every analysed row. */
  strength: number;
};

export function classifyRow(r: ResearchRowInput): Classified {
  const stage = stageOf(r);
  const strength = r.strength ?? (stage === "error" ? 0 : ruleStrength(r.score));
  const abs = Math.abs(r.score);
  const hasIdea = Boolean(r.ideas && (r.ideas.contract || r.ideas.strategies?.length));
  const q = AGENT_THRESHOLDS.qualify;
  // A defined-risk strategy has its own conviction (60% directional + 40% rank) and is built independently of the
  // single-option verdict, so it can qualify when the single option is below 80 or got WAIT / AVOID.
  const best = Math.max(0, ...(r.ideas?.strategies ?? []).map((x) => x.conviction ?? 0));
  if (stage !== "error" && best >= q) return { tier: "qualified", stage, reason: `Defined-risk strategy at conviction ${best}`, unmet: [], strength };
  switch (stage) {
    case "error":
      return { tier: "rejected", stage, reason: r.error || r.summary || "Analysis failed", unmet: [], strength };
    case "no_contract":
      return { tier: "rejected", stage, reason: r.summary, unmet: ["A liquid contract in the delta band"], strength };
    case "cutoff":
      return { tier: "rejected", stage, reason: "Intraday entries are not proposed after the cutoff.", unmet: [], strength };
    case "claude_avoid":
      return { tier: "rejected", stage, reason: "Claude reviewed the rule signal and advised AVOID.", unmet: [], strength };
    case "claude_wait":
      return { tier: "awaiting", stage, reason: "Claude reviewed the rule signal and asked to WAIT for confirmation.", unmet: ["Claude TAKE on a later scan"], strength };
    case "no_edge": {
      const need = [`|bias| ≥ ${AGENT_THRESHOLDS.signal} for a signal (now ${r.score > 0 ? "+" : ""}${r.score})`];
      return abs >= AGENT_THRESHOLDS.developing
        ? { tier: "developing", stage, reason: r.summary, unmet: need, strength }
        : { tier: "rejected", stage, reason: r.summary || "No clear edge", unmet: need, strength };
    }
    case "signal": {
      if (r.conviction >= q && hasIdea) return { tier: "qualified", stage, reason: `Conviction ${r.conviction}`, unmet: [], strength };
      const unmet: string[] = [];
      if (r.conviction < q) unmet.push(`Conviction ${q}+ (now ${r.conviction})`);
      if (!r.claude) unmet.push(r.conviction < q && strength < q ? `Claude TAKE review (not run in this scan), or a rule bias of ±${minBiasFor(q)}` : "Claude TAKE review (not run in this scan)");
      if (r.conviction >= q && !hasIdea) unmet.push("A priced contract or defined-risk strategy");
      return { tier: "awaiting", stage, reason: "Rule signal below the qualification bar.", unmet, strength };
    }
  }
}

export type ResearchSummary = {
  analysed: number; failed: number;
  tiers: Record<Tier, number>;
  /** Rejection and wait reasons with counts, most frequent first. */
  reasons: { stage: Stage; label: string; count: number }[];
};

export function researchSummary(rows: ResearchRowInput[]): ResearchSummary {
  return summarizeItems(classifyRows(rows));
}

/** A classified row, as the page and the health report show it. */
export type ResearchItem = { symbol: string; style: string; score: number; conviction: number } & Classified;

/** Classifies and orders rows: qualified, awaiting, developing, rejected; strongest first within a tier. */
export function classifyRows(rows: ResearchRowInput[]): ResearchItem[] {
  const order: Record<Tier, number> = { qualified: 0, awaiting: 1, developing: 2, rejected: 3 };
  return rows
    .map((r) => ({ symbol: r.symbol, style: r.style, score: r.score, conviction: r.conviction, ...classifyRow(r) }))
    .sort((a, b) => order[a.tier] - order[b.tier] || b.conviction - a.conviction || b.strength - a.strength || a.symbol.localeCompare(b.symbol) || a.style.localeCompare(b.style));
}

/** Tier counts and not-qualified reasons from classified rows. */
export function summarizeItems(items: ResearchItem[]): ResearchSummary {
  const tiers: Record<Tier, number> = { qualified: 0, awaiting: 0, developing: 0, rejected: 0 };
  const by = new Map<Stage, number>();
  let failed = 0;
  for (const c of items) {
    tiers[c.tier]++;
    if (c.stage === "error") failed++;
    if (c.tier !== "qualified") by.set(c.stage, (by.get(c.stage) ?? 0) + 1);
  }
  const reasons = [...by.entries()].map(([stage, count]) => ({ stage, label: STAGE_LABEL[stage], count })).sort((a, b) => b.count - a.count || a.stage.localeCompare(b.stage));
  return { analysed: items.length - failed, failed, tiers, reasons };
}
