// One query over the NSE equity universe for the Market Intelligence terminal: MKT-05 Market Movers and MKT-09
// Equity Market Watch both read it, so there is one set of definitions for change, gap, 52-week range, build-up etc.
//
// Sources (all end of day, nothing estimated):
//   screener_snapshot  close, volume, relative volume, EMAs, RSI, MACD (built from our NSE daily candles);
//   candles            today's open/high/low and the previous session's high/low (gaps);
//   equity_day_stats   NSE PR bundle: previous close and 52-week range as NSE reports them (corporate-action
//                      adjusted), turnover, trades, market cap, price-band hits, ATR ratio (migration 015);
//   fo_futures         near-month stock futures price and OI change (migration 004);
//   index_constituents NSE's index lists; their "Industry" field is the only sector classification we hold. Sectors
//                      come from NIFTY TOTAL MARKET (750 stocks), falling back to NIFTY 500 while it is loading.
// When a source is missing the dependent fields are null and the dependent categories report "unavailable".
import type postgres from "postgres";
import { PRESETS, trendLabel } from "../screener.ts";
import { DAY_STATS_KEEP_DAYS } from "./day-stats.ts";
import { PRICE_NEUTRAL_CORP_IND } from "./nse-pr.ts";

type Sql = postgres.Sql;

export type MoverCategoryId =
  | "gainers" | "losers" | "volume" | "turnover" | "unusual_volume" | "relative_volume" | "high52" | "low52" | "ath" | "atl"
  | "gap_up" | "gap_down" | "intraday_breakout" | "intraday_breakdown" | "upper_circuit" | "lower_circuit"
  | "bullish_signals" | "bearish_signals" | "long_buildup" | "short_buildup" | "short_covering" | "long_unwinding"
  | "vol_expansion" | "vol_contraction";

type Need = "stats" | "futures" | "intraday" | "full_history";
export type MoverCategory = { id: MoverCategoryId; label: string; rule: string; needs: Need[] };

const UNUSUAL = PRESETS.find((p) => p.id === "volume")!.filters; // same thresholds as the stock screener preset
export const UNUSUAL_REL_VOL = UNUSUAL.relVolMin ?? 2.5;
export const UNUSUAL_MIN_VOLUME = UNUSUAL.volumeMin ?? 100_000;
export const VOL_EXPANSION = 1.3;
export const VOL_CONTRACTION = 0.7;
/** Sessions of candles needed before our own 52-week range is used (only when NSE's figure is unavailable). */
export const MIN_BARS_52W = 245;

export const MOVER_CATEGORIES: MoverCategory[] = [
  { id: "gainers", label: "Top gainers", rule: "Change % above zero, largest first. Change is against NSE's previous close.", needs: [] },
  { id: "losers", label: "Top losers", rule: "Change % below zero, largest fall first.", needs: [] },
  { id: "volume", label: "Most traded by volume", rule: "Shares traded in the session, largest first.", needs: [] },
  { id: "turnover", label: "Most traded by turnover", rule: "Traded value in rupees (NSE PR bundle), largest first.", needs: ["stats"] },
  { id: "unusual_volume", label: "Unusual volume", rule: `Volume at least ${UNUSUAL_REL_VOL}× its 20-session average and at least ${UNUSUAL_MIN_VOLUME.toLocaleString("en-IN")} shares.`, needs: [] },
  { id: "relative_volume", label: "Relative volume", rule: "Volume ÷ 20-session average volume, highest first.", needs: [] },
  { id: "high52", label: "52-week high", rule: "Session high at or above the 52-week high; stocks with a split, bonus or rights in the last year are left out.", needs: [] },
  { id: "low52", label: "52-week low", rule: "Session low at or below the 52-week low; stocks with a split, bonus or rights in the last year are left out.", needs: [] },
  { id: "ath", label: "All-time high", rule: "Needs adjusted price history from listing; we hold about 18 months of unadjusted candles.", needs: ["full_history"] },
  { id: "atl", label: "All-time low", rule: "Needs adjusted price history from listing; we hold about 18 months of unadjusted candles.", needs: ["full_history"] },
  { id: "gap_up", label: "Gap-up", rule: "Opened above the previous session's high. Gap % = open ÷ previous close − 1.", needs: [] },
  { id: "gap_down", label: "Gap-down", rule: "Opened below the previous session's low.", needs: [] },
  { id: "intraday_breakout", label: "Intraday breakout", rule: "Needs intraday bars (a connected broker feed); end-of-day data cannot show an intraday break.", needs: ["intraday"] },
  { id: "intraday_breakdown", label: "Intraday breakdown", rule: "Needs intraday bars (a connected broker feed).", needs: ["intraday"] },
  { id: "upper_circuit", label: "Upper circuit", rule: "Hit its upper price band during the session (NSE band-hit list).", needs: ["stats"] },
  { id: "lower_circuit", label: "Lower circuit", rule: "Hit its lower price band during the session (NSE band-hit list).", needs: ["stats"] },
  { id: "bullish_signals", label: "Bullish technical signals", rule: "MACD(12,26,9) histogram turned positive this session.", needs: [] },
  { id: "bearish_signals", label: "Bearish technical signals", rule: "MACD(12,26,9) histogram turned negative this session.", needs: [] },
  { id: "long_buildup", label: "Long build-up", rule: "Near-month stock future: price up, open interest up.", needs: ["futures"] },
  { id: "short_buildup", label: "Short build-up", rule: "Near-month stock future: price down, open interest up.", needs: ["futures"] },
  { id: "short_covering", label: "Short covering", rule: "Near-month stock future: price up, open interest down.", needs: ["futures"] },
  { id: "long_unwinding", label: "Long unwinding", rule: "Near-month stock future: price down, open interest down.", needs: ["futures"] },
  { id: "vol_expansion", label: "Volatility expansion", rule: `ATR(14) at least ${VOL_EXPANSION}× its average of the previous 50 sessions.`, needs: ["stats"] },
  { id: "vol_contraction", label: "Volatility contraction", rule: `ATR(14) at most ${VOL_CONTRACTION}× its average of the previous 50 sessions.`, needs: ["stats"] },
];

