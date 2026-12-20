// Market breadth (MKT-07): one calculation for the breadth page, the AI dashboard and the analysis facts.
//
// Current session: aggregated in TypeScript from the shared equity scope (`equityScope`), so the change, ETF flag,
// sector and corporate-action guards are the same rows the market watch and movers show.
// History (advance/decline line, McClellan Oscillator, divergence): per-session advances and declines from the
// stored candles, kept in `market_breadth_daily` (migration 016) by the end-of-day job, or computed on request
// when that table is absent. Takes `sql` as a parameter; no server-only imports.
import type postgres from "postgres";
import { trendLabel } from "../screener.ts";
import { ema } from "../ta/indicators.ts";
import { NEW_HIGH_WHERE, NEW_LOW_WHERE, equityScope, latestEtfSymbols, type Availability, type EquityFilters, type ScopeOptions } from "./equities.ts";
import { PRICE_NEUTRAL_CORP_IND } from "./nse-pr.ts";

type Sql = postgres.Sql;

/** Universe key for all NSE equities (ETFs excluded) in the history table. */
export const MARKET_UNIVERSE = "MARKET";
/** Benchmark for the whole-market universe: the index that covers the same stocks most closely. */
export const MARKET_BENCHMARK = "NIFTY TOTAL MARKET";
/** Sessions of history shown and kept current. */
export const HISTORY_SESSIONS = 250;
/** McClellan Oscillator: EMA(19) − EMA(39) of ratio-adjusted net advances. */
export const MCCLELLAN_FAST = 19;
export const MCCLELLAN_SLOW = 39;
/** Sessions needed before the oscillator is shown: twice the slow period, so the EMA seed has decayed. */
export const MCCLELLAN_MIN_SESSIONS = 2 * MCCLELLAN_SLOW;
/** Look-back for breadth divergence: benchmark at a 20-session extreme that the A/D line does not confirm. */
export const DIVERGENCE_LOOKBACK = 20;
/** Sectors with fewer members than this are folded out of the sector table (their members still count overall). */
export const SECTOR_MIN_MEMBERS = 3;
/** Sessions recomputed on every end-of-day run, so late PR bundles (corporate-action flags) are picked up. */
export const RECOMPUTE_SESSIONS = 30;

// ---------------------------------------------------------------- current session

export type BreadthRow = {
  symbol: string; sector: string | null; change_pct: number | null; comparable: boolean; recent_ca: boolean; ca_52w: boolean;
  close: number; ema20: number | null; ema50: number | null; ema200: number | null; new_high: boolean; new_low: boolean;
};

export type EmaShare = { above: number; eligible: number; pct: number | null };

export type BreadthCounts = {
  members: number;
  advances: number; declines: number; unchanged: number;
  /** Members left out of the advance/decline count: a price-changing corporate action on the session. */
  excludedCorporateAction: number;
  /** Members with no previous-session close (new listings, suspensions). */
  noPreviousClose: number;
  adRatio: number | null;
  newHighs: number; newLows: number;
  above: { ema20: EmaShare; ema50: EmaShare; ema200: EmaShare };
  /** Bullish: close > EMA20 > EMA50 > EMA200 (the market watch's "up" trend). Bearish: close below EMA200. */
  participation: { bullish: number; bearish: number; eligible: number; bullishPct: number | null; bearishPct: number | null };
};

export type SectorBreadth = BreadthCounts & { sector: string; avgChangePct: number | null; advancePct: number | null };

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 10000) / 100 : null);

function share(rows: BreadthRow[], key: "ema20" | "ema50" | "ema200", excluded: (r: BreadthRow) => boolean): EmaShare {
  const el = rows.filter((r) => r[key] !== null && !excluded(r));
  const above = el.filter((r) => r.close > (r[key] as number)).length;
  return { above, eligible: el.length, pct: pct(above, el.length) };
}

/**
 * Breadth counts for a set of scope rows. EMA comparisons leave out a stock with a price-changing corporate action
 * inside the average's memory (90 days for EMA 20/50 and the trend, a year for EMA 200), because the averages are
 * built from unadjusted candles.
 */
