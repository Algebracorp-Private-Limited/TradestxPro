import "server-only";
/** XI.06 multi-timeframe technical research on the server's data sources (owner-only, research only). */
import { ResearchContext } from "./context.ts";
import { serverSources } from "./sources.ts";
import { profileResearch, type TechnicalBrief } from "./mtf-research.ts";
import type { Horizon, Profile } from "./mtf.ts";
import type { AssetClass } from "./types.ts";

export type { TechnicalBrief };

export async function technicalResearch(userId: number, req: { symbol: string; assetClass: AssetClass }, horizon: Horizon, now = new Date(), profile?: Profile): Promise<TechnicalBrief> {
  return profileResearch(new ResearchContext(req, serverSources(userId, now), now), horizon, now, profile);
}