export type Availability = { stats: boolean; futures: boolean };

/**
 * Lists whose "Industry" field gives a stock's sector, in order of preference. NSE uses one industry classification
 * across its index lists, so a stock in neither list takes the industry from any other loaded list.
 */
export const SECTOR_LISTS = ["NIFTY TOTAL MARKET", "NIFTY 500"] as const;

/**
 * NSE's ETF list as last loaded from a PR bundle (rows with a series), on or before `asOf` when given. ATR-only rows
 * the snapshot build writes for a session without a PR bundle carry no ETF flag and are skipped, so a missing
 * bundle keeps the previous list instead of emptying it. Requires migration 015.
 */
export function latestEtfSymbols(sql: Sql, asOf?: string | null) {
  const bound = asOf ? sql`AND d <= ${asOf}` : sql``;
  return sql`SELECT symbol FROM equity_day_stats WHERE is_etf
               AND d = (SELECT max(d) FROM equity_day_stats WHERE series IS NOT NULL ${bound})`;
}

/** One row per classified symbol: (symbol, industry), preferring SECTOR_LISTS in order. */
export function sectorSource(sql: Sql) {
  return sql`SELECT DISTINCT ON (symbol) symbol, industry FROM index_constituents WHERE industry IS NOT NULL
              ORDER BY symbol, index_key = ${SECTOR_LISTS[0]} DESC, index_key = ${SECTOR_LISTS[1]} DESC, index_key`;
}

/** Why a category cannot run with the sources present, or null when it can. */
export function categoryUnavailable(c: MoverCategory, a: Availability): string | null {
  if (c.needs.includes("intraday")) return "Not available: needs intraday bars from a connected broker feed; the market terminal runs on end-of-day data.";
  if (c.needs.includes("full_history")) return "Not available: needs corporate-action-adjusted history since listing; we hold about 18 months of unadjusted daily candles.";
  if (c.needs.includes("stats") && !a.stats) return "Not available yet: needs the NSE PR bundle table (migration 015, awaiting owner approval).";
  if (c.needs.includes("futures") && !a.futures) return "Not available yet: needs the futures table (migration 004, awaiting owner approval).";
  return null;
}

export const LIMITS = [10, 20, 50] as const;
export const MAX_PAGE = 500;

export type WatchSort =
  | "symbol" | "name" | "sector" | "close" | "change" | "change_pct" | "open" | "high" | "low" | "prev_close" | "volume"
  | "turnover" | "rel_vol" | "mcap" | "high52" | "low52" | "rsi14" | "gap_pct" | "oi_chg_pct" | "atr_ratio";
