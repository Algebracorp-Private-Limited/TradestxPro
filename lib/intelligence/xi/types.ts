/**
 * XIntelligence (XI.04) shared types. Every specialist agent returns one AgentFinding; the master agent consolidates
 * them into a research decision. Agreement counts are counts of agents, never a probability of profit.
 */
import type { Provenance } from "../core/types.ts";

export type AgentId =
  | "market" | "sector" | "equity" | "futures" | "options" | "commodity" | "forex" | "crypto"
  | "technical" | "quant" | "strategy" | "risk" | "monitoring" | "verification" | "master";

/** What the owner asked to research. NSE cash equities and NSE indices are wired in XI.04. */
export type AssetClass = "equity" | "index" | "commodity" | "forex" | "crypto";

export type Stance = "bullish" | "bearish" | "neutral";

export type FindingStatus =
  /** The agent ran on real data. */
  | "ok"
  /** The agent applies, but its inputs are missing, too short or stale. */
  | "insufficient_data"
  /** The agent does not apply to this instrument (for example futures on a stock without F&O). */
  | "not_applicable"
  /** The agent applies, but no data source or engine is wired for it yet. */
  | "unavailable"
  /** The agent failed or timed out; the others are unaffected. */
  | "error";

export type EvidenceLine = { label: string; value: string | number | null; detail?: string };

export type AgentFinding = {
  agent: AgentId;
  status: FindingStatus;
  /** Directional view, or null when the agent is descriptive (options positioning, risk, verification). */
  stance: Stance | null;
  summary: string;
  evidence: EvidenceLine[];
  warnings: string[];
  /** Issues that stop the master agent from forming a view (verification) or from treating it as tradeable (risk). */
  blocking: string[];
  missing: string[];
  /** Where the numbers came from. */
  provenance: Provenance[];
  durationMs: number;
};

export type ResearchRequest = {
  symbol: string;
  assetClass: AssetClass;
  horizon?: "swing" | "positional" | "short-term-investment";
  constraints?: Partial<ResearchConstraints>;
};

export type ResearchConstraints = {
  capital: number; maxRiskPerTrade: number; maxCapitalPerTrade: number; minRewardRisk: number; minLiquidity: number;
};

/** The constraints the equity research page uses by default, so the orchestrator and the page agree. */
export const DEFAULT_CONSTRAINTS: ResearchConstraints = {
  capital: 500_000, maxRiskPerTrade: 5_000, maxCapitalPerTrade: 100_000, minRewardRisk: 1.5, minLiquidity: 5e7,
};

export type ResolvedInstrument = {
  /** Shared instrument identifier (`NSE:RELIANCE`, `NSEIDX:NIFTY 50`). */
  id: string;
  assetClass: AssetClass;
  symbol: string;
  name: string;
  industry: string | null;
  /** Daily-bar series of the instrument. */
  series: string;
  /** F&O underlying symbol when the instrument has NSE derivatives, else null. */
  underlying: string | null;
};

export type MasterView = "bullish" | "bearish" | "neutral" | "mixed" | "no_decision";

export type MasterDecision = {
  view: MasterView;
  /** Directional agents that ran on real data, by stance. A count of agents, not a probability. */
  agreement: { bullish: number; bearish: number; neutral: number; directional: number };
  basis: string[];
  /** Verification issues that prevented a view. */
  blockers: string[];
  /** Risk issues: the view stands as research, but is not a tradeable setup. */
  riskVetoes: string[];
  warnings: string[];
  /** Always true in XI.04: actionable plans stay with the engines behind ACTIONABLE_RECOMMENDATIONS. */
  researchOnly: true;
  note: string;
};

export type SharedStats = { key: string; requests: number; computations: number }[];

export type ResearchResult = {
  request: ResearchRequest;
  instrument: ResolvedInstrument | null;
  findings: AgentFinding[];
  master: MasterDecision;
  shared: SharedStats;
  startedAt: string;
  durationMs: number;
  version: string;
};

export const XI_ORCHESTRATOR_VERSION = "xi-orchestrator-1.0.0";
