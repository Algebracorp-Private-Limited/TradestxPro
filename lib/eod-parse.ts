// Pure parsers for NSE end-of-day files. Unit tested.
import { parseCsv } from "./csv.ts";

export type EodBar = { series: string; d: string; o: number; h: number; l: number; c: number; v: number };
export type IndexMeta = { key: string; name: string; close: number; change_pct: number | null; pe: number | null; pb: number | null; div_yield: number | null };

const num = (v: string | undefined): number | null => {
  if (v === undefined) return null;
  const t = v.trim();
  if (t === "" || t === "-") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

export const indexSeries = (key: string) => `NSEIDX:${key}`;
export const equitySeries = (symbol: string) => `NSE:${symbol}`;

/** ind_close_all_DDMMYYYY.csv */
export function parseIndexFile(text: string, isoDate: string): { bars: EodBar[]; meta: IndexMeta[] } {
  const bars: EodBar[] = [];
  const meta: IndexMeta[] = [];
  for (const r of parseCsv(text)) {
    const name = r["Index Name"]?.trim();
    const c = num(r["Closing Index Value"]);
    if (!name || c === null || c <= 0) continue;
    const o = num(r["Open Index Value"]) ?? c;
    const h = num(r["High Index Value"]) ?? Math.max(o, c);
    const l = num(r["Low Index Value"]) ?? Math.min(o, c);
    const key = name.toUpperCase();
    bars.push({
      series: indexSeries(key), d: isoDate,
      // NSE reports 0/blank OHLC for some indices; fall back to close so bars stay valid.
      o: o > 0 ? o : c, h: h > 0 ? Math.max(h, c) : c, l: l > 0 ? Math.min(l, c) : c, c,
      v: num(r["Volume"]) ?? 0,
    });
    meta.push({ key, name, close: c, change_pct: num(r["Change(%)"]), pe: num(r["P/E"]), pb: num(r["P/B"]), div_yield: num(r["Div Yield"]) });
  }
  return { bars, meta };
}

export const EQUITY_SERIES = new Set(["EQ", "BE", "BZ", "SM", "ST"]);

/** BhavCopy_NSE_CM_0_0_0_YYYYMMDD_F_0000.csv (UDiFF format). */
export function parseEquityBhavcopy(text: string): EodBar[] {
  const out: EodBar[] = [];
  for (const r of parseCsv(text)) {
    if (r.FinInstrmTp !== "STK" || !EQUITY_SERIES.has(r.SctySrs)) continue;
    const symbol = r.TckrSymb?.trim();
    const c = num(r.ClsPric);
    const o = num(r.OpnPric);
    const h = num(r.HghPric);
    const l = num(r.LwPric);
    const d = r.TradDt?.trim();
    if (!symbol || !d || c === null || o === null || h === null || l === null || c <= 0) continue;
    out.push({ series: equitySeries(symbol), d, o, h, l, c, v: num(r.TtlTradgVol) ?? 0 });
  }
  return out;
}

export function nseIndexUrl(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `https://nsearchives.nseindia.com/content/indices/ind_close_all_${d}${m}${y}.csv`;
}

export function nseEquityUrl(iso: string): string {
  return `https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${iso.replaceAll("-", "")}_F_0000.csv.zip`;
}

/** Weekdays (Mon–Fri) from `from` back `days` calendar days, newest first. */
export function recentWeekdays(fromIso: string, days: number): string[] {
  const out: string[] = [];
  const base = new Date(fromIso + "T00:00:00Z");
  for (let i = 0; i < days; i++) {
    const d = new Date(base.getTime() - i * 86400_000);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export type FoAgg = {
  underlying: string;
  inst: "IDF" | "IDO" | "STF" | "STO";
  contracts: number;
  ce_contracts: number;
  pe_contracts: number;
  oi_qty: number;
  ce_oi_qty: number;
  pe_oi_qty: number;
  premium_turnover: number;
  notional_turnover: number;
};

/** BhavCopy_NSE_FO_0_0_0_YYYYMMDD_F_0000.csv → per-underlying activity (contracts traded, OI, turnover). */
export function parseFoBhavcopy(text: string): FoAgg[] {
  const by = new Map<string, FoAgg>();
  for (const r of parseCsv(text)) {
    const inst = r.FinInstrmTp as FoAgg["inst"];
    if (!["IDF", "IDO", "STF", "STO"].includes(inst)) continue;
    const u = r.TckrSymb?.trim();
    if (!u) continue;
    const key = `${u}|${inst}`;
    let a = by.get(key);
    if (!a) by.set(key, (a = { underlying: u, inst, contracts: 0, ce_contracts: 0, pe_contracts: 0, oi_qty: 0, ce_oi_qty: 0, pe_oi_qty: 0, premium_turnover: 0, notional_turnover: 0 }));
    const contracts = num(r.TtlTradgVol) ?? 0;
    const oi = num(r.OpnIntrst) ?? 0;
    const lot = num(r.NewBrdLotQty) ?? 0;
    const px = num(r.ClsPric) ?? 0;
    a.contracts += contracts;
    a.oi_qty += oi;
    a.notional_turnover += num(r.TtlTrfVal) ?? 0;
    a.premium_turnover += contracts * lot * px;
    if (r.OptnTp === "CE") {
      a.ce_contracts += contracts;
      a.ce_oi_qty += oi;
    } else if (r.OptnTp === "PE") {
      a.pe_contracts += contracts;
      a.pe_oi_qty += oi;
    }
  }
  return [...by.values()];
}

export type FoContract = {
  underlying: string; inst: "IDO" | "STO"; expiry: string; strike: number; opt: "CE" | "PE";
  close: number; prev_close: number | null; underlying_px: number | null; oi_qty: number; oi_chg_qty: number;
  contracts: number; lot: number;
};

/** Option contracts from the F&O bhavcopy that traded or carry open interest. */
export function parseFoContracts(text: string): FoContract[] {
  const out: FoContract[] = [];
  for (const r of parseCsv(text)) {
    const inst = r.FinInstrmTp as "IDO" | "STO";
    if (inst !== "IDO" && inst !== "STO") continue;
    const opt = r.OptnTp === "CE" || r.OptnTp === "PE" ? r.OptnTp : null;
    const underlying = r.TckrSymb?.trim();
    const expiry = r.XpryDt?.trim();
    const strike = num(r.StrkPric);
    if (!opt || !underlying || !expiry || strike === null) continue;
    const contracts = num(r.TtlTradgVol) ?? 0;
    const oi = num(r.OpnIntrst) ?? 0;
    if (!contracts && !oi) continue;
    out.push({
      underlying, inst, expiry: expiry.slice(0, 10), strike, opt,
      close: num(r.ClsPric) ?? num(r.LastPric) ?? 0, prev_close: num(r.PrvsClsgPric), underlying_px: num(r.UndrlygPric),
      oi_qty: oi, oi_chg_qty: num(r.ChngInOpnIntrst) ?? 0, contracts, lot: num(r.NewBrdLotQty) ?? 0,
    });
  }
  return out;
}

/**
 * One row per contract identity (underlying, expiry, strike, type), the fo_contracts primary key. A source
 * collision is reported, never silently dropped; the first row is kept (the real files have none).
 */
export function dedupeFoContracts(rows: FoContract[]): { rows: FoContract[]; collisions: string[] } {
  const seen = new Set<string>(), out: FoContract[] = [], collisions: string[] = [];
  for (const r of rows) {
    const k = `${r.underlying}|${r.expiry}|${r.strike}|${r.opt}`;
    if (seen.has(k)) { collisions.push(k); continue; }
    seen.add(k); out.push(r);
  }
  return { rows: out, collisions };
}

export type FoFuture = {
  underlying: string; inst: "IDF" | "STF"; expiry: string; close: number; prev_close: number | null; settle: number | null; underlying_px: number | null;
  oi_qty: number; oi_chg_qty: number; contracts: number; lot: number;
};

/** Futures contracts (index and stock) from the F&O bhavcopy that traded or carry open interest. */
export function parseFoFutures(text: string): FoFuture[] {
  const out: FoFuture[] = [];
  for (const r of parseCsv(text)) {
    const inst = r.FinInstrmTp as "IDF" | "STF";
    if (inst !== "IDF" && inst !== "STF") continue;
    const underlying = r.TckrSymb?.trim();
    const expiry = r.XpryDt?.trim();
    const close = num(r.ClsPric) ?? num(r.LastPric);
    if (!underlying || !expiry || close === null || !(close > 0)) continue;
    const contracts = num(r.TtlTradgVol) ?? 0;
    const oi = num(r.OpnIntrst) ?? 0;
    if (!contracts && !oi) continue;
    out.push({
      underlying, inst, expiry: expiry.slice(0, 10), close, prev_close: num(r.PrvsClsgPric), settle: num(r.SttlmPric), underlying_px: num(r.UndrlygPric),
      oi_qty: oi, oi_chg_qty: num(r.ChngInOpnIntrst) ?? 0, contracts, lot: num(r.NewBrdLotQty) ?? 0,
    });
  }
  return out;
}

export function nseFoUrl(iso: string): string {
  return `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${iso.replaceAll("-", "")}_F_0000.csv.zip`;
}

/** DATA-003/004: one session's observed per-contract rows for the history tables (migration 021). */
export type FoOptionHistoryRow = FoContract & { open: number | null; high: number | null; low: number | null; settle: number | null; turnover: number | null };
export type FoFutureHistoryRow = FoFuture & { open: number | null; high: number | null; low: number | null; turnover: number | null };

/**
 * Options and futures with their session OHLC, settlement and turnover, as published in the F&O bhavcopy. Rows that
 * neither traded nor carry open interest are skipped (as for the screener tables). A row whose high is below its low,
 * or whose close is outside its range, keeps its close but drops the range (never a repaired or invented bar).
 */
export function parseFoHistory(text: string): { options: FoOptionHistoryRow[]; futures: FoFutureHistoryRow[] } {
  const range = (r: Record<string, string>, close: number) => {
    const open = num(r.OpnPric), high = num(r.HghPric), low = num(r.LwPric);
    const ok = open !== null && high !== null && low !== null && open > 0 && high >= low && low > 0 && close >= low - 1e-9 && close <= high + 1e-9 && open >= low - 1e-9 && open <= high + 1e-9;
    return ok ? { open, high, low } : { open: null, high: null, low: null };
  };
  const options: FoOptionHistoryRow[] = [];
  const futures: FoFutureHistoryRow[] = [];
  const seenO = new Set<string>(), seenF = new Set<string>();
  for (const r of parseCsv(text)) {
    const inst = r.FinInstrmTp;
    const underlying = r.TckrSymb?.trim();
    const expiry = r.XpryDt?.trim()?.slice(0, 10);
    if (!underlying || !expiry) continue;
    const contracts = num(r.TtlTradgVol) ?? 0;
    const oi = num(r.OpnIntrst) ?? 0;
    if (!contracts && !oi) continue;
    const common = { prev_close: num(r.PrvsClsgPric), underlying_px: num(r.UndrlygPric), oi_qty: oi, oi_chg_qty: num(r.ChngInOpnIntrst) ?? 0, contracts, lot: num(r.NewBrdLotQty) ?? 0, turnover: num(r.TtlTrfVal), settle: num(r.SttlmPric) };
    if (inst === "IDO" || inst === "STO") {
      const opt = r.OptnTp === "CE" || r.OptnTp === "PE" ? r.OptnTp : null;
      const strike = num(r.StrkPric);
      const close = num(r.ClsPric) ?? num(r.LastPric);
      if (!opt || strike === null || close === null || close < 0) continue;
      const key = `${underlying}|${expiry}|${strike}|${opt}`;
      if (seenO.has(key)) continue;
      seenO.add(key);
      options.push({ underlying, inst, expiry, strike, opt, close, ...common, ...range(r, close) });
    } else if (inst === "IDF" || inst === "STF") {
      const close = num(r.ClsPric) ?? num(r.LastPric);
      if (close === null || !(close > 0)) continue;
      const key = `${underlying}|${expiry}`;
      if (seenF.has(key)) continue;
      seenF.add(key);
      futures.push({ underlying, inst, expiry, close, ...common, ...range(r, close) });
    }
  }
  return { options, futures };
}

/** History kept: three years of calendar days (about 780 sessions), loaded from NSE's archives. */
export const BACKFILL_DAYS = 1096;
/** The recent window the screener, breadth and agents rely on; it is always loaded first and gates the snapshot. */
export const RECENT_DAYS = 420;
/** Older sessions (beyond RECENT_DAYS) loaded per run, so a long backfill spreads over nights and never crowds out the new session. */
export const OLD_DAYS_PER_RUN = 15;

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}

/**
 * Which sessions to load this run, newest first: every missing day of the recent window (the screener, breadth and
 * agents need it whole), then at most OLD_DAYS_PER_RUN older days, so the three-year history fills over nights.
 */
export function planEodDays(candidates: readonly string[], done: ReadonlySet<string>): { missing: string[]; recentTodo: string[]; todo: string[] } {
  const newest = candidates[0];
  const missing = candidates.filter((d) => !done.has(d));
  const isRecent = (d: string) => daysBetween(d, newest) < RECENT_DAYS;
  const recentTodo = missing.filter(isRecent);
  return { missing, recentTodo, todo: [...recentTodo, ...missing.filter((d) => !isRecent(d)).slice(0, OLD_DAYS_PER_RUN)] };
}
