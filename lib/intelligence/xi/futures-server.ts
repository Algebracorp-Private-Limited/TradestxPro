import "server-only";
/** XI.09 futures intelligence on the server's data sources (owner-only, research only). */
import { agentGate } from "../../agent/owner-gate.ts";
import { ResearchContext } from "./context.ts";
import { futuresResearch, type FuturesBrief } from "./futures-research.ts";
import { serverSources } from "./sources.ts";
import { UNDERLYING_INDEX } from "../../options/underlyings.ts";

export type { FuturesBrief };

/** `symbol` is an F&O underlying: an index (NIFTY, BANKNIFTY…) or a stock (RELIANCE…). */
export async function futuresIntelligence(userId: number, symbol: string, now = new Date()): Promise<FuturesBrief | { error: string }> {
  const sym = symbol.trim().toUpperCase();
  const assetClass = UNDERLYING_INDEX[sym] ? "index" : "equity";
  const ctx = new ResearchContext({ symbol: sym, assetClass }, serverSources(userId, now), now);
  const g = agentGate();
  return futuresResearch(ctx, g.actionable, g.personalized);
}