export const WATCH_SORTS: readonly WatchSort[] = [
  "symbol", "name", "sector", "close", "change", "change_pct", "open", "high", "low", "prev_close", "volume",
  "turnover", "rel_vol", "mcap", "high52", "low52", "rsi14", "gap_pct", "oi_chg_pct", "atr_ratio",
];

export type EquityFilters = {
  q?: string;
  index?: string;
  sector?: string;
  fno?: "fno" | "non_fno";
  priceMin?: number;
  priceMax?: number;
  mcapMinCr?: number;
  mcapMaxCr?: number;
  volumeMin?: number;
  turnoverMinCr?: number;
  watchlistId?: number;
  /** ETFs are excluded unless asked for (needs migration 015 to tell them apart). */
  etf?: "include" | "only";
};

const CR = 1e7;
const n = (v: unknown, lo: number, hi: number) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const x = Number(v);
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : undefined;
};
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

export function sanitizeEquityFilters(input: unknown): EquityFilters {
  const b = (input ?? {}) as Record<string, unknown>;
  const f: EquityFilters = {};
  const q = text(b.q, 40);
  if (q) f.q = q;
  const index = text(b.index, 80);
  if (index) f.index = index.toUpperCase();
  const sector = text(b.sector, 80);
  if (sector) f.sector = sector;
  if (b.fno === "fno" || b.fno === "non_fno") f.fno = b.fno;
  if (b.etf === "include" || b.etf === "only") f.etf = b.etf;
  const nums: [keyof EquityFilters, number, number][] = [
    ["priceMin", 0, 1e7], ["priceMax", 0, 1e7], ["mcapMinCr", 0, 1e8], ["mcapMaxCr", 0, 1e8], ["volumeMin", 0, 1e12], ["turnoverMinCr", 0, 1e6],
  ];
  for (const [k, lo, hi] of nums) {
    const v = n(b[k], lo, hi);
    if (v !== undefined) (f as Record<string, number>)[k] = v;
  }
  const w = n(b.watchlistId, 1, Number.MAX_SAFE_INTEGER);
  if (w !== undefined && Number.isInteger(w)) f.watchlistId = w;
  return f;
}

export type EquityRow = {
  symbol: string; name: string; sector: string | null; instrumentId: number | null;
  close: number; change: number | null; changePct: number | null; open: number | null; high: number | null; low: number | null;
  prevClose: number | null; prevCloseSource: "nse" | "candles" | null;
  volume: number; turnover: number | null; trades: number | null; relVol: number | null; mcap: number | null;
  high52: number | null; low52: number | null; rangeSource: "nse" | "candles" | null;
  gapPct: number | null; bandHit: "U" | "L" | null; atrRatio: number | null; rsi: number | null;
  trend: "up" | "down" | "mixed" | null; macdHist: number | null; fno: boolean; etf: boolean;
  /** NSE's corporate-action indicator for the session (XB ex-bonus, XR ex-rights, XD ex-dividend, ...). On a
   * price-changing action (anything but XD/XI) change, gap and the 52-week comparison are null: NSE's previous close
   * and our candles are not adjusted, so the move would be an artefact of the action. */
  corporateAction: string | null;
  futures: { expiry: string; changePct: number | null; oiChangePct: number | null; buildup: string | null } | null;
};

export type EquityResult = {
  asOf: string | null; previousSession: string | null; total: number; offset: number; limit: number;
  rows: EquityRow[]; availability: Availability; sectorCoverage: { classified: number; universe: number };
};

export async function availability(sql: Sql): Promise<Availability> {
  const [r] = await sql<{ s: string | null; f: string | null }[]>`
    SELECT to_regclass('public.equity_day_stats')::text AS s, to_regclass('public.fo_futures')::text AS f`;
  return { stats: Boolean(r.s), futures: Boolean(r.f) };
}

/** Build-up label for a price and OI change; same rule as the Futures AI `priceOiPattern` (OI unchanged → none). */
export const BUILDUP_SQL = (chg: string, oi: string) => `CASE WHEN ${chg} IS NULL OR ${oi} IS NULL OR ${oi} = 0 THEN NULL
  WHEN ${chg} > 0 THEN CASE WHEN ${oi} > 0 THEN 'Long build-up' ELSE 'Short covering' END
  ELSE CASE WHEN ${oi} > 0 THEN 'Short build-up' ELSE 'Long unwinding' END END`;

