// Index intelligence for the Market Intelligence terminal (WP2: MKT-02 Index Intelligence, MKT-03 Sector Intelligence).
//
// Every NSE index in the daily index file (market_indices + NSEIDX candles), classified into NSE's families by
// `indexCategory`, with performance measured over the index session calendar (eod_days kind 'index'), so every index is
// compared over the same dates and an index without a close on a date is shown as unavailable, never measured over
// other dates. Technicals reuse lib/ta and the screener's trend rule.
import type postgres from "postgres";
import { CONSTITUENT_FILES } from "../constituent-files.ts";
import { indexCategory, NSE_CATEGORIES, type NseCategory } from "../index-catalog.ts";
import { UNDERLYING_INDEX } from "../options/underlyings.ts";
import { trendLabel } from "../screener.ts";
import { ema, rsi } from "../ta/indicators.ts";
import { iso } from "./breadth.ts";

type Sql = postgres.Sql;

export type PerfPeriod = "1d" | "1w" | "1m" | "3m" | "6m" | "1y" | "ytd";

/** Look-backs in index sessions (YTD: from the last session of the previous calendar year). */
export const PERF_PERIODS: { id: PerfPeriod; label: string; sessions: number | null }[] = [
  { id: "1d", label: "1D", sessions: 1 },
  { id: "1w", label: "1W", sessions: 5 },
  { id: "1m", label: "1M", sessions: 21 },
  { id: "3m", label: "3M", sessions: 63 },
  { id: "6m", label: "6M", sessions: 126 },
  { id: "ytd", label: "YTD", sessions: null },
  { id: "1y", label: "1Y", sessions: 252 },
];

/** The benchmark that sector and thematic indices are measured against. */
export const RS_BENCHMARK = "NIFTY 50";

/** NSE index keys whose constituent list can be loaded from NSE (the same set the equity index filter accepts). */
export const hasConstituentList = (key: string) => Object.hasOwn(CONSTITUENT_FILES, key);

/** F&O underlying traded on an index, from the derivatives master's mapping. */
export function indexUnderlying(key: string): string | null {
  return Object.entries(UNDERLYING_INDEX).find(([, k]) => k === key)?.[0] ?? null;
}

export type Anchors = { asOf: string; dates: Record<PerfPeriod, string | null> };

/**
 * Session dates each period is measured from, on the index session calendar ending on the latest session. Null when
 * the calendar does not reach back that far.
 */
export async function perfAnchors(sql: Sql): Promise<Anchors | null> {
  const ses = await sql<{ d: Date }[]>`
    SELECT d FROM eod_days WHERE exchange = 'NSE' AND kind = 'index' AND status = 'ok' ORDER BY d DESC LIMIT 253`;
  if (!ses.length) return null;
  const days = ses.map((r) => iso(r.d));
  const asOf = days[0];
  const ytd = days.find((d) => d.slice(0, 4) < asOf.slice(0, 4)) ?? null;
  const dates = Object.fromEntries(PERF_PERIODS.map((p) => [p.id, p.sessions === null ? ytd : days[p.sessions] ?? null])) as Record<PerfPeriod, string | null>;
  return { asOf, dates };
}

export type Perf = Record<PerfPeriod, number | null>;

/** % change between two closes, null unless both exist. */
const pct = (to: number | undefined, from: number | undefined) => (to !== undefined && from !== undefined && from > 0 ? (to / from - 1) * 100 : null);

/**
 * Performance of each index over every period: close on the latest index session against close on the anchor
 * session. Null for a period when the index has no close on either date (a stale or newly launched index).
 */
export async function indexPerformance(sql: Sql, keys: string[] | null, anchors: Anchors): Promise<Map<string, Perf>> {
  const dates = [...new Set([anchors.asOf, ...Object.values(anchors.dates).filter((d): d is string => d !== null)])];
  const scope = keys ? sql`AND series IN ${sql(keys.length ? keys.map((k) => `NSEIDX:${k}`) : [""])}` : sql`AND series LIKE 'NSEIDX:%'`;
  const rows = await sql<{ series: string; d: Date; c: number }[]>`SELECT series, d, c FROM candles WHERE d IN ${sql(dates)} ${scope}`;
  const by = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const k = r.series.slice(7);
    if (!by.has(k)) by.set(k, new Map());
    by.get(k)!.set(iso(r.d), r.c);
  }
  const out = new Map<string, Perf>();
  for (const [k, closes] of by) {
    const now = closes.get(anchors.asOf);
    out.set(k, Object.fromEntries(PERF_PERIODS.map((p) => {
      const from = anchors.dates[p.id];
      return [p.id, from ? pct(now, closes.get(from)) : null];
    })) as Perf);
  }
  return out;
}

export type IndexListing = {
  key: string; name: string; category: NseCategory; lastDate: string | null; stale: boolean;
  close: number | null; changePct: number | null; pe: number | null; pb: number | null; divYield: number | null;
  perf: Perf; constituents: boolean; underlying: string | null;
};

