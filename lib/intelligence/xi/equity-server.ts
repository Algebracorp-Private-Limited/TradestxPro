import "server-only";
/** XI.08 equity intelligence on the server's data sources (owner-only, research only). */
import { agentGate } from "../../agent/owner-gate.ts";
import { ResearchContext } from "./context.ts";
import { equityResearch, type EquityBrief } from "./equity-research.ts";
import { serverSources } from "./sources.ts";

export type { EquityBrief };

export async function equityIntelligence(userId: number, symbol: string, now = new Date()): Promise<EquityBrief | { error: string }> {
  const ctx = new ResearchContext({ symbol, assetClass: "equity" }, serverSources(userId, now), now);
  const g = agentGate();
  return equityResearch(ctx, g.actionable, g.personalized);
}
