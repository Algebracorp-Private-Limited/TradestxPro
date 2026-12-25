import "server-only";
/**
 * XI.11 commodity intelligence on the server (owner-only, research only). No MCX market-data source is configured
 * (the XI.02 provider matrix lists the brokers that offer MCX but are not called yet), so the research reports what
 * is missing instead of estimating prices. A feed adapter plugs in here when one is integrated.
 */
import { agentGate } from "../../agent/owner-gate.ts";
import { sourceGap } from "./asset-core.ts";
import { commodityResearch, COMMODITY_BY_SYMBOL, type CommodityBrief, type CommodityFeed } from "./commodity-research.ts";

export type { CommodityBrief };

/** The configured commodity feed for a symbol, or why there is none. */
export async function commodityFeed(symbol: string): Promise<CommodityFeed | { unavailable: string[] }> {
  const g = sourceGap("commodities");
  return { unavailable: [`No MCX market-data source is integrated for ${symbol}.`, ...g.gaps, "An MCX instrument master (contract months, lot sizes, tick sizes, tender periods) is also needed."] };
}

export async function commodityIntelligence(symbol: string, now = new Date()): Promise<CommodityBrief | { error: string }> {
  const sym = symbol.trim().toUpperCase();
  if (!COMMODITY_BY_SYMBOL[sym]) return { error: `${sym} is not a researched commodity.` };
  const g = agentGate();
  return commodityResearch(sym, await commodityFeed(sym), { actionable: g.actionable, personalized: g.personalized, constraints: null, now });
}
