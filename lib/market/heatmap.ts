// Market heatmap (MKT-06): colour and size metrics over the shared equity scope, grouped by sector or shown per
// stock, with drill-down from the market to a sector to its stocks. The layout itself is `treemap.ts`.
import type postgres from "postgres";
import { MARKET_BENCHMARK, iso } from "./breadth.ts";
import { equityScope, type Availability, type EquityFilters, type ScopeOptions } from "./equities.ts";
import type { ColourScale } from "./heat-scale.ts";

export { intensity, type ColourScale } from "./heat-scale.ts";

type Sql = postgres.Sql;

export type ColourMetric = "change_pct" | "vol_chg_pct" | "rel_vol" | "turnover" | "rel_strength" | "oi_chg_pct";
export type SizeMetric = "mcap" | "turnover" | "equal";
export type HeatGroup = "sector" | "industry" | "stock";


export type ColourDef = { id: ColourMetric; label: string; unit: string; explain: string; scale: ColourScale; needs: ("stats" | "futures")[]; aggregate: "mean" | "sum" };
export type SizeDef = { id: SizeMetric; label: string; explain: string; needs: "stats"[] };

export const COLOUR_METRICS: readonly ColourDef[] = [
  { id: "change_pct", label: "% price change", unit: "%", scale: { kind: "diverging", range: 4 }, needs: [], aggregate: "mean",
    explain: "Session close against the previous session's close. Not shown on a split, bonus or rights ex-date (unadjusted prices)." },
  { id: "vol_chg_pct", label: "Volume change", unit: "%", scale: { kind: "diverging", range: 150 }, needs: [], aggregate: "mean",
    explain: "Shares traded in the session against the previous session's shares traded. Not shown on a split or bonus ex-date." },
  { id: "rel_vol", label: "Relative volume", unit: "×", scale: { kind: "ratio", range: 4 }, needs: [], aggregate: "mean",
    explain: "Shares traded in the session divided by the 20-session average. 1× is a normal day." },
  { id: "turnover", label: "Turnover", unit: "₹", scale: { kind: "sequential" }, needs: ["stats"], aggregate: "sum",
    explain: "Traded value in rupees from NSE's daily PR bundle. Darker is more traded; groups show the total." },
  { id: "rel_strength", label: "Relative strength (20 sessions)", unit: "pp", scale: { kind: "diverging", range: 10 }, needs: [], aggregate: "mean",
    explain: "The stock's return minus the benchmark index's return over the same last 20 equity sessions, in percentage points (a stock that did not trade on the start session is measured from its last close before it). Not shown for a stock with a split, bonus or rights in the last 90 days." },
  { id: "oi_chg_pct", label: "Open interest change", unit: "%", scale: { kind: "diverging", range: 15 }, needs: ["futures"], aggregate: "mean",
    explain: "Change in open interest of the near-month stock future, F&O stocks only. OI shows open positions, not who holds them or their direction." },
];

export const SIZE_METRICS: readonly SizeDef[] = [
  { id: "mcap", label: "Market capitalisation", needs: ["stats"], explain: "Tile area is proportional to market capitalisation from NSE's daily PR bundle." },
  { id: "turnover", label: "Turnover", needs: ["stats"], explain: "Tile area is proportional to the session's traded value." },
  { id: "equal", label: "Equal weight", needs: [], explain: "Every stock has the same area; a sector's area is its number of stocks." },
];

/** Most stock tiles drawn at once; the largest by the chosen size are kept (and the rest disclosed). */
export const MAX_STOCK_TILES = 400;

export const GROUPS: readonly { id: HeatGroup; label: string }[] = [
  { id: "sector", label: "Sectors" }, { id: "industry", label: "Industries" }, { id: "stock", label: "Stocks" },
];

export function groupUnavailable(g: HeatGroup): string | null {
  return g === "industry"
    ? "Not available: NSE's basic-industry classification has no licensed source here yet; sectors come from NSE's index lists."
    : null;
}

export function metricUnavailable(m: ColourDef | SizeDef, a: Availability): string | null {
  if ((m.needs as string[]).includes("stats") && !a.stats) return "Not available yet: needs the NSE PR bundle table (migration 015, awaiting owner approval).";
  if ((m.needs as string[]).includes("futures") && !a.futures) return "Not available yet: needs the futures table (migration 004, awaiting owner approval).";
  return null;
}