export function aggregateBreadth(rows: BreadthRow[]): BreadthCounts {
  let advances = 0, declines = 0, unchanged = 0, excl = 0, noPrev = 0, hi = 0, lo = 0;
  for (const r of rows) {
    if (!r.comparable) excl++;
    else if (r.change_pct === null) noPrev++;
    else if (r.change_pct > 0) advances++;
    else if (r.change_pct < 0) declines++;
    else unchanged++;
    if (r.new_high) hi++;
    if (r.new_low) lo++;
  }
  const trendRows = rows.filter((r) => !r.ca_52w);
  let bull = 0, bear = 0, el = 0;
  for (const r of trendRows) {
    const t = trendLabel(r.close, r.ema20, r.ema50, r.ema200);
    if (t === null) continue;
    el++;
    if (t === "up") bull++;
    if (t === "down") bear++;
  }
  return {
    members: rows.length, advances, declines, unchanged, excludedCorporateAction: excl, noPreviousClose: noPrev,
    adRatio: declines > 0 ? Math.round((advances / declines) * 100) / 100 : null,
    newHighs: hi, newLows: lo,
    above: { ema20: share(rows, "ema20", (r) => r.recent_ca), ema50: share(rows, "ema50", (r) => r.recent_ca), ema200: share(rows, "ema200", (r) => r.ca_52w) },
    participation: { bullish: bull, bearish: bear, eligible: el, bullishPct: pct(bull, el), bearishPct: pct(bear, el) },
  };
}

/** Breadth per sector, strongest advance share first. Unclassified stocks are grouped as `null` and left out. */
export function sectorBreadth(rows: BreadthRow[], minMembers = SECTOR_MIN_MEMBERS): SectorBreadth[] {
  const by = new Map<string, BreadthRow[]>();
  for (const r of rows) if (r.sector) by.set(r.sector, [...(by.get(r.sector) ?? []), r]);
  const out: SectorBreadth[] = [];
  for (const [sector, rs] of by) {
    if (rs.length < minMembers) continue;
    const c = aggregateBreadth(rs);
    const ch = rs.map((r) => r.change_pct).filter((x): x is number => x !== null);
    const compared = c.advances + c.declines + c.unchanged;
    out.push({ ...c, sector, avgChangePct: ch.length ? Math.round((ch.reduce((a, b) => a + b, 0) / ch.length) * 100) / 100 : null, advancePct: pct(c.advances, compared) });
  }
  return out.sort((a, b) => (b.advancePct ?? -1) - (a.advancePct ?? -1) || a.sector.localeCompare(b.sector));
}

export type BreadthSnapshot = {
  asOf: string | null; previousSession: string | null; availability: Availability;
  counts: BreadthCounts; sectors: SectorBreadth[]; sectorCoverage: { classified: number; members: number };
};

/** Current-session breadth over the scope selected by `filters` (ETFs excluded unless asked for). */
export async function breadthSnapshot(sql: Sql, filters: EquityFilters, opts: ScopeOptions = {}, avail?: Availability): Promise<BreadthSnapshot> {
  const sc = await equityScope(sql, filters, opts, avail);
  const rows = sc.asOf
    ? await sql<BreadthRow[]>`${sc.cte}
        SELECT symbol, sector, change_pct, comparable, recent_ca, ca_52w, close, ema20, ema50, ema200,
               COALESCE((${sql.unsafe(NEW_HIGH_WHERE)}), false) AS new_high, COALESCE((${sql.unsafe(NEW_LOW_WHERE)}), false) AS new_low
          FROM b WHERE ${sc.where}`
    : [];
  return {
    asOf: sc.asOf, previousSession: sc.previousSession, availability: sc.availability,
    counts: aggregateBreadth(rows), sectors: sectorBreadth(rows),
    sectorCoverage: { classified: rows.filter((r) => r.sector).length, members: rows.length },
  };
}

// ---------------------------------------------------------------- history

export type BreadthDay = { d: string; advances: number; declines: number; unchanged: number; excluded: number; compared: number };

export async function hasBreadthTable(sql: Sql): Promise<boolean> {
  const [{ t }] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.market_breadth_daily')::text AS t`;
  return Boolean(t);
}