const SORT_SQL: Record<WatchSort, string> = {
  symbol: "symbol", name: "name", sector: "sector", close: "close", change: "change", change_pct: "change_pct", open: "open", high: "high",
  low: "low", prev_close: "prev_close", volume: "volume", turnover: "turnover", rel_vol: "rel_vol", mcap: "mcap", high52: "high52",
  low52: "low52", rsi14: "rsi14", gap_pct: "gap_pct", oi_chg_pct: "fut_oi_chg_pct", atr_ratio: "atr_ratio",
};

const CATEGORY: Record<Exclude<MoverCategoryId, "ath" | "atl" | "intraday_breakout" | "intraday_breakdown">, { where: string; order: string }> = {
  gainers: { where: "change_pct > 0", order: "change_pct DESC" },
  losers: { where: "change_pct < 0", order: "change_pct ASC" },
  volume: { where: "volume > 0", order: "volume DESC" },
  turnover: { where: "turnover > 0", order: "turnover DESC" },
  unusual_volume: { where: `rel_vol >= ${UNUSUAL_REL_VOL} AND volume >= ${UNUSUAL_MIN_VOLUME}`, order: "rel_vol DESC" },
  relative_volume: { where: "rel_vol IS NOT NULL", order: "rel_vol DESC" },
  high52: { where: "NOT ca_52w AND high IS NOT NULL AND high52 IS NOT NULL AND high >= high52", order: "change_pct DESC" },
  low52: { where: "NOT ca_52w AND low IS NOT NULL AND low52 IS NOT NULL AND low <= low52", order: "change_pct ASC" },
  gap_up: { where: "comparable AND open > prev_high", order: "gap_pct DESC" },
  gap_down: { where: "comparable AND open < prev_low", order: "gap_pct ASC" },
  upper_circuit: { where: "band_hit = 'U'", order: "change_pct DESC" },
  lower_circuit: { where: "band_hit = 'L'", order: "change_pct ASC" },
  bullish_signals: { where: "NOT recent_ca AND macd_hist > 0 AND macd_hist_prev <= 0", order: "change_pct DESC" },
  bearish_signals: { where: "NOT recent_ca AND macd_hist < 0 AND macd_hist_prev >= 0", order: "change_pct ASC" },
  long_buildup: { where: "buildup = 'Long build-up'", order: "abs(fut_oi_chg_pct) DESC" },
  short_buildup: { where: "buildup = 'Short build-up'", order: "abs(fut_oi_chg_pct) DESC" },
  short_covering: { where: "buildup = 'Short covering'", order: "abs(fut_oi_chg_pct) DESC" },
  long_unwinding: { where: "buildup = 'Long unwinding'", order: "abs(fut_oi_chg_pct) DESC" },
  vol_expansion: { where: `NOT recent_ca AND atr_ratio >= ${VOL_EXPANSION}`, order: "atr_ratio DESC" },
  vol_contraction: { where: `NOT recent_ca AND atr_ratio <= ${VOL_CONTRACTION}`, order: "atr_ratio ASC" },
};

/** Session-high / session-low rules for new 52-week highs and lows, shared by the movers and the breadth engine. */
export const NEW_HIGH_WHERE = CATEGORY.high52.where;
export const NEW_LOW_WHERE = CATEGORY.low52.where;

export type EquityQuery = {
  filters: EquityFilters;
  userId?: number;
  category?: MoverCategoryId;
  sort?: WatchSort;
  dir?: "asc" | "desc";
  limit?: number;
  offset?: number;
};

