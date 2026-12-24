/**
 * Resolution of a research request to the shared instrument identity (pure; the lookup is injected). NSE cash
 * equities and NSE indices are wired; an index can be named by its key ("NIFTY 50") or its F&O underlying ("NIFTY").
 * Commodity, forex and crypto requests resolve to an identity without a data series, so their agents can report
 * honestly that no data source is wired instead of the request failing as unknown.
 */
import { UNDERLYING_INDEX } from "../../options/underlyings.ts";
import type { ResearchRequest, ResolvedInstrument } from "./types.ts";

export type Lookup = (id: string) => Promise<{ id: string; name: string; industry: string | null; foEligible: boolean } | null>;

const INDEX_UNDERLYING: Record<string, string> = Object.fromEntries(Object.entries(UNDERLYING_INDEX).map(([u, k]) => [k, u]));

export const normaliseSymbol = (s: string) => s.trim().toUpperCase().replace(/\s+/g, " ").slice(0, 40);

export async function resolveRequest(req: ResearchRequest, lookup: Lookup): Promise<ResolvedInstrument | null> {
  const sym = normaliseSymbol(req.symbol);
  if (!sym) return null;
  if (req.assetClass === "equity") {
    if (!/^[A-Z0-9&.-]{1,30}$/.test(sym)) return null;
    const i = await lookup(`NSE:${sym}`);
    return i ? { id: i.id, assetClass: "equity", symbol: sym, name: i.name, industry: i.industry, series: `NSE:${sym}`, underlying: i.foEligible ? sym : null } : null;
  }
  if (req.assetClass === "index") {
    const key = UNDERLYING_INDEX[sym] ?? sym;
    if (!/^[A-Z0-9 &.-]{2,40}$/.test(key)) return null;
    const i = await lookup(`NSEIDX:${key}`);
    return i ? { id: i.id, assetClass: "index", symbol: key, name: i.name, industry: null, series: `NSEIDX:${key}`, underlying: INDEX_UNDERLYING[key] ?? null } : null;
  }
  if (!/^[A-Z0-9 &./-]{1,40}$/.test(sym)) return null;
  return { id: `${req.assetClass.toUpperCase()}:${sym}`, assetClass: req.assetClass, symbol: sym, name: sym, industry: null, series: "", underlying: null };
}