export const iso = (d: Date | string) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/**
 * Per-session advances, declines and unchanged for a universe, from the stored candles: each member that traded on
 * the session, against its previous traded close (NSE's previous-close convention, so a stock that skipped a
 * session is compared with its last close, looked up before the window where needed, so any window gives the same
 * counts for a session). A
 * session on which a member has a price-changing corporate action (NSE PR bundle, where loaded) is excluded for that
 * member. Index universes use the constituent list as stored now; ETFs (per the latest PR bundle) are left out of
 * the market universe. All universes are counted in one pass over the candles.
 */
export async function computeBreadthHistories(sql: Sql, universes: string[], sessions: number): Promise<Map<string, BreadthDay[]>> {
  const out = new Map<string, BreadthDay[]>(universes.map((u) => [u, []]));
  if (!universes.length) return out;
  const [{ stats }] = await sql<{ stats: string | null }[]>`SELECT to_regclass('public.equity_day_stats')::text AS stats`;
  const neutral = [...PRICE_NEUTRAL_CORP_IND];
  const indices = universes.filter((u) => u !== MARKET_UNIVERSE);
  const market = universes.includes(MARKET_UNIVERSE);
  const etf = stats
    ? sql`SELECT 'NSE:' || symbol FROM (${latestEtfSymbols(sql)}) e`
    : sql`SELECT NULL::text WHERE false`;
  // Membership: (universe, series). The market is every stored NSE equity series except ETFs.
  const uni = market
    ? sql`SELECT ${MARKET_UNIVERSE}::text AS universe, series FROM (SELECT DISTINCT series FROM p) x WHERE series NOT IN (${etf})
          UNION ALL SELECT index_key, 'NSE:' || symbol FROM index_constituents WHERE index_key IN ${sql(indices.length ? indices : [""])}`
    : sql`SELECT index_key AS universe, 'NSE:' || symbol AS series FROM index_constituents WHERE index_key IN ${sql(indices)}`;
  const scan = market
    ? sql`c.series LIKE 'NSE:%'`
    : sql`c.series IN (SELECT 'NSE:' || symbol FROM index_constituents WHERE index_key IN ${sql(indices)})`;
  const ca = stats
    ? sql`EXISTS (SELECT 1 FROM equity_day_stats x WHERE x.symbol = substr(p.series, 5) AND x.d = p.d
                    AND x.corp_ind IS NOT NULL AND x.corp_ind <> ALL(${neutral}::text[]))`
    : sql`false`;
  const rows = await sql<{ universe: string; d: Date; advances: number; declines: number; unchanged: number; excluded: number }[]>`
    WITH ses AS (
      SELECT d FROM eod_days WHERE exchange = 'NSE' AND kind = 'equity' AND status = 'ok' ORDER BY d DESC LIMIT ${sessions}
    ), p AS (
      SELECT c.series, c.d, c.c, lag(c.c) OVER w AS lc
        FROM candles c JOIN ses s ON s.d = c.d
       WHERE ${scan}
      WINDOW w AS (PARTITION BY c.series ORDER BY c.d)
    ), r AS (
      SELECT p.*, COALESCE(lc, (SELECT o.c FROM candles o WHERE o.series = p.series AND o.d < p.d ORDER BY o.d DESC LIMIT 1)) AS pc FROM p
    ), q AS (SELECT p.*, ${ca} AS ca FROM r p WHERE pc IS NOT NULL),
    uni AS (${uni})
    SELECT u.universe, q.d, count(*) FILTER (WHERE NOT ca AND c > pc)::int AS advances, count(*) FILTER (WHERE NOT ca AND c < pc)::int AS declines,
           count(*) FILTER (WHERE NOT ca AND c = pc)::int AS unchanged, count(*) FILTER (WHERE ca)::int AS excluded
      FROM q JOIN uni u ON u.series = q.series GROUP BY u.universe, q.d ORDER BY u.universe, q.d`;
  for (const r of rows) {
    out.get(r.universe)?.push({ d: iso(r.d), advances: r.advances, declines: r.declines, unchanged: r.unchanged, excluded: r.excluded, compared: r.advances + r.declines + r.unchanged });
  }
  return out;
}