const day = (d: Date | string | null) => (d === null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

export type ScopeOptions = {
  userId?: number;
  /** Restricts the scope to these symbols (server-side callers only, e.g. SENSEX members; never from user input). */
  symbols?: string[];
};

export type EquityScope = {
  asOf: string | null; previousSession: string | null; availability: Availability;
  sectorCoverage: { classified: number; universe: number };
  /** `WITH base AS (...), b AS (...)`: one row per snapshot symbol with every derived field. */
  cte: postgres.PendingQuery<postgres.Row[]>;
  /** The filters as a condition on `b`. */
  where: postgres.PendingQuery<postgres.Row[]>;
};

/**
 * The shared equity scope behind the market watch, movers, breadth and heatmap: the latest snapshot joined to the
 * session's and previous session's candles, sector, NSE PR fields and near-month future, with the corporate-action
 * guards applied once. Every market page aggregates over this, so a change or flag is derived in one place.
 */
export async function equityScope(sql: Sql, f: EquityFilters, opts: ScopeOptions = {}, avail?: Availability): Promise<EquityScope> {
  const a = avail ?? (await availability(sql));
  const [{ asof, prev }] = await sql<{ asof: Date | null; prev: Date | null }[]>`
    SELECT (SELECT max(d) FROM screener_snapshot) AS asof,
           (SELECT max(d) FROM eod_days WHERE exchange = 'NSE' AND kind = 'equity' AND status = 'ok'
              AND d < (SELECT max(d) FROM screener_snapshot)) AS prev`;
  const asOf = day(asof), previousSession = day(prev);
  const [{ classified, universe }] = await sql<{ classified: number; universe: number }[]>`
    SELECT count(*) FILTER (WHERE symbol IN (SELECT symbol FROM index_constituents WHERE industry IS NOT NULL))::int AS classified,
           count(*)::int AS universe FROM screener_snapshot`;
  const stats = a.stats
    ? sql`LEFT JOIN equity_day_stats st ON st.symbol = s.symbol AND st.d = s.d`
    : sql`LEFT JOIN (SELECT NULL::text AS symbol, NULL::float8 AS prev_close, NULL::float8 AS turnover, NULL::float8 AS trades,
                            NULL::float8 AS high52, NULL::float8 AS low52, NULL::float8 AS mcap, NULL::text AS band_hit, NULL::float8 AS atr_ratio,
                            false AS is_etf, NULL::text AS corp_ind) st ON false`;
  const fut = a.futures
    ? sql`LEFT JOIN LATERAL (SELECT expiry, close, prev_close, oi_qty, oi_chg_qty FROM fo_futures
                              WHERE s.has_derivatives AND d = s.d AND underlying = s.symbol AND inst = 'STF' AND expiry >= s.d
                              ORDER BY expiry LIMIT 1) fu ON true`
    : sql`LEFT JOIN (SELECT NULL::date AS expiry, NULL::float8 AS close, NULL::float8 AS prev_close, NULL::float8 AS oi_qty, NULL::float8 AS oi_chg_qty) fu ON false`;

  const neutral = [...PRICE_NEUTRAL_CORP_IND];
  // A price-changing corporate action distorts anything built from unadjusted prices: indicators (MACD, ATR) over the
  // last DAY_STATS_KEEP_DAYS, and the 52-week range (NSE's and the candle fallback are both unadjusted) over a year.
  const caWithin = (days: number) => a.stats
    ? sql`EXISTS (SELECT 1 FROM equity_day_stats x WHERE x.symbol = s.symbol AND x.d <= s.d AND x.d > s.d - ${days}::int
                    AND x.corp_ind IS NOT NULL AND x.corp_ind <> ALL(${neutral}::text[]))`
    : sql`false`;
  const recentCa = caWithin(DAY_STATS_KEEP_DAYS);
  const ca52w = caWithin(366);

  const cte = sql`
    WITH base AS (
      SELECT s.symbol, COALESCE(s.name, s.symbol) AS name, sec.industry AS sector, s.d, s.close, s.volume, s.rel_vol, s.rsi14,
             s.ema20, s.ema50, s.ema200, s.macd_hist, s.macd_hist_prev, s.has_derivatives,
             s.ret20, c0.o AS open, c0.h AS high, c0.l AS low, c1.h AS prev_high, c1.l AS prev_low, c1.v AS prev_volume,
             COALESCE(st.prev_close, c1.c) AS prev_close,
             CASE WHEN st.prev_close IS NOT NULL THEN 'nse' WHEN c1.c IS NOT NULL THEN 'candles' END AS prev_src,
             st.turnover, st.trades, st.mcap, st.band_hit, st.atr_ratio, ${a.stats ? sql`s.symbol IN (${latestEtfSymbols(sql, asOf)})` : sql`false`} AS is_etf, st.corp_ind,
             (st.corp_ind IS NULL OR st.corp_ind = ANY(${neutral}::text[])) AS comparable,
             ${recentCa} AS recent_ca,
             ${ca52w} AS ca_52w,
             COALESCE(st.high52, CASE WHEN s.bars >= ${MIN_BARS_52W} THEN s.high52 END) AS high52,
             COALESCE(st.low52, CASE WHEN s.bars >= ${MIN_BARS_52W} THEN s.low52 END) AS low52,
             CASE WHEN st.high52 IS NOT NULL THEN 'nse' WHEN s.bars >= ${MIN_BARS_52W} THEN 'candles' END AS range_src,
             fu.expiry AS fut_expiry,
             CASE WHEN fu.prev_close > 0 THEN (fu.close / fu.prev_close - 1) * 100 END AS fut_chg_pct,
             CASE WHEN fu.oi_qty - fu.oi_chg_qty > 0 THEN fu.oi_chg_qty / (fu.oi_qty - fu.oi_chg_qty) * 100 END AS fut_oi_chg_pct,
             fu.oi_chg_qty AS fut_oi_chg
        FROM screener_snapshot s
        LEFT JOIN candles c0 ON c0.series = 'NSE:' || s.symbol AND c0.d = s.d
        -- Previous traded candle (NSE's previous-close convention): a stock that skipped the previous session is
        -- compared with its last close, the same rule as the breadth history.
        LEFT JOIN LATERAL (SELECT o.c, o.h, o.l, o.v FROM candles o WHERE o.series = 'NSE:' || s.symbol AND o.d < s.d
                            ORDER BY o.d DESC LIMIT 1) c1 ON true
        LEFT JOIN (${sectorSource(sql)}) sec ON sec.symbol = s.symbol
        ${stats}
        ${fut}
    ), b AS (
      SELECT *, CASE WHEN comparable THEN close - prev_close END AS change,
             CASE WHEN comparable AND prev_close > 0 THEN (close / prev_close - 1) * 100 END AS change_pct,
             CASE WHEN comparable AND prev_close > 0 AND open IS NOT NULL THEN (open / prev_close - 1) * 100 END AS gap_pct,
             CASE WHEN comparable AND prev_volume > 0 THEN (volume / prev_volume - 1) * 100 END AS vol_chg_pct,
             ${sql.unsafe(BUILDUP_SQL("fut_chg_pct", "fut_oi_chg"))} AS buildup
        FROM base
    )`;

  const conds: postgres.PendingQuery<postgres.Row[]>[] = [sql`true`];
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    conds.push(sql`(symbol ILIKE ${like} OR name ILIKE ${like})`);
  }
  if (opts.symbols) conds.push(opts.symbols.length ? sql`symbol IN ${sql(opts.symbols)}` : sql`false`);
  if (f.index) conds.push(sql`symbol IN (SELECT symbol FROM index_constituents WHERE index_key = ${f.index})`);
  if (f.sector) conds.push(sql`sector = ${f.sector}`);
  if (f.etf === "only") conds.push(sql`is_etf`);
  else if (f.etf !== "include") conds.push(sql`NOT is_etf`);
  if (f.fno === "fno") conds.push(sql`has_derivatives`);
  if (f.fno === "non_fno") conds.push(sql`NOT has_derivatives`);
  if (f.priceMin !== undefined) conds.push(sql`close >= ${f.priceMin}`);
  if (f.priceMax !== undefined) conds.push(sql`close <= ${f.priceMax}`);
  if (f.mcapMinCr !== undefined) conds.push(sql`mcap >= ${f.mcapMinCr * CR}`);
  if (f.mcapMaxCr !== undefined) conds.push(sql`mcap <= ${f.mcapMaxCr * CR}`);
  if (f.volumeMin !== undefined) conds.push(sql`volume >= ${f.volumeMin}`);
  if (f.turnoverMinCr !== undefined) conds.push(sql`turnover >= ${f.turnoverMinCr * CR}`);
  if (f.watchlistId !== undefined) {
    conds.push(sql`symbol IN (SELECT i.symbol FROM watchlist_items wi JOIN watchlists w ON w.id = wi.watchlist_id
                               JOIN instruments i ON i.id = wi.instrument_id
                              WHERE w.id = ${f.watchlistId} AND w.user_id = ${opts.userId ?? -1} AND i.exchange = 'NSE')`);
  }
  const where = conds.reduce((acc, c) => sql`${acc} AND ${c}`);
  return { asOf, previousSession, availability: a, sectorCoverage: { classified, universe }, cte, where };
}

