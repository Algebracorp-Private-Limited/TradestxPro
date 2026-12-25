import "server-only";
/** XI.10 options intelligence on the server's data sources (owner-only, research only). */
import { agentGate } from "../../agent/owner-gate.ts";
import { ResearchContext } from "./context.ts";
import { optionsResearch, type OptionsBrief, type OptionsHorizon } from "./options-research.ts";
import { serverSources } from "./sources.ts";
import { UNDERLYING_INDEX } from "../../options/underlyings.ts";
import { contractChartHref } from "../../options/chart-links.ts";
import { db } from "../../db";

export type { OptionsBrief, OptionsHorizon };

/** `symbol` is an F&O underlying: an index (NIFTY, BANKNIFTY…) or a stock (RELIANCE…). */
export async function optionsIntelligence(userId: number, symbol: string, horizon: OptionsHorizon, now = new Date()): Promise<OptionsBrief | { error: string }> {
  const sym = symbol.trim().toUpperCase();
  const ctx = new ResearchContext({ symbol: sym, assetClass: UNDERLYING_INDEX[sym] ? "index" : "equity" }, serverSources(userId, now), now);
  const g = agentGate();
  const b = await optionsResearch(ctx, horizon, g.actionable, g.personalized);
  if ("error" in b || !b.selected) return b;
  // The selected contract's chart: its NFO token from the contract master (same lookup as the option screener).
  const c = b.selected.candidate;
  const sql = await db();
  const rows = await sql<{ token: string }[]>`
    SELECT token FROM derivative_contracts
     WHERE exchange = 'NFO' AND instrument_type IN ('OPTIDX', 'OPTSTK') AND underlying = ${b.underlying}
       AND expiry = ${c.expiry}::date AND strike = ${c.strike}::numeric AND option_type = ${c.right}
     ORDER BY token LIMIT 1`.catch(() => []);
  const href = contractChartHref("NFO", rows[0]?.token);
  b.views.contract = href;
  b.views.contractNote = href ? null : `${c.expiry} ${c.strike} ${c.right} is not in the broker contract master, so its chart cannot be opened.`;
  return b;
}