export async function computeBreadthHistory(sql: Sql, universe: string, sessions: number): Promise<BreadthDay[]> {
  return (await computeBreadthHistories(sql, [universe], sessions)).get(universe) ?? [];
}

/**
 * Fingerprint of each universe's current membership definition: the sorted constituent list for an index, the
 * sorted ETF list (the only stocks left out) for the market. A stored history computed under another fingerprint
 * counted a different universe and is not reused.
 */
export async function membershipFingerprints(sql: Sql, universes: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const indices = universes.filter((u) => u !== MARKET_UNIVERSE);
  if (indices.length) {
    const rows = await sql<{ k: string; f: string }[]>`
      SELECT index_key AS k, md5(string_agg(symbol, ',' ORDER BY symbol)) AS f FROM index_constituents WHERE index_key IN ${sql(indices)} GROUP BY index_key`;
    for (const r of rows) out.set(r.k, r.f);
    for (const k of indices) if (!out.has(k)) out.set(k, "empty");
  }
  if (universes.includes(MARKET_UNIVERSE)) {
    const [{ stats }] = await sql<{ stats: string | null }[]>`SELECT to_regclass('public.equity_day_stats')::text AS stats`;
    const [{ f }] = stats
      ? await sql<{ f: string | null }[]>`SELECT md5(COALESCE(string_agg(symbol, ',' ORDER BY symbol), '')) AS f FROM (${latestEtfSymbols(sql)}) e`
      : [{ f: "no-etf-list" }];
    out.set(MARKET_UNIVERSE, `etf:${f}`);
  }
  return out;
}

/** Upserts computed history under the given membership fingerprint (no-op without migration 016). */
export async function storeBreadthHistory(sql: Sql, universe: string, days: BreadthDay[], membership: string): Promise<number> {
  if (!days.length || !(await hasBreadthTable(sql))) return 0;
  const rows = days.map((x) => ({ universe, ...x, membership }));
  await sql`INSERT INTO market_breadth_daily ${sql(rows, "universe", "d", "advances", "declines", "unchanged", "excluded", "compared", "membership")}
            ON CONFLICT (universe, d) DO UPDATE SET advances = EXCLUDED.advances, declines = EXCLUDED.declines, unchanged = EXCLUDED.unchanged,
              excluded = EXCLUDED.excluded, compared = EXCLUDED.compared, membership = EXCLUDED.membership, computed_at = now()`;
  return rows.length;
}

/** Universes kept in the history table: the market plus every index whose constituent list is loaded. */
export async function breadthUniverses(sql: Sql, indexKeys: readonly string[]): Promise<string[]> {
  const loaded = await sql<{ k: string }[]>`SELECT DISTINCT index_key AS k FROM index_constituents WHERE index_key IN ${sql([...indexKeys])} ORDER BY 1`;
  return [MARKET_UNIVERSE, ...loaded.map((r) => r.k)];
}

/**
 * End-of-day refresh: recompute the last RECOMPUTE_SESSIONS sessions for every universe whose stored history is
 * complete and computed under its current membership; recompute the full HISTORY_SESSIONS (and drop older rows
 * from another membership) for a universe that is short (first run, newly loaded list) or whose membership changed
 * (constituent or ETF list refreshed), or that is missing a stored session older than the incremental window (more
 * than RECOMPUTE_SESSIONS sessions ingested without a refresh, or sessions backfilled). At most two passes.
 */
