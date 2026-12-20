import "server-only";
import { db } from "../db";
import { CONSTITUENT_FILES, getConstituents } from "../constituents";
import {
  MARKET_UNIVERSE, adLine, benchmarkCloses, breadthDivergence, breadthSnapshot, loadBreadthHistory, mcclellan,
  DIVERGENCE_LOOKBACK, MCCLELLAN_MIN_SESSIONS,
} from "./breadth.ts";
import { getDashboardKeys, buildTiles } from "../overview";
import {
  PERF_PERIODS, RS_BENCHMARK, hasConstituentList, indexHistory, indexPerformance, indexTechnicals, indexUniverse, indexUnderlying,
  relativePerf, relativeStrengthLine, perfAnchors, type Perf,
} from "./indices.ts";
import { indexCategory } from "../index-catalog.ts";
import { COLOUR_METRICS, GROUPS, SIZE_METRICS, groupUnavailable, metricUnavailable, runHeatmapQuery, type ColourMetric, type HeatGroup, type SizeMetric } from "./heatmap.ts";
import {
  MAX_PAGE, MOVER_CATEGORIES, SECTOR_LISTS, WATCH_SORTS, availability, categoryUnavailable, listSectors, queryEquities, sanitizeEquityFilters,
  type EquityRow, type MoverCategoryId, type WatchSort,
} from "./equities.ts";
import { OVERVIEW_WIDGETS, sessionStatus } from "./overview.ts";
import { foTotals, type FoActivityRow } from "./fo-activity.ts";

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

// ---------------------------------------------------------------- MKT-02 / MKT-03: indices, sectors, tickers

/** Why index contribution analysis is not offered: NSE's constituent files carry no index weights. */
export const CONTRIBUTION_UNAVAILABLE =
  "Contribution analysis needs each constituent's index weight (free-float market capitalisation). NSE's constituent files carry no weights, and estimating them from full market capitalisation would misstate contributions, so it is not shown.";

/** Why no news is shown for a sector or index. */
export const NEWS_UNAVAILABLE = "No licensed news source is configured, so no sector news is shown.";

/** Global indices, commodities and currencies: no licensed source is configured. */
export const GLOBAL_STRIP_UNAVAILABLE =
  "Global indices, commodities and currencies need a licensed market-data source with redistribution rights. None is configured, so this strip is not shown.";

export async function runIndices() {
  const sql = await db();
  const u = await indexUniverse(sql);
  return { ...u, periods: PERF_PERIODS, benchmark: RS_BENCHMARK, contributionUnavailable: CONTRIBUTION_UNAVAILABLE };
}

/** Key of an NSE index present in the daily index file, or null. */
async function indexKeyOf(sql: Awaited<ReturnType<typeof db>>, v: unknown): Promise<string | null> {
  const k = typeof v === "string" ? v.trim().toUpperCase().slice(0, 120) : "";
  if (!k) return null;
  const [r] = await sql<{ key: string }[]>`SELECT key FROM market_indices WHERE key = ${k} AND exchange = 'NSE'`;
  return r?.key ?? null;
}

const TOP = 5;

