import "server-only";
/**
 * XI.12 forex intelligence on the server (owner-only, research only). No currency-derivatives source is integrated
 * (the XI.02 provider matrix lists the brokers that offer NSE CDS but are not called yet), so the research reports
 * the gap instead of estimating rates. A feed adapter plugs in here when one is integrated.
 */
import { agentGate } from "../../agent/owner-gate.ts";
import { sourceGap } from "./asset-core.ts";
import { forexResearch, PAIR_BY_ID, type ForexBrief, type ForexFeed } from "./forex-research.ts";

export type { ForexBrief };

export async function forexFeed(pair: string): Promise<ForexFeed | { unavailable: string[] }> {
  const g = sourceGap("forex");
  const intl = PAIR_BY_ID[pair]?.kind === "international";
  return { unavailable: [intl ? `${pair} is not exchange-listed in India; it needs an international reference-rate feed with redistribution rights.` : `No currency-derivatives (NSE / BSE CDS) market-data source is integrated for ${pair}.`, ...(intl ? [] : g.gaps), "A currency instrument master (contract months, lot sizes, tick sizes) is also needed."] };
}

export async function forexIntelligence(pair: string, now = new Date()): Promise<ForexBrief | { error: string }> {
  const p = pair.trim().toUpperCase().replace(/[^A-Z]/g, "");
  if (!PAIR_BY_ID[p]) return { error: `${p} is not a researched currency pair.` };
  const g = agentGate();
  return forexResearch(p, await forexFeed(p), { actionable: g.actionable, personalized: g.personalized, constraints: null, now });
}