export type HeatRow = {
  symbol: string; name: string; sector: string | null; change_pct: number | null; vol_chg_pct: number | null; rel_vol: number | null;
  turnover: number | null; ret20: number | null; recent_ca: boolean; fut_oi_chg_pct: number | null; mcap: number | null; has_derivatives: boolean;
};

export type HeatStock = { symbol: string; name: string; sector: string | null; value: number | null; size: number | null; changePct: number | null; fno: boolean };
export type HeatSector = { sector: string; value: number | null; size: number; members: number; valued: number };

/** A stock's colour value for a metric (null where it does not apply or is not comparable). */
export function colourValue(r: HeatRow, m: ColourMetric, benchRet20: number | null): number | null {
  switch (m) {
    case "change_pct": return r.change_pct;
    case "vol_chg_pct": return r.vol_chg_pct;
    case "rel_vol": return r.rel_vol;
    case "turnover": return r.turnover;
    case "rel_strength": return r.ret20 === null || r.recent_ca || benchRet20 === null ? null : r.ret20 - benchRet20;
    case "oi_chg_pct": return r.fut_oi_chg_pct;
  }
}

export function sizeValue(r: HeatRow, s: SizeMetric): number | null {
  const v = s === "equal" ? 1 : s === "mcap" ? r.mcap : r.turnover;
  return v !== null && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * Groups stocks into sector tiles. Area: the sum of member sizes (members without a size are left out of the area).
 * Colour: for a "sum" metric (turnover) the total; otherwise the mean of member values weighted by size (a simple
 * mean with equal weight), over members that have both a value and a size.
 */
export function aggregateSectors(stocks: HeatStock[], metric: ColourDef): HeatSector[] {
  const by = new Map<string, HeatStock[]>();
  for (const s of stocks) if (s.sector) by.set(s.sector, [...(by.get(s.sector) ?? []), s]);
  const out: HeatSector[] = [];
  for (const [sector, ms] of by) {
    const sized = ms.filter((x) => x.size !== null);
    const both = sized.filter((x) => x.value !== null);
    const size = sized.reduce((a, x) => a + (x.size as number), 0);
    let value: number | null = null;
    if (both.length) {
      if (metric.aggregate === "sum") value = both.reduce((a, x) => a + (x.value as number), 0);
      else {
        const w = both.reduce((a, x) => a + (x.size as number), 0);
        value = both.reduce((a, x) => a + (x.value as number) * (x.size as number), 0) / w;
      }
    }
    if (size > 0) out.push({ sector, value, size, members: ms.length, valued: both.length });
  }
  return out.sort((a, b) => b.size - a.size || a.sector.localeCompare(b.sector));
}

export type HeatmapQuery = { filters: EquityFilters; colour: ColourMetric; size: SizeMetric; group: HeatGroup; sector?: string };

export type HeatmapResult = {
  asOf: string | null; previousSession: string | null; availability: Availability;
  colour: ColourDef; size: SizeDef; group: HeatGroup; sector: string | null;
  unavailable: string | null;
  benchmark: { name: string; ret20: number | null } | null;
  sectors: HeatSector[];
  stocks: HeatStock[];
  coverage: { members: number; sized: number; valued: number; unclassified: number; shown: number };
};

/** Relative-strength lookback, in equity sessions. */
export const RS_SESSIONS = 20;

/**
 * Start of the relative-strength window: the equity session RS_SESSIONS sessions before `asOf` (from the session
 * calendar, not a series' own bars), so every stock and the benchmark are measured over the same dates.
 */
export async function rsWindowStart(sql: Sql, asOf: string): Promise<string | null> {
  const [r] = await sql<{ d: Date }[]>`
    SELECT d FROM eod_days WHERE exchange = 'NSE' AND kind = 'equity' AND status = 'ok' AND d <= ${asOf}
     ORDER BY d DESC OFFSET ${RS_SESSIONS} LIMIT 1`;
  return r ? iso(r.d) : null;
}

/**
 * Index return over the relative-strength window: close on `asOf` against close on the window start. Null when the
 * index has no close on either session (index file missing or not yet ingested), never a return over other dates.
 */
export async function indexRet20(sql: Sql, key: string, asOf: string): Promise<number | null> {
  const start = await rsWindowStart(sql, asOf);
  if (!start) return null;
  const rows = await sql<{ d: Date; c: number }[]>`
    SELECT d, c FROM candles WHERE series = ${`NSEIDX:${key}`} AND d IN (${start}, ${asOf}) ORDER BY d`;
  if (rows.length !== 2 || !(rows[0].c > 0)) return null;
  return (rows[1].c / rows[0].c - 1) * 100;
}

export async function runHeatmapQuery(sql: Sql, q: HeatmapQuery, opts: ScopeOptions = {}, avail?: Availability): Promise<HeatmapResult> {
  const sc = await equityScope(sql, q.filters, opts, avail);
  const colour = COLOUR_METRICS.find((m) => m.id === q.colour) ?? COLOUR_METRICS[0];
  const size = SIZE_METRICS.find((m) => m.id === q.size) ?? SIZE_METRICS[2];
  const group = q.sector ? "stock" : q.group;
  const base: HeatmapResult = {
    asOf: sc.asOf, previousSession: sc.previousSession, availability: sc.availability, colour, size, group, sector: q.sector ?? null,
    unavailable: groupUnavailable(group) ?? metricUnavailable(colour, sc.availability) ?? metricUnavailable(size, sc.availability),
    benchmark: null, sectors: [], stocks: [], coverage: { members: 0, sized: 0, valued: 0, unclassified: 0, shown: 0 },
  };
  if (!sc.asOf || base.unavailable) return base;

  let benchmark: HeatmapResult["benchmark"] = null;
  if (colour.id === "rel_strength") {
    const own = q.filters.index ? await indexRet20(sql, q.filters.index, sc.asOf) : null;
    benchmark = own !== null ? { name: q.filters.index!, ret20: own } : { name: MARKET_BENCHMARK, ret20: await indexRet20(sql, MARKET_BENCHMARK, sc.asOf) };
    if (benchmark.ret20 === null) {
      return { ...base, benchmark, unavailable: `Relative strength needs ${q.filters.index ? `${q.filters.index} or ` : ""}${MARKET_BENCHMARK} closes for the 20 sessions ending ${sc.asOf}; the index series does not reach that session.` };
    }
  }
  const sectorCond = q.sector ? sql`AND sector = ${q.sector}` : sql``;
  // Relative strength: each stock's return over the same sessions as the benchmark (close on the session against
  // its close as of the window start, i.e. its last traded close on or before it), not over its own last 20 bars,
  // which for an illiquid stock reach further back.
  const start = colour.id === "rel_strength" ? await rsWindowStart(sql, sc.asOf) : null;
  const ret = start
    ? sql`(SELECT CASE WHEN b.d = ${sc.asOf} AND o.c > 0 THEN (b.close / o.c - 1) * 100 END FROM candles o
            WHERE o.series = 'NSE:' || b.symbol AND o.d <= ${start} ORDER BY o.d DESC LIMIT 1)`
    : sql`NULL::float8`;
  const rows = await sql<HeatRow[]>`${sc.cte}
    SELECT symbol, name, sector, change_pct, vol_chg_pct, rel_vol, turnover, ${ret} AS ret20, recent_ca, fut_oi_chg_pct, mcap, has_derivatives
      FROM b WHERE ${sc.where} ${sectorCond}`;
  const stocks: HeatStock[] = rows.map((r) => ({
    symbol: r.symbol, name: r.name, sector: r.sector, value: colourValue(r, colour.id, benchmark?.ret20 ?? null), size: sizeValue(r, size.id),
    changePct: r.change_pct, fno: r.has_derivatives,
  }));
  const coverage = {
    members: stocks.length, sized: stocks.filter((s) => s.size !== null).length, valued: stocks.filter((s) => s.value !== null).length,
    unclassified: stocks.filter((s) => !s.sector).length, shown: 0,
  };
  if (group === "sector") {
    const sectors = aggregateSectors(stocks, colour);
    return { ...base, benchmark, sectors, coverage: { ...coverage, shown: sectors.length } };
  }
  // Equal weight keeps the most valuable stocks when the list has to be cut: rank by market cap, then turnover.
  const rank = (s: HeatStock, r: HeatRow) => (size.id === "equal" ? (r.mcap ?? r.turnover ?? 0) : (s.size ?? 0));
  const ranked = stocks.map((s, i) => ({ s, k: rank(s, rows[i]) })).filter((x) => x.s.size !== null)
    .sort((a, b) => b.k - a.k || a.s.symbol.localeCompare(b.s.symbol)).slice(0, MAX_STOCK_TILES).map((x) => x.s);
  return { ...base, benchmark, stocks: ranked, coverage: { ...coverage, shown: ranked.length } };
}
