import "server-only";
/** XI.10 options intelligence on the server's data sources (owner-only, research only). */
import { gate } from "../present.ts";
import { ResearchContext } from "./context.ts";
import { optionsResearch, type OptionsBrief, type OptionsHorizon } from "./options-research.ts";
import { serverSources } from "./sources.ts";
import { UNDERLYING_INDEX } from "../../options/underlyings.ts";

export type { OptionsBrief, OptionsHorizon };

/** `symbol` is an F&O underlying: an index (NIFTY, BANKNIFTY…) or a stock (RELIANCE…). */
export async function optionsIntelligence(userId: number, symbol: string, horizon: OptionsHorizon, now = new Date()): Promise<OptionsBrief | { error: string }> {
  const sym = symbol.trim().toUpperCase();
  const ctx = new ResearchContext({ symbol: sym, assetClass: UNDERLYING_INDEX[sym] ? "index" : "equity" }, serverSources(userId, now), now);
  const g = gate();
  return optionsResearch(ctx, horizon, g.actionable, g.personalized);
}
