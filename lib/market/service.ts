import "server-only";
import { db } from "../db";
import { CONSTITUENT_FILES, getConstituents } from "../constituents";
import {
  MARKET_UNIVERSE, adLine, benchmarkCloses, breadthDivergence, breadthSnapshot, loadBreadthHistory, mcclellan,
  DIVERGENCE_LOOKBACK, MCCLELLAN_MIN_SESSIONS,
} from "./breadth.ts";
import { COLOUR_METRICS, GROUPS, SIZE_METRICS, groupUnavailable, metricUnavailable, runHeatmapQuery, type ColourMetric, type HeatGroup, type SizeMetric } from "./heatmap.ts";
import {
  MAX_PAGE, MOVER_CATEGORIES, SECTOR_LISTS, WATCH_SORTS, availability, categoryUnavailable, listSectors, queryEquities, sanitizeEquityFilters,
  type MoverCategoryId, type WatchSort,
} from "./equities.ts";

/** Indices whose NSE constituent list we can load (the index filter). */
export const FILTER_INDICES = Object.keys(CONSTITUENT_FILES);

/** Loads the NSE lists the query joins (the sector lists, plus the requested index); each refreshes every 3 days. */
async function ensureLists(index?: string) {
  for (const k of new Set<string>([...SECTOR_LISTS, ...(index ? [index] : [])])) await getConstituents(k).catch(() => []);
}

type Body = { filters?: unknown; category?: unknown; sort?: unknown; dir?: unknown; limit?: unknown; offset?: unknown };

const limitOf = (v: unknown, fallback: number) => {
  if (v === "all") return MAX_PAGE;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_PAGE, Math.floor(n)) : fallback;
};

export async function runMovers(userId: number, b: Body) {
  const sql = await db();
  const filters = sanitizeEquityFilters(b.filters);
  if (filters.index && !Object.hasOwn(CONSTITUENT_FILES, filters.index)) filters.index = undefined;
  await ensureLists(filters.index);
  const a = await availability(sql);
  const id = MOVER_CATEGORIES.some((c) => c.id === b.category) ? (b.category as MoverCategoryId) : "gainers";
  const cat = MOVER_CATEGORIES.find((c) => c.id === id)!;
  const result = await queryEquities(sql, { filters, userId, category: id, limit: limitOf(b.limit, 10), offset: Number(b.offset) || 0 }, a);
  return {
    category: id,
    unavailable: categoryUnavailable(cat, a),
    categories: MOVER_CATEGORIES.map((c) => ({ ...c, unavailable: categoryUnavailable(c, a) })),
    sectors: await listSectors(sql),
    indices: FILTER_INDICES,
    ...result,
  };
}

export async function runWatch(userId: number, b: Body) {
  const sql = await db();
  const filters = sanitizeEquityFilters(b.filters);
  if (filters.index && !Object.hasOwn(CONSTITUENT_FILES, filters.index)) filters.index = undefined;
  await ensureLists(filters.index);
  const sort = WATCH_SORTS.includes(b.sort as WatchSort) ? (b.sort as WatchSort) : "symbol";
  const result = await queryEquities(sql, { filters, userId, sort, dir: b.dir === "desc" ? "desc" : "asc", limit: limitOf(b.limit, 100), offset: Number(b.offset) || 0 });
  return { sort, sectors: await listSectors(sql), indices: FILTER_INDICES, ...result };
}

/** Index key from a request, or undefined for the whole market. Only indices with a loadable NSE list. */
function universeOf(v: unknown): string | undefined {
  const k = typeof v === "string" ? v.trim().toUpperCase() : "";
  return k && Object.hasOwn(CONSTITUENT_FILES, k) ? k : undefined;
}

export async function runBreadth(_userId: number, b: { index?: unknown }) {
  const sql = await db();
  const index = universeOf(b.index);
  await ensureLists(index);
  const universe = index ?? MARKET_UNIVERSE;
  const snap = await breadthSnapshot(sql, index ? { index } : {});
  const hist = await loadBreadthHistory(sql, universe);
  const ad = adLine(hist.days);
  const mc = mcclellan(hist.days);
  const bench = hist.days.length ? await benchmarkCloses(sql, universe, hist.days[0].d) : null;
  const divergence = bench ? breadthDivergence(hist.days.map((x) => x.d), ad, bench.closes, bench.name) : null;
  return {
    universe, indices: FILTER_INDICES, ...snap,
    history: {
      source: hist.source,
      days: hist.days.map((x, i) => ({ ...x, ad: ad[i], mcclellan: mc && Number.isFinite(mc.values[i]) ? Math.round(mc.values[i] * 100) / 100 : null })),
      mcclellanUnavailable: mc ? null : `Needs at least ${MCCLELLAN_MIN_SESSIONS} sessions of breadth history; ${hist.days.length} available.`,
    },
    divergence: divergence
      ? { ...divergence, benchmark: bench!.name }
      : { kind: null, benchmark: bench?.name ?? null, lookback: DIVERGENCE_LOOKBACK, detail: `Needs ${DIVERGENCE_LOOKBACK + 1} sessions of breadth history ending on the latest session, with a benchmark close on each of them.` },
  };
}

type HeatBody = { filters?: unknown; colour?: unknown; size?: unknown; group?: unknown; sector?: unknown };

export async function runHeatmap(userId: number, b: HeatBody) {
  const sql = await db();
  const raw = sanitizeEquityFilters(b.filters);
  // The heatmap's own scope: universe, F&O and ETF choice. Drill-down uses `sector`.
  const filters = { index: universeOf(raw.index), fno: raw.fno, etf: raw.etf };
  await ensureLists(filters.index);
  const a = await availability(sql);
  const colour = COLOUR_METRICS.some((m) => m.id === b.colour) ? (b.colour as ColourMetric) : "change_pct";
  const size = SIZE_METRICS.some((m) => m.id === b.size) ? (b.size as SizeMetric) : a.stats ? "mcap" : "equal";
  const group = GROUPS.some((g) => g.id === b.group) ? (b.group as HeatGroup) : "sector";
  const sector = typeof b.sector === "string" && b.sector.trim() ? b.sector.trim().slice(0, 80) : undefined;
  const result = await runHeatmapQuery(sql, { filters, colour, size, group, sector }, { userId }, a);
  return {
    indices: FILTER_INDICES,
    colours: COLOUR_METRICS.map((m) => ({ ...m, unavailable: metricUnavailable(m, a) })),
    sizes: SIZE_METRICS.map((m) => ({ ...m, unavailable: metricUnavailable(m, a) })),
    groups: GROUPS.map((g) => ({ ...g, unavailable: groupUnavailable(g.id) })),
    ...result,
  };
}