/** Sector / index detail (MKT-03): price, performance, relative strength, technicals, valuation, members, breadth, F&O. */
export async function runIndexDetail(userId: number, b: { key?: unknown }) {
  const sql = await db();
  const key = await indexKeyOf(sql, b.key);
  if (!key) return null;
  const [meta] = await sql<{ name: string; last_d: Date | null; close: number | null; change_pct: number | null; pe: number | null; pb: number | null; div_yield: number | null }[]>`
    SELECT name, last_d, close, change_pct, pe, pb, div_yield FROM market_indices WHERE key = ${key}`;
  const anchors = await perfAnchors(sql);
  const benchmark = key === RS_BENCHMARK ? "NIFTY TOTAL MARKET" : RS_BENCHMARK;
  const perfs = anchors ? await indexPerformance(sql, [key, benchmark], anchors) : new Map<string, Perf>();
  const empty = Object.fromEntries(PERF_PERIODS.map((p) => [p.id, null])) as Perf;
  const perf = perfs.get(key) ?? empty, benchPerf = perfs.get(benchmark) ?? empty;
  const hist = await indexHistory(sql, key, 400, anchors?.asOf), benchHist = await indexHistory(sql, benchmark, 400, anchors?.asOf);
  const rs = relativeStrengthLine({ dates: hist.dates.slice(-252), closes: hist.closes.slice(-252) }, benchHist);
  const lastDate = meta.last_d ? meta.last_d.toISOString().slice(0, 10) : null;

  // Members: only for indices whose NSE list can be loaded; every member figure comes from the shared equity scope.
  let members = null;
  if (hasConstituentList(key)) {
    await ensureLists(key);
    const a = await availability(sql);
    const q = (category?: MoverCategoryId, offset = 0) =>
      queryEquities(sql, category ? { filters: { index: key }, userId, category, limit: TOP } : { filters: { index: key }, userId, sort: a.stats ? "mcap" : "symbol", dir: a.stats ? "desc" : "asc", limit: MAX_PAGE, offset }, a);
    // Every member, page by page (NIFTY TOTAL MARKET has 750): the detail shows the whole list, never a first page.
    const all = await q();
    while (all.rows.length < all.total) {
      const next = await q(undefined, all.rows.length);
      if (!next.rows.length) break;
      all.rows.push(...next.rows);
    }
    if (all.total > 0) {
      const [gainers, losers] = await Promise.all([q("gainers"), q("losers")]);
      const fo = a.futures
        ? await Promise.all((["long_buildup", "short_buildup", "short_covering", "long_unwinding"] as const).map(async (c) => {
            const r = await q(c);
            return { id: c, label: MOVER_CATEGORIES.find((m) => m.id === c)!.label, total: r.total, rows: r.rows };
          }))
        : null;
      const snap = await breadthSnapshot(sql, { index: key });
      members = {
        asOf: all.asOf, previousSession: all.previousSession, availability: all.availability, sectorCoverage: all.sectorCoverage,
        total: all.total, rows: all.rows, gainers: gainers.rows, losers: losers.rows,
        breadth: { counts: snap.counts, sectors: snap.sectors },
        fo, foUnavailable: a.futures ? null : "Futures build-up needs NSE's F&O bhavcopy futures table (migration 004).",
        withFutures: all.rows.filter((r) => r.fno).length,
      };
    }
  }

  return {
    key, name: meta.name, category: indexCategory(key), lastDate, stale: !anchors || lastDate !== anchors.asOf, asOf: anchors?.asOf ?? null,
    close: meta.close, changePct: meta.change_pct,
    valuation: { pe: meta.pe, pb: meta.pb, divYield: meta.div_yield, asOf: lastDate },
    periods: PERF_PERIODS, perf, benchmark: { key: benchmark, perf: benchPerf }, relative: relativePerf(perf, benchPerf),
    rsLine: rs, history: { dates: hist.dates.slice(-252), closes: hist.closes.slice(-252) },
    technicals: indexTechnicals(hist.closes, hist.highs, hist.lows),
    underlying: indexUnderlying(key), chartSymbol: `NSEIDX:${key}`,
    members, membersUnavailable: members ? null : hasConstituentList(key)
      ? "NSE's constituent list for this index could not be loaded."
      : "NSE does not publish a downloadable constituent list for this index in the set the terminal loads.",
    contributionUnavailable: CONTRIBUTION_UNAVAILABLE, newsUnavailable: NEWS_UNAVAILABLE,
  };
}

export type TickerStrip = "primary" | "sectoral" | "global";

/** Ticker strips (MKT-02): the user's dashboard indices, every NSE sectoral index, and the global strip (unavailable). */
export async function runTickers(userId: number, b: { strip?: unknown }) {
  const strip: TickerStrip = b.strip === "sectoral" || b.strip === "global" ? b.strip : "primary";
  if (strip === "global") return { strip, items: [], broker: null, unavailable: GLOBAL_STRIP_UNAVAILABLE };
  const sql = await db();
  let keys: string[];
  if (strip === "primary") keys = (await getDashboardKeys(userId)).keys;
  else {
    const rows = await sql<{ key: string }[]>`SELECT key FROM market_indices WHERE exchange = 'NSE' ORDER BY key`;
    keys = rows.map((r) => r.key).filter((k) => indexCategory(k) === "Sectoral");
  }
  const r = await buildTiles(userId, keys);
  return {
    strip, broker: r.broker, brokerError: r.error ?? null, unavailable: null,
    items: r.tiles.map((t) => ({ key: t.key, name: t.name, chartSymbol: t.chartSymbol, live: t.live, eod: t.eod })),
  };
}

// ---------------------------------------------------------------- MKT-01: market overview

const OVERVIEW_TOP = 10;
const BUILDUPS = ["long_buildup", "short_buildup", "short_covering", "long_unwinding"] as const;

/**
 * Market overview (MKT-01): one call fills every widget from the same sources as the dedicated pages (tickers,
 * breadth, movers, sectors, F&O). Widgets with no configured source come back with their reason only.
 */
