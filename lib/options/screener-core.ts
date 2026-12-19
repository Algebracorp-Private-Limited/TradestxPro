// Option screener over the newest NSE F&O end-of-day session (fo_contracts). Pure: the SQL client and
// "today" are passed in, so it runs against a scratch database in tests. The server wrapper is
// lib/option-screener.ts.
//
// Identity (OSC-01): every row carries the canonical contract id NFO:OPT:<SYMBOL>:<YYYY-MM-DD>:<STRIKE>:<CE|PE>.
// Rows with the same symbol, strike and type but different expiries are different contracts, and the UI
// shows the actual expiry date. Expiry (OSC-03): expiries come from the listed contracts only. "near"
// and "next" are resolved per underlying among expiries that have not passed (expiry >= today in India).
// Expired contracts are excluded and counted. `monthLast` marks the last listed expiry of a calendar
// month for that underlying, derived from the listed dates (no weekday is assumed).
// Screening (OSC-05): every filter and every sort except IV run in SQL over the whole session, with an
// exact total and offset/limit paging; nothing is truncated before filtering.
import type postgres from "postgres";
import { impliedVol, yearsToExpiry } from "./bs.ts";
import { RISK_FREE_RATE } from "./conventions.ts";
import { optionContractId } from "../intelligence/instruments/master.ts";

type Sql = postgres.Sql;

export type OptFilters = {
  kind?: "all" | "index" | "stock";
  opt?: "all" | "CE" | "PE";
  /** "near" / "next": per underlying; an ISO date: that listed expiry; "all" or unset: every live expiry. */
  expiry?: "near" | "next" | "all" | string;
  moneyness?: "all" | "itm" | "atm" | "otm";
  buildup?: "all" | "long" | "short" | "cover" | "unwind";
  underlying?: string;
  minContracts?: number;
  minOiLots?: number;
  minPremium?: number;
  maxPremium?: number;
  minChgPct?: number;
  maxChgPct?: number;
  minOiChgPct?: number;
  minIv?: number;
  maxIv?: number;
};
export type OptSort = "contracts" | "oi" | "oiChg" | "oiChgPct" | "chgPct" | "iv" | "turnover" | "expiry";
export const OPT_SORTS: readonly OptSort[] = ["contracts", "oi", "oiChg", "oiChgPct", "chgPct", "iv", "turnover", "expiry"];

export type OptRow = {
  /** Canonical contract id (see lib/intelligence/instruments/master.ts). */
  id: string;
  underlying: string; kind: "index" | "stock"; expiry: string; strike: number; opt: "CE" | "PE"; close: number; chgPct: number | null;
  spot: number | null; moneyness: "ITM" | "ATM" | "OTM" | null; oiLots: number; oiChgLots: number; oiChgPct: number | null;
  contracts: number; turnover: number; iv: number | null; buildup: "Long build-up" | "Short build-up" | "Short covering" | "Long unwinding" | null; lot: number;
  /** Calendar days from today (India) to expiry; 0 on expiry day. */
  dte: number;
  /** 1 = nearest live expiry of this underlying, 2 = next, … */
  expiryRank: number;
  /** Last listed expiry of its calendar month for this underlying. */
  monthLast: boolean;
  /** Contract-master token (NFO), for the contract chart link; null when the master does not list it. */
  token: string | null;
};
export type ExpiryOption = { expiry: string; contracts: number; underlyings: number; indices: string[] };
export type ScreenResult = {
  asOf: string | null; today: string;
  /** Every contract that matches the filters (not capped). */
  total: number;
  rows: OptRow[]; offset: number; limit: number;
  expiries: ExpiryOption[]; expiredExcluded: number;
  /** Implied volatilities computed for this request (bounded: the shown page, or the filtered set for IV filters/sort). */
  ivComputed: number;
};
export const MAX_PAGE = 500;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date in YYYY-MM-DD (2026-02-29 and 2026-04-31 are rejected, not rolled into the next month). */
export function validIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !ISO.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}
const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);