/**
 * Runs a market-watch or market-mover query. A mover category that cannot run with the available sources returns no
 * rows (check `categoryUnavailable` first to explain why). Filters on missing fields (market cap, turnover without
 * migration 015) exclude every row rather than being ignored.
 */
export async function queryEquities(sql: Sql, q: EquityQuery, avail?: Availability): Promise<EquityResult> {
  const limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(q.limit ?? 50)));
  const offset = Math.max(0, Math.floor(q.offset ?? 0));
  const sc = await equityScope(sql, q.filters, { userId: q.userId }, avail);
  const { asOf, previousSession, cte } = sc;
  const empty: EquityResult = { asOf, previousSession, total: 0, offset, limit, rows: [], availability: sc.availability, sectorCoverage: sc.sectorCoverage };
  if (!asOf) return empty;
  const cat = q.category ? MOVER_CATEGORIES.find((c) => c.id === q.category) : undefined;
  if (q.category && (!cat || categoryUnavailable(cat, sc.availability))) return empty;
  const catDef = cat ? CATEGORY[cat.id as keyof typeof CATEGORY] : undefined;
  const where = catDef ? sql`${sc.where} AND ${sql.unsafe(catDef.where)}` : sc.where;

  const order = catDef
    ? sql.unsafe(`${catDef.order} NULLS LAST, symbol`)
    : sql.unsafe(`${SORT_SQL[q.sort ?? "symbol"] ?? "symbol"} ${q.dir === "desc" ? "DESC" : "ASC"} NULLS LAST, symbol`);

  type Raw = {
    symbol: string; name: string; sector: string | null; close: number; volume: number; rel_vol: number | null; rsi14: number | null;
    ema20: number | null; ema50: number | null; ema200: number | null; macd_hist: number | null; has_derivatives: boolean;
    open: number | null; high: number | null; low: number | null; prev_close: number | null; prev_src: "nse" | "candles" | null;
    turnover: number | null; trades: number | null; mcap: number | null; band_hit: string | null; atr_ratio: number | null; is_etf: boolean; corp_ind: string | null;
    high52: number | null; low52: number | null; range_src: "nse" | "candles" | null; fut_expiry: Date | null; fut_chg_pct: number | null;
    fut_oi_chg_pct: number | null; change: number | null; change_pct: number | null; gap_pct: number | null; buildup: string | null;
  };
  const [rows, [{ total }]] = await Promise.all([
    sql<Raw[]>`${cte} SELECT * FROM b WHERE ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`,
    sql<{ total: number }[]>`${cte} SELECT count(*)::int AS total FROM b WHERE ${where}`,
  ]);

  const symbols = rows.map((r) => r.symbol);
  const ids = symbols.length
    ? await sql<{ symbol: string; id: string }[]>`
        SELECT DISTINCT ON (symbol) symbol, id::text FROM instruments
         WHERE exchange = 'NSE' AND active AND symbol IN ${sql(symbols)} ORDER BY symbol, (series = 'EQ') DESC, id`
    : [];
  const idBy = new Map(ids.map((r) => [r.symbol, Number(r.id)]));

  return {
    ...empty,
    total,
    rows: rows.map((r) => ({
      symbol: r.symbol, name: r.name, sector: r.sector, instrumentId: idBy.get(r.symbol) ?? null,
      close: r.close, change: r.change, changePct: r.change_pct, open: r.open, high: r.high, low: r.low,
      prevClose: r.prev_close, prevCloseSource: r.prev_src,
      volume: r.volume, turnover: r.turnover, trades: r.trades, relVol: r.rel_vol, mcap: r.mcap,
      high52: r.high52, low52: r.low52, rangeSource: r.range_src,
      gapPct: r.gap_pct, bandHit: r.band_hit === "U" || r.band_hit === "L" ? r.band_hit : null, atrRatio: r.atr_ratio, rsi: r.rsi14,
      trend: trendLabel(r.close, r.ema20, r.ema50, r.ema200), macdHist: r.macd_hist, fno: r.has_derivatives, etf: r.is_etf, corporateAction: r.corp_ind,
      futures: r.fut_expiry ? { expiry: day(r.fut_expiry)!, changePct: r.fut_chg_pct, oiChangePct: r.fut_oi_chg_pct, buildup: r.buildup } : null,
    })),
  };
}

/** Sectors (NSE "Industry") with their member count, for filters. */
export async function listSectors(sql: Sql): Promise<{ sector: string; count: number }[]> {
  return sql<{ sector: string; count: number }[]>`
    SELECT industry AS sector, count(*)::int AS count FROM (${sectorSource(sql)}) x
     GROUP BY industry ORDER BY industry`;
}