export async function runOverview(userId: number, now = new Date()) {
  const sql = await db();
  await ensureLists();
  const a = await availability(sql);
  const pick = (r: EquityRow) => ({ symbol: r.symbol, name: r.name, sector: r.sector, close: r.close, changePct: r.changePct, volume: r.volume, turnover: r.turnover, fno: r.fno });
  const top = (category: MoverCategoryId) => queryEquities(sql, { filters: {}, userId, category, limit: OVERVIEW_TOP }, a);

  const [tickers, snap, gainers, losers, turnoverTop, sectorRows, foDay] = await Promise.all([
    runTickers(userId, { strip: "primary" }),
    breadthSnapshot(sql, {}, {}, a),
    top("gainers"), top("losers"), a.stats ? top("turnover") : Promise.resolve(null),
    sql<{ key: string; name: string; close: number | null; change_pct: number | null; last_d: Date | null }[]>`
      SELECT key, name, close, change_pct, last_d FROM market_indices WHERE exchange = 'NSE' ORDER BY key`,
    sql<{ d: Date | null }[]>`SELECT max(d) AS d FROM fo_activity`,
  ]);

  // Turnover comes from the PR bundle; a session loaded without it has no turnover even when the table exists,
  // so the list falls back to volume whenever the turnover list is empty.
  const activeBy: MoverCategoryId = turnoverTop && turnoverTop.total > 0 ? "turnover" : "volume";
  const active = activeBy === "turnover" ? turnoverTop! : await top("volume");

  const sectors = sectorRows
    .filter((r) => indexCategory(r.key) === "Sectoral")
    .map((r) => ({ key: r.key, name: r.name, close: r.close, changePct: r.change_pct, lastDate: r.last_d ? r.last_d.toISOString().slice(0, 10) : null }))
    .sort((x, y) => (y.changePct ?? -Infinity) - (x.changePct ?? -Infinity));

  const d = foDay[0]?.d ?? null;
  const foRows = d
    ? await sql<FoActivityRow[]>`SELECT underlying, inst, contracts, ce_contracts, pe_contracts, ce_oi_qty, pe_oi_qty, premium_turnover FROM fo_activity WHERE d = ${d}`
    : [];
  // Build-up comes from the equity scope, which joins futures on the equity session date. It is shown only when the
  // futures table, the F&O activity shown above it and the equity session are the same session; otherwise the
  // counts would describe a different day, or read as zero for want of rows.
  const iso = (x: Date | null | undefined) => (x ? x.toISOString().slice(0, 10) : null);
  const foDate = iso(d);
  const futDate = a.futures ? iso((await sql<{ d: Date | null }[]>`SELECT max(d) AS d FROM fo_futures`)[0]?.d) : null;
  const aligned = a.futures && futDate !== null && futDate === snap.asOf && foDate === snap.asOf;
  const buildup = aligned
    ? await Promise.all(BUILDUPS.map(async (c) => ({ id: c, label: MOVER_CATEGORIES.find((m) => m.id === c)!.label, total: (await top(c)).total })))
    : null;
  const buildupUnavailable = buildup ? null
    : !a.futures ? "Futures build-up needs NSE's F&O bhavcopy futures table (migration 004)."
    : `Futures build-up is not shown: the futures data (${futDate ?? "none loaded"}), the F&O activity (${foDate ?? "none loaded"}) and the equity session (${snap.asOf ?? "none loaded"}) are not the same session yet.`;

  return {
    asOf: snap.asOf, previousSession: snap.previousSession, availability: snap.availability,
    sectorCoverage: { classified: snap.sectorCoverage.classified, universe: snap.sectorCoverage.members },
    session: sessionStatus(now),
    widgets: OVERVIEW_WIDGETS,
    indices: { broker: tickers.broker, brokerError: tickers.brokerError, items: tickers.items },
    breadth: snap.counts,
    sectors,
    movers: {
      gainers: gainers.rows.map(pick), losers: losers.rows.map(pick),
      active: { by: activeBy, label: MOVER_CATEGORIES.find((m) => m.id === activeBy)!.label, rows: active.rows.map(pick) },
    },
    fno: d
      ? { date: foDate, totals: foTotals(foRows), buildup, buildupUnavailable }
      : { date: null, totals: null, buildup, buildupUnavailable, unavailable: "No F&O bhavcopy has been loaded yet." },
    heat: snap.sectors.map((s) => ({ sector: s.sector, members: s.members, avgChangePct: s.avgChangePct, advancePct: s.advancePct })),
  };
}