export function sanitizeOptFilters(f: unknown): OptFilters {
  const x = (f ?? {}) as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, opts: readonly T[]): T | undefined => (opts.includes(v as T) ? (v as T) : undefined);
  const iso = validIsoDate(x.expiry) ? x.expiry : undefined;
  return {
    kind: pick(x.kind, ["all", "index", "stock"] as const),
    opt: pick(x.opt, ["all", "CE", "PE"] as const),
    expiry: iso ?? pick(x.expiry, ["near", "next", "all"] as const),
    moneyness: pick(x.moneyness, ["all", "itm", "atm", "otm"] as const),
    buildup: pick(x.buildup, ["all", "long", "short", "cover", "unwind"] as const),
    underlying: typeof x.underlying === "string" && /^[A-Z0-9&-]{1,30}$/.test(x.underlying.toUpperCase()) ? x.underlying.toUpperCase() : undefined,
    minContracts: num(x.minContracts, 0, 1e9), minOiLots: num(x.minOiLots, 0, 1e9),
    minPremium: num(x.minPremium, 0, 1e7), maxPremium: num(x.maxPremium, 0, 1e7),
    minChgPct: num(x.minChgPct, -100, 1e5), maxChgPct: num(x.maxChgPct, -100, 1e5), minOiChgPct: num(x.minOiChgPct, -100, 1e6),
    minIv: num(x.minIv, 0, 1000), maxIv: num(x.maxIv, 0, 1000),
  };
}

const day = (d: Date | string) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

const BUILDUP = { long: "Long build-up", short: "Short build-up", cover: "Short covering", unwind: "Long unwinding" } as const;

/**
 * Screens the newest F&O session. Every filter and every sort except IV runs in SQL over the whole session,
 * so `total` is exact and paging (`offset`, `limit` ≤ MAX_PAGE) never truncates. IV needs a Black-Scholes
 * inversion per contract: it is computed for the shown page only, or, when an IV filter or the IV sort is
 * used, for the rows that pass every other filter (counted in `ivComputed`).
 */
