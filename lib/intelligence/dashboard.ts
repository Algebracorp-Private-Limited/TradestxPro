/** AI Intelligence dashboard data: market direction, indices, breadth, sectors, volatility, freshness, scans. */
import type postgres from "postgres";
import { provenance } from "./core/freshness.ts";
import { isInsufficient, type Provenance } from "./core/types.ts";
import { dailyBars } from "./market-data/data.ts";
import { detectRegime, type Regime } from "./technical/regime.ts";
import { breadthSnapshot } from "../market/breadth.ts";

type Sql = postgres.Sql;
const MAJOR = ["NIFTY 50", "NIFTY BANK", "NIFTY NEXT 50", "NIFTY MIDCAP 100", "NIFTY SMALLCAP 100", "NIFTY FINANCIAL SERVICES", "NIFTY IT", "INDIA VIX"];

export type Dashboard = {
  asOf: string | null;
  provenance: Provenance;
  marketRegime: Regime | null;
  marketRegimeMissing: string[];
  indices: { key: string; close: number | null; changePct: number | null; date: string | null }[];
  breadth: { advances: number; declines: number; unchanged: number; above200: number; total: number; newHighs: number; newLows: number } | null;
  sectors: { industry: string; members: number; avgChangePct: number; advancing: number }[];
  vix: { close: number | null; changePct: number | null } | null;
};

export async function dashboardData(sql: Sql, now = new Date()): Promise<Dashboard> {
  const bars = await dailyBars(sql, "NSEIDX:NIFTY 50", 400, now);
  const reg = bars.value.length ? detectRegime({ high: bars.value.map((b) => b.h), low: bars.value.map((b) => b.l), close: bars.value.map((b) => b.c) }) : null;
  const idx = await sql<{ key: string; close: number | null; change_pct: number | null; last_d: Date | null }[]>`SELECT key, close, change_pct, last_d FROM market_indices WHERE key IN ${sql(MAJOR)}`;
  // Breadth and sectors come from the market terminal's breadth engine (same universe, guards and rules as /markets/breadth).
  const br = await breadthSnapshot(sql, {});
  const b = br.counts;
  const vix = idx.find((x) => x.key === "INDIA VIX");
  const latest = br.asOf ?? bars.provenance.exchangeTime;
  return {
    asOf: latest,
    provenance: provenance({ source: "NSE EOD (bhavcopies, screener snapshot)", kind: "eod-file", exchangeTime: latest, entitlement: "public-eod", now }),
    marketRegime: reg && !isInsufficient(reg) ? reg : null,
    marketRegimeMissing: reg && isInsufficient(reg) ? reg.reasons : reg ? [] : ["NIFTY 50 daily history"],
    indices: MAJOR.map((k) => {
      const r = idx.find((x) => x.key === k);
      return { key: k, close: r?.close ?? null, changePct: r?.change_pct ?? null, date: r?.last_d ? r.last_d.toISOString().slice(0, 10) : null };
    }),
    breadth: b.members ? {
      advances: b.advances, declines: b.declines, unchanged: b.unchanged, above200: b.above.ema200.above, total: b.above.ema200.eligible,
      newHighs: b.newHighs, newLows: b.newLows,
    } : null,
    sectors: br.sectors.filter((x) => x.avgChangePct !== null).sort((x, y) => (y.avgChangePct as number) - (x.avgChangePct as number))
      .map((x) => ({ industry: x.sector, members: x.members, avgChangePct: x.avgChangePct as number, advancing: x.advances })),
    vix: vix ? { close: vix.close, changePct: vix.change_pct } : null,
  };
}