export async function refreshBreadthHistory(sql: Sql, indexKeys: readonly string[]): Promise<{ universes: number; rows: number; rebuilt: string[] }> {
  if (!(await hasBreadthTable(sql))) return { universes: 0, rows: 0, rebuilt: [] };
  const universes = await breadthUniverses(sql, indexKeys);
  const fp = await membershipFingerprints(sql, universes);
  const have = await sql<{ universe: string; c: number; memberships: string[] }[]>`
    SELECT universe, count(*)::int AS c, array_agg(DISTINCT membership) AS memberships FROM (
      SELECT universe, membership, row_number() OVER (PARTITION BY universe ORDER BY d DESC) AS rn
        FROM market_breadth_daily WHERE universe IN ${sql(universes)}) z
     WHERE rn <= ${HISTORY_SESSIONS} GROUP BY universe`;
  const [{ total }] = await sql<{ total: number }[]>`SELECT count(*)::int AS total FROM eod_days WHERE exchange = 'NSE' AND kind = 'equity' AND status = 'ok'`;
  const full = Math.min(HISTORY_SESSIONS, Math.max(0, total - 1));
  // Sessions of the full window, older than the incremental window, with no stored row for the universe.
  const holes = await sql<{ universe: string; missing: number }[]>`
    WITH ses AS (
      SELECT d, row_number() OVER (ORDER BY d DESC) AS rn FROM eod_days
       WHERE exchange = 'NSE' AND kind = 'equity' AND status = 'ok' ORDER BY d DESC LIMIT ${full}
    )
    SELECT u.universe, count(*)::int AS missing FROM unnest(${universes}::text[]) AS u(universe) CROSS JOIN ses
     WHERE ses.rn > ${RECOMPUTE_SESSIONS}
       AND NOT EXISTS (SELECT 1 FROM market_breadth_daily m WHERE m.universe = u.universe AND m.d = ses.d)
     GROUP BY u.universe`;
  const rebuild = universes.filter((u) => {
    const h = have.find((x) => x.universe === u);
    return !h || h.c < full || h.memberships.length !== 1 || h.memberships[0] !== fp.get(u) || holes.some((x) => x.universe === u && x.missing > 0);
  });
  const update = universes.filter((u) => !rebuild.includes(u));
  let n = 0;
  for (const [set, sessions] of [[rebuild, HISTORY_SESSIONS], [update, RECOMPUTE_SESSIONS]] as const) {
    if (!set.length) continue;
    const hist = await computeBreadthHistories(sql, [...set], sessions);
    for (const [u, days] of hist) n += await storeBreadthHistory(sql, u, days, fp.get(u)!);
  }
  if (rebuild.length) {
    for (const u of rebuild) await sql`DELETE FROM market_breadth_daily WHERE universe = ${u} AND membership <> ${fp.get(u)!}`;
  }
  return { universes: universes.length, rows: n, rebuilt: rebuild };
}

/**
 * History for display: the stored table when it reaches the latest session, has a row for every session between
 * its first and last row (no gap from missed refreshes), and every row was computed under the universe's current
 * membership; otherwise computed now.
 */
export async function loadBreadthHistory(sql: Sql, universe: string): Promise<{ days: BreadthDay[]; source: "stored" | "computed" }> {
  if (await hasBreadthTable(sql)) {
    const rows = await sql<{ d: Date; advances: number; declines: number; unchanged: number; excluded: number; compared: number; membership: string }[]>`
      SELECT d, advances, declines, unchanged, excluded, compared, membership FROM (
        SELECT * FROM market_breadth_daily WHERE universe = ${universe} ORDER BY d DESC LIMIT ${HISTORY_SESSIONS}) z ORDER BY d`;
    const [{ latest }] = await sql<{ latest: Date | null }[]>`SELECT max(d) AS latest FROM eod_days WHERE exchange = 'NSE' AND kind = 'equity' AND status = 'ok'`;
    const fp = rows.length ? (await membershipFingerprints(sql, [universe])).get(universe) : undefined;
    const [{ span }] = rows.length
      ? await sql<{ span: number }[]>`SELECT count(*)::int AS span FROM eod_days WHERE exchange = 'NSE' AND kind = 'equity' AND status = 'ok'
                                        AND d BETWEEN ${iso(rows[0].d)} AND ${iso(rows[rows.length - 1].d)}`
      : [{ span: -1 }];
    if (rows.length && latest && iso(rows[rows.length - 1].d) === iso(latest) && span === rows.length && rows.every((r) => r.membership === fp)) {
      return { days: rows.map((r) => ({ d: iso(r.d), advances: r.advances, declines: r.declines, unchanged: r.unchanged, excluded: r.excluded, compared: r.compared })), source: "stored" };
    }
  }
  return { days: await computeBreadthHistory(sql, universe, HISTORY_SESSIONS), source: "computed" };
}