export type IndexUniverse = { asOf: string | null; anchors: Anchors | null; categories: readonly NseCategory[]; indices: IndexListing[] };

const NO_PERF = Object.fromEntries(PERF_PERIODS.map((p) => [p.id, null])) as Perf;

/** Every NSE index in the daily index file, with its family, latest values, valuation and performance. */
export async function indexUniverse(sql: Sql): Promise<IndexUniverse> {
  const anchors = await perfAnchors(sql);
  const rows = await sql<{ key: string; name: string; last_d: Date | null; close: number | null; change_pct: number | null; pe: number | null; pb: number | null; div_yield: number | null }[]>`
    SELECT key, name, last_d, close, change_pct, pe, pb, div_yield FROM market_indices WHERE exchange = 'NSE' ORDER BY key`;
  const perf = anchors ? await indexPerformance(sql, null, anchors) : new Map<string, Perf>();
  const indices = rows.map((r): IndexListing => {
    const lastDate = r.last_d ? iso(r.last_d) : null;
    return {
      key: r.key, name: r.name, category: indexCategory(r.key), lastDate, stale: !anchors || lastDate !== anchors.asOf,
      close: r.close, changePct: r.change_pct, pe: r.pe, pb: r.pb, divYield: r.div_yield,
      perf: perf.get(r.key) ?? NO_PERF, constituents: hasConstituentList(r.key), underlying: indexUnderlying(r.key),
    };
  });
  return { asOf: anchors?.asOf ?? null, anchors, categories: NSE_CATEGORIES, indices };
}

export type IndexTechnicals = {
  bars: number; close: number; ema20: number | null; ema50: number | null; ema200: number | null; rsi14: number | null;
  trend: "up" | "down" | "mixed" | null; high52: number | null; low52: number | null; fromHigh52Pct: number | null; fromLow52Pct: number | null;
};

const fin = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? v : null);

/**
 * Technical state of an index from its daily bars (oldest first): EMAs and RSI on closes, the screener's trend rule,
 * and the 52-week trading range from the bars' highs and lows (closes when no high/low is given).
 */
export function indexTechnicals(closes: number[], highs: number[] = closes, lows: number[] = closes): IndexTechnicals | null {
  if (!closes.length) return null;
  const n = closes.length, close = closes[n - 1];
  const e20 = fin(ema(closes, 20)[n - 1]), e50 = fin(ema(closes, 50)[n - 1]), e200 = fin(ema(closes, 200)[n - 1]);
  const full = n >= 252;
  const high52 = full ? Math.max(...highs.slice(-252)) : null, low52 = full ? Math.min(...lows.slice(-252)) : null;
  return {
    bars: n, close, ema20: e20, ema50: e50, ema200: e200, rsi14: fin(rsi(closes, 14)[n - 1]),
    trend: trendLabel(close, e20, e50, e200), high52, low52,
    fromHigh52Pct: high52 ? (close / high52 - 1) * 100 : null, fromLow52Pct: low52 ? (close / low52 - 1) * 100 : null,
  };
}

export type IndexHistory = { dates: string[]; closes: number[]; highs?: number[]; lows?: number[] };

/** Daily closes of an index (oldest first), ending on `asOf` when given. */
export async function indexHistory(sql: Sql, key: string, sessions = 400, asOf?: string | null): Promise<IndexHistory> {
  const bound = asOf ? sql`AND d <= ${asOf}` : sql``;
  const rows = await sql<{ d: Date; h: number; l: number; c: number }[]>`
    SELECT d, h, l, c FROM (SELECT d, h, l, c FROM candles WHERE series = ${`NSEIDX:${key}`} ${bound} ORDER BY d DESC LIMIT ${sessions}) z ORDER BY d`;
  return { dates: rows.map((r) => iso(r.d)), closes: rows.map((r) => r.c), highs: rows.map((r) => r.h), lows: rows.map((r) => r.l) };
}

/**
 * Relative strength line: the index's close divided by the benchmark's on each session both have, rebased to 100
 * on the first common session. A rising line means the index is outperforming.
 */
export function relativeStrengthLine(a: IndexHistory, b: IndexHistory): { dates: string[]; values: number[] } {
  const bm = new Map(b.dates.map((d, i) => [d, b.closes[i]]));
  const dates: string[] = [], ratio: number[] = [];
  a.dates.forEach((d, i) => {
    const x = bm.get(d);
    if (x && x > 0) { dates.push(d); ratio.push(a.closes[i] / x); }
  });
  return { dates, values: ratio.map((r) => (r / ratio[0]) * 100) };
}

/** Relative performance against the benchmark over each period, in percentage points. */
export function relativePerf(p: Perf, bench: Perf): Perf {
  return Object.fromEntries(PERF_PERIODS.map(({ id }) => [id, p[id] !== null && bench[id] !== null ? p[id]! - bench[id]! : null])) as Perf;
}