export async function screenOptions(sql: Sql, f: OptFilters, sort: OptSort = "contracts", dir: "asc" | "desc" = "desc", limit = 300, today: string, offset = 0): Promise<ScreenResult> {
  const lim = Math.min(MAX_PAGE, Math.max(1, Math.floor(limit) || 1));
  const off = Math.min(1_000_000, Math.max(0, Math.floor(offset) || 0));
  const [{ d }] = await sql<{ d: Date | null }[]>`SELECT max(d) AS d FROM fo_contracts`;
  if (!d) return { asOf: null, today, total: 0, rows: [], offset: off, limit: lim, expiries: [], expiredExcluded: 0, ivComputed: 0 };
  const asOf = day(d);
  const [{ n: expiredExcluded }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM fo_contracts WHERE expiry < ${today}::date`;

  // Listed live expiries for the picker, narrowed to the chosen underlying and type when set.
  const kindCond = f.kind === "index" ? sql`AND inst = 'IDO'` : f.kind === "stock" ? sql`AND inst = 'STO'` : sql``;
  const undCond = f.underlying ? sql`AND underlying = ${f.underlying}` : sql``;
  const exp = await sql<{ expiry: Date; contracts: number; underlyings: number; indices: string[] | null }[]>`
    SELECT expiry, count(*)::int AS contracts, count(DISTINCT underlying)::int AS underlyings,
           array_agg(DISTINCT underlying) FILTER (WHERE inst = 'IDO') AS indices
      FROM fo_contracts WHERE expiry >= ${today}::date ${kindCond} ${undCond}
     GROUP BY expiry ORDER BY expiry LIMIT 120`;
  const expiries = exp.map((e) => ({ expiry: day(e.expiry), contracts: e.contracts, underlyings: e.underlyings, indices: (e.indices ?? []).sort() }));

  // Filters on stored columns (applied before the derived columns are computed).
  const base = [sql`c.expiry >= ${today}::date`];
  if (f.kind === "index") base.push(sql`c.inst = 'IDO'`);
  if (f.kind === "stock") base.push(sql`c.inst = 'STO'`);
  if (f.opt === "CE" || f.opt === "PE") base.push(sql`c.opt = ${f.opt}`);
  if (f.underlying) base.push(sql`c.underlying = ${f.underlying}`);
  if (f.minContracts) base.push(sql`c.contracts >= ${f.minContracts}`);
  if (f.minOiLots) base.push(sql`c.oi_qty >= ${f.minOiLots} * c.lot`);
  if (f.minPremium !== undefined) base.push(sql`c.close >= ${f.minPremium}`);
  if (f.maxPremium !== undefined) base.push(sql`c.close <= ${f.maxPremium}`);
  if (f.expiry === "near" || f.expiry === "next") base.push(sql`e.rn = ${f.expiry === "near" ? 1 : 2}`);
  else if (validIsoDate(f.expiry)) base.push(sql`c.expiry = ${f.expiry}::date`);
  const baseWhere = base.reduce((a, b) => sql`${a} AND ${b}`);

  // Filters on derived columns.
  const der = [sql`TRUE`];
  const mon = f.moneyness && f.moneyness !== "all" ? f.moneyness.toUpperCase() : null;
  if (mon) der.push(sql`b.moneyness = ${mon}`);
  if (f.buildup && f.buildup !== "all") der.push(sql`b.buildup = ${BUILDUP[f.buildup]}`);
  if (f.minChgPct !== undefined) der.push(sql`b.chg_pct >= ${f.minChgPct}`);
  if (f.maxChgPct !== undefined) der.push(sql`b.chg_pct <= ${f.maxChgPct}`);
  if (f.minOiChgPct !== undefined) der.push(sql`b.oi_chg_pct >= ${f.minOiChgPct}`);
  const derWhere = der.reduce((a, b) => sql`${a} AND ${b}`);

  const filtered = sql`
    WITH e AS (
      SELECT underlying, expiry, row_number() OVER (PARTITION BY underlying ORDER BY expiry)::int AS rn,
             expiry = max(expiry) OVER (PARTITION BY underlying, date_trunc('month', expiry)) AS month_last
        FROM (SELECT DISTINCT underlying, expiry FROM fo_contracts WHERE expiry >= ${today}::date) x
    ), s AS (
      SELECT underlying, expiry, min(strike_gap) AS step FROM (
        SELECT underlying, expiry, strike - lag(strike) OVER (PARTITION BY underlying, expiry ORDER BY strike) AS strike_gap
          FROM (SELECT DISTINCT underlying, expiry, strike FROM fo_contracts WHERE expiry >= ${today}::date) y) z
       WHERE strike_gap > 0 GROUP BY 1, 2
    ), a AS (
      SELECT c.underlying, c.inst, c.expiry, c.strike, c.opt, c.close, c.prev_close, c.underlying_px, c.oi_qty, c.oi_chg_qty, c.contracts, c.lot,
             e.rn, e.month_last, s.step,
             CASE WHEN c.prev_close <> 0 THEN (c.close / c.prev_close - 1) * 100 END AS chg_pct,
             CASE WHEN c.oi_qty - c.oi_chg_qty > 0 THEN c.oi_chg_qty / (c.oi_qty - c.oi_chg_qty) * 100 END AS oi_chg_pct,
             CASE WHEN c.lot <> 0 THEN c.oi_qty / c.lot ELSE c.oi_qty END AS oi_lots,
             CASE WHEN c.lot <> 0 THEN c.oi_chg_qty / c.lot ELSE c.oi_chg_qty END AS oi_chg_lots,
             c.contracts * c.lot * c.close AS turnover
        FROM fo_contracts c
        JOIN e ON e.underlying = c.underlying AND e.expiry = c.expiry
        LEFT JOIN s ON s.underlying = c.underlying AND s.expiry = c.expiry
       WHERE ${baseWhere}
    ), b AS (
      SELECT a.*,
             CASE WHEN a.underlying_px IS NULL OR a.underlying_px = 0 THEN NULL
                  WHEN abs(a.strike - a.underlying_px) <= coalesce(a.step, a.underlying_px * 0.01) / 2 THEN 'ATM'
                  WHEN (a.opt = 'CE' AND a.strike < a.underlying_px) OR (a.opt = 'PE' AND a.strike > a.underlying_px) THEN 'ITM'
                  ELSE 'OTM' END AS moneyness,
             CASE WHEN a.chg_pct IS NULL OR a.chg_pct = 0 OR a.oi_chg_qty = 0 THEN NULL
                  WHEN a.chg_pct > 0 THEN CASE WHEN a.oi_chg_qty > 0 THEN 'Long build-up' ELSE 'Short covering' END
                  ELSE CASE WHEN a.oi_chg_qty > 0 THEN 'Short build-up' ELSE 'Long unwinding' END END AS buildup
        FROM a
    )
    SELECT * FROM b WHERE ${derWhere}`;

  type Raw = { underlying: string; inst: string; expiry: Date; strike: number; opt: "CE" | "PE"; close: number; underlying_px: number | null; contracts: number; lot: number; rn: number; month_last: boolean; chg_pct: number | null; oi_chg_pct: number | null; oi_lots: number; oi_chg_lots: number; turnover: number; moneyness: OptRow["moneyness"]; buildup: OptRow["buildup"] };
  const toRow = (r: Raw): OptRow => {
    const expiry = day(r.expiry);
    return {
      id: optionContractId("NFO", r.underlying, expiry, r.strike, r.opt),
      underlying: r.underlying, kind: r.inst === "IDO" ? "index" : "stock", expiry, strike: r.strike, opt: r.opt, close: r.close, chgPct: r.chg_pct, spot: r.underlying_px, moneyness: r.moneyness,
      oiLots: r.oi_lots, oiChgLots: r.oi_chg_lots, oiChgPct: r.oi_chg_pct,
      contracts: r.contracts, turnover: r.turnover, iv: null, buildup: r.buildup, lot: r.lot,
      dte: daysBetween(today, expiry), expiryRank: r.rn, monthLast: r.month_last, token: null,
    };
  };
  // Contract-master tokens for the shown rows only (chart links); bhavcopy contracts the master lacks stay null.
  const withTokens = async (rows: OptRow[]) => {
    if (!rows.length) return rows;
    const found = await sql<{ underlying: string; e: string; k: number; o: string; token: string }[]>`
      SELECT DISTINCT ON (underlying, expiry, strike, option_type) underlying, to_char(expiry, 'YYYY-MM-DD') AS e, strike::float8 AS k, option_type AS o, token
        FROM derivative_contracts
       WHERE exchange = 'NFO' AND instrument_type IN ('OPTIDX', 'OPTSTK')
         AND (underlying, expiry, strike, option_type) IN (
           SELECT * FROM unnest(${rows.map((r) => r.underlying)}::text[], ${rows.map((r) => r.expiry)}::date[], ${rows.map((r) => r.strike)}::numeric[], ${rows.map((r) => r.opt)}::text[]))
       ORDER BY underlying, expiry, strike, option_type, token`;
    const m = new Map(found.map((t) => [`${t.underlying}|${t.e}|${Number(t.k)}|${t.o}`, t.token]));
    for (const r of rows) r.token = m.get(`${r.underlying}|${r.expiry}|${r.strike}|${r.opt}`) ?? null;
    return rows;
  };
  const at = new Date(`${asOf}T15:30:00+05:30`);
  let ivComputed = 0;
  const ivOf = (r: OptRow) => {
    if (!r.spot || !(r.close > 0)) return null;
    ivComputed++;
    const v = impliedVol(r.close, { S: r.spot, K: r.strike, T: yearsToExpiry(r.expiry, at), r: RISK_FREE_RATE, right: r.opt });
    return Number.isFinite(v) ? v * 100 : null;
  };
  // Stable, distinguishable order on ties: the contract identity.
  const ident = (a: OptRow, b: OptRow) => (a.underlying < b.underlying ? -1 : a.underlying > b.underlying ? 1 : a.expiry < b.expiry ? -1 : a.expiry > b.expiry ? 1 : a.strike - b.strike || (a.opt < b.opt ? -1 : a.opt > b.opt ? 1 : 0));

  const needIv = f.minIv !== undefined || f.maxIv !== undefined || sort === "iv";
  if (!needIv) {
    const col = { contracts: "contracts", oi: "oi_lots", oiChg: "oi_chg_lots", oiChgPct: "oi_chg_pct", chgPct: "chg_pct", turnover: "turnover", expiry: "expiry" }[sort as Exclude<OptSort, "iv">] ?? "contracts";
    const order = dir === "asc" ? sql`ASC` : sql`DESC`;
    const [{ total }] = await sql<{ total: number }[]>`SELECT count(*)::int AS total FROM (${filtered}) q`;
    const page = await sql<Raw[]>`SELECT * FROM (${filtered}) q ORDER BY ${sql(col)} ${order} NULLS LAST, underlying, expiry, strike, opt LIMIT ${lim} OFFSET ${off}`;
    const rows = page.map(toRow);
    for (const r of rows) r.iv = ivOf(r);
    await withTokens(rows);
    return { asOf, today, total, rows, offset: off, limit: lim, expiries, expiredExcluded, ivComputed };
  }
  // IV filter or sort: every row that passed the SQL filters, then IV in memory (no row cap).
  let out = (await sql<Raw[]>`${filtered}`).map(toRow);
  for (const r of out) r.iv = ivOf(r);
  out = out.filter((r) => (f.minIv === undefined || (r.iv !== null && r.iv >= f.minIv)) && (f.maxIv === undefined || (r.iv !== null && r.iv <= f.maxIv)));
  const key: Record<OptSort, (r: OptRow) => number | null> = {
    contracts: (r) => r.contracts, oi: (r) => r.oiLots, oiChg: (r) => r.oiChgLots, oiChgPct: (r) => r.oiChgPct, chgPct: (r) => r.chgPct, iv: (r) => r.iv, turnover: (r) => r.turnover,
    expiry: (r) => r.dte,
  };
  const k = key[sort] ?? key.contracts;
  out.sort((a, b) => {
    const x = k(a), y = k(b);
    if (x === null && y === null) return ident(a, b);
    if (x === null) return 1;
    if (y === null) return -1;
    return (dir === "asc" ? x - y : y - x) || ident(a, b);
  });
  return { asOf, today, total: out.length, rows: await withTokens(out.slice(off, off + lim)), offset: off, limit: lim, expiries, expiredExcluded, ivComputed };
}