// ---------------------------------------------------------------- derived series (pure)

/** Cumulative advances − declines from the first session shown (the level is relative; the slope carries meaning). */
export function adLine(days: BreadthDay[]): number[] {
  let acc = 0;
  return days.map((x) => (acc += x.advances - x.declines));
}

/**
 * McClellan Oscillator on ratio-adjusted net advances, (A − D) / (A + D) × 1000, so a changing universe size does
 * not move it; a session with no advances and no declines counts as 0. Null before MCCLELLAN_MIN_SESSIONS sessions;
 * NaN entries until both EMAs exist.
 */
export function mcclellan(days: BreadthDay[]): { values: number[]; rana: number[] } | null {
  if (days.length < MCCLELLAN_MIN_SESSIONS) return null;
  // A session with no advances and no declines (every compared member unchanged) has no net advance: 0, not an
  // undefined ratio, which would otherwise poison the EMA seed and blank the whole oscillator.
  const rana = days.map((x) => (x.advances + x.declines > 0 ? ((x.advances - x.declines) / (x.advances + x.declines)) * 1000 : 0));
  const fast = ema(rana, MCCLELLAN_FAST), slow = ema(rana, MCCLELLAN_SLOW);
  return { values: rana.map((_, i) => fast[i] - slow[i]), rana };
}

export type Divergence = {
  kind: "bearish" | "bullish" | "none";
  /** What was compared, in words. */
  detail: string;
  lookback: number;
} | null;

/**
 * Breadth divergence over the last `lookback` sessions. Bearish: the benchmark closes at or above its highest close
 * of the previous `lookback` sessions while the A/D line is below its own high over the same sessions. Bullish: the
 * mirror image at lows. A description of the latest session, not a forecast. Null when the data is too short or
 * the benchmark lacks a close on any session of the window.
 */
export function breadthDivergence(dates: string[], ad: number[], bench: Map<string, number>, benchName: string, lookback = DIVERGENCE_LOOKBACK): Divergence {
  // A fixed window: the last lookback + 1 breadth sessions, each with a benchmark close. A missing index close
  // makes the result unavailable rather than silently stretching the window into older sessions.
  if (dates.length < lookback + 1) return null;
  const idx = dates.slice(-lookback - 1).map((d, k) => ({ i: dates.length - lookback - 1 + k, b: bench.get(d) }));
  if (idx.some((x) => x.b === undefined)) return null;
  const win = idx as { i: number; b: number }[];
  const last = win[win.length - 1], prev = win.slice(0, -1);
  const bHi = Math.max(...prev.map((x) => x.b)), bLo = Math.min(...prev.map((x) => x.b));
  const aHi = Math.max(...prev.map((x) => ad[x.i])), aLo = Math.min(...prev.map((x) => ad[x.i]));
  const a = ad[last.i];
  if (last.b >= bHi && a < aHi) {
    return { kind: "bearish", lookback, detail: `${benchName} closed at a ${lookback}-session high while the advance/decline line stayed below its ${lookback}-session high.` };
  }
  if (last.b <= bLo && a > aLo) {
    return { kind: "bullish", lookback, detail: `${benchName} closed at a ${lookback}-session low while the advance/decline line stayed above its ${lookback}-session low.` };
  }
  return { kind: "none", lookback, detail: `No divergence: ${benchName} is not at a ${lookback}-session extreme unconfirmed by the advance/decline line.` };
}

/** Benchmark closes for divergence: the universe's own index series when stored, else the broad market index. */
export async function benchmarkCloses(sql: Sql, universe: string, from: string): Promise<{ name: string; closes: Map<string, number> }> {
  for (const name of universe === MARKET_UNIVERSE ? [MARKET_BENCHMARK] : [universe, MARKET_BENCHMARK]) {
    const rows = await sql<{ d: Date; c: number }[]>`SELECT d, c FROM candles WHERE series = ${`NSEIDX:${name}`} AND d >= ${from} ORDER BY d`;
    if (rows.length) return { name, closes: new Map(rows.map((r) => [iso(r.d), r.c])) };
  }
  return { name: MARKET_BENCHMARK, closes: new Map() };
}
