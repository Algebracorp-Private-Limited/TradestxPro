/**
 * Loads everything the investment engine reads for one NSE equity: stored statements, the latest close, peers in the
 * same industry with their closes, and closes at past period ends. Shared by the Investment AI route and XI.07.
 */
import type postgres from "postgres";
import { dailyBars } from "../market-data/data.ts";
import { scanTablesAvailable } from "../market-scan/jobs.ts";
import type { Bar } from "../market-data/data.ts";
import type { Provenance } from "../core/types.ts";
import { getCompany, peersOf, type StoredCompany } from "./store.ts";

type Sql = postgres.Sql;

export type InvestmentInputs = {
  storage: boolean;
  stored: StoredCompany | null;
  bars: Bar[];
  priceProvenance: Provenance;
  price: number | null;
  priceDate: string | null;
  /** Peers with their latest close and its provenance (callers screen them before valuing: `usablePeers`). */
  peers: { symbol: string; company: StoredCompany["company"]; price: number; provider: StoredCompany["provider"]; priceProvenance: Provenance }[];
  historicalPrices: Record<string, number>;
};

/** Close on the last bar at or before `date` within a week; undefined otherwise. */
export function closeOn(bars: readonly Bar[], date: string): number | undefined {
  const t = Date.parse(date + "T00:00:00Z") / 1000;
  for (let i = bars.length - 1; i >= 0; i--) if (bars[i].t <= t) return t - bars[i].t < 7 * 86400 ? bars[i].c : undefined;
  return undefined;
}

export async function loadInvestmentInputs(sql: Sql, symbol: string, now = new Date()): Promise<InvestmentInputs> {
  const storage = await scanTablesAvailable(sql);
  const stored = storage ? await getCompany(sql, symbol) : null;
  const all = await dailyBars(sql, `NSE:${symbol}`, 2000, now);
  const cut = now.getTime() / 1000;
  const bars = all.value.filter((b) => b.t <= cut);
  const last = bars.at(-1);
  const peerRows = stored ? await peersOf(sql, symbol, stored.company.industry) : [];
  const peers = (await Promise.all(peerRows.map(async (x) => {
    const res = await dailyBars(sql, `NSE:${x.symbol}`, 10, now);
    const pb = res.value.filter((b) => b.t <= cut);
    return { symbol: x.symbol, company: x.company, provider: x.provider, price: pb.at(-1)?.c ?? NaN, priceProvenance: res.provenance };
  }))).filter((x) => Number.isFinite(x.price));
  const historicalPrices: Record<string, number> = {};
  if (stored) for (const p of stored.company.periods) {
    const c = closeOn(bars, p.periodEnd);
    if (c !== undefined) historicalPrices[p.periodEnd] = c;
  }
  return {
    storage, stored, bars, priceProvenance: all.provenance, price: last?.c ?? null,
    priceDate: last ? new Date(last.t * 1000).toISOString().slice(0, 10) : null, peers, historicalPrices,
  };
}
