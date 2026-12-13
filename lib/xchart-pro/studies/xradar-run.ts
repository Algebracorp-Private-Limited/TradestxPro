/**
 * XMarket Radar scan orchestration (B.54): loads each symbol's bars and end-of-day OI through injected loaders, keeps
 * completed bars only, computes the radar features and ranks the universe. Loaders are injected so the route uses the
 * app's market-data and OI stores and tests use fixtures; nothing here fetches on its own.
 */
import type { OBar } from "../analytics/core.ts";
import { alignOi } from "../analytics/xinterest.ts";
import { completedCount } from "../pattern-markers.ts";
import type { OiData } from "../oi-store.ts";
import { radarFeatures, rankUniverse, XRADAR_VERSION, type RadarRow } from "./xradar.ts";

export type RadarDeps = {
  bars(symbol: string, tf: string): Promise<{ name: string; source: string; bars: OBar[] } | null>;
  oi(symbol: string): Promise<OiData>;
  now: number;
};
export type RadarScan = { version: typeof XRADAR_VERSION; tf: string; asOf: number | null; rows: RadarRow[]; stale: string[]; sources: string[] };

const EOD = new Set(["1D", "1W", "1M"]);
const MINUTES: Record<string, number> = { "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240 };

/** Bars per year used to annualise EWMA volatility (NSE: 252 sessions of 375 minutes). */
export function periodsPerYear(tf: string): number {
  if (tf === "1W") return 52;
  if (tf === "1M") return 12;
  const m = MINUTES[tf];
  return m ? 252 * Math.max(1, Math.round(375 / m)) : 252;
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

export async function runRadar(symbols: string[], tf: string, deps: RadarDeps): Promise<RadarScan> {
  const intraday = !EOD.has(tf);
  const sources = new Set<string>();
  const rows = await pool(symbols, 4, async (symbol): Promise<RadarRow> => {
    try {
      const res = await deps.bars(symbol, tf);
      if (!res) return { ...radarFeatures(symbol, symbol, [], { intraday }), reason: "Unknown symbol or timeframe." };
      sources.add(res.source);
      const done = res.bars.slice(0, completedCount(res.bars.map((b) => b.t), tf, deps.now));
      let oi: number[] | null = null;
      if (!intraday) {
        const d = await deps.oi(symbol).catch(() => null);
        if (d && d.status === "ok") oi = alignOi(done, d.days, tf as "1D" | "1W" | "1M").futOi;
      }
      return radarFeatures(symbol, res.name, done, { intraday, oi, periodsPerYear: periodsPerYear(tf) });
    } catch {
      return { ...radarFeatures(symbol, symbol, [], { intraday }), reason: "Market data source is unavailable right now." };
    }
  });
  const ranked = rankUniverse(rows);
  return { version: XRADAR_VERSION, tf, asOf: ranked.asOf, rows: ranked.rows, stale: ranked.stale, sources: [...sources] };
}
