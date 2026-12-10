/**
 * XInterest data (B.24): reads the NSE F&O bhavcopy tables already loaded by the EOD job.
 * - `fo_activity`: per underlying, per session, per instrument class (IDF/STF futures, IDO/STO options) totals.
 * - `fo_contracts`: the latest session's per-contract option chain (strike-level OI and OI change).
 * Nothing here is intraday or per-contract history; those need a recorded feed (capability matrix: D/R).
 */
import type postgres from "postgres";
import { UNDERLYING_INDEX } from "../options/underlyings.ts";

type Sql = postgres.Sql;

export type OiDay = { d: string; futOi: number; futContracts: number; ceOi: number; peOi: number; ceContracts: number; peContracts: number };
export type OiStrike = { strike: number; ceOi: number; peOi: number; ceChg: number; peChg: number; ceContracts: number; peContracts: number };
export type OiChain = { d: string; expiry: string; underlyingPx: number | null; strikes: OiStrike[] };
export type OiData =
  | { status: "ok"; underlying: string; days: OiDay[]; chains: OiChain[]; source: string }
  | { status: "unavailable"; reason: string };

const INDEX_UNDERLYING: Record<string, string> = Object.fromEntries(Object.entries(UNDERLYING_INDEX).map(([u, idx]) => [idx, u]));
const iso = (d: Date | string) => (typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10));

/** F&O underlying for a chart symbol (NSE:<stock> or NSEIDX:/BSEIDX:<index>), or null. */
export function underlyingOf(symbol: string): string | null {
  const [prefix, ...rest] = symbol.split(":");
  const code = rest.join(":").trim().toUpperCase();
  if (!code || code.length > 40) return null;
  if (prefix === "NSE") return /^[A-Z0-9&_-]+$/.test(code) ? code : null;
  if (prefix === "NSEIDX" || prefix === "BSEIDX") return INDEX_UNDERLYING[code] ?? null;
  return null;
}

export async function readOiData(sql: Sql, symbol: string, maxDays = 500, maxExpiries = 4): Promise<OiData> {
  const u = underlyingOf(symbol);
  if (!u) return { status: "unavailable", reason: "Open interest is available for NSE F&O underlyings (stocks and NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, NIFTYNXT50) only." };
  const rows = await sql<{ d: Date; inst: string; contracts: string; ce_contracts: string; pe_contracts: string; oi_qty: string; ce_oi_qty: string; pe_oi_qty: string }[]>`
    SELECT d, inst, contracts, ce_contracts, pe_contracts, oi_qty, ce_oi_qty, pe_oi_qty FROM fo_activity
     WHERE underlying = ${u} AND d >= (SELECT coalesce(max(d), now()::date) FROM fo_activity WHERE underlying = ${u}) - ${Math.ceil(maxDays * 1.5)}::int
     ORDER BY d`;
  if (!rows.length) return { status: "unavailable", reason: `${u} has no F&O sessions loaded (not an F&O underlying, or the F&O bhavcopy has not been loaded yet).` };
  const byDay = new Map<string, OiDay>();
  for (const r of rows) {
    const d = iso(r.d);
    const x = byDay.get(d) ?? { d, futOi: 0, futContracts: 0, ceOi: 0, peOi: 0, ceContracts: 0, peContracts: 0 };
    if (r.inst === "IDF" || r.inst === "STF") { x.futOi += Number(r.oi_qty); x.futContracts += Number(r.contracts); }
    if (r.inst === "IDO" || r.inst === "STO") { x.ceOi += Number(r.ce_oi_qty); x.peOi += Number(r.pe_oi_qty); x.ceContracts += Number(r.ce_contracts); x.peContracts += Number(r.pe_contracts); }
    byDay.set(d, x);
  }
  const days = [...byDay.values()].slice(-maxDays);
  const cr = await sql<{ d: Date; expiry: Date; strike: number; opt: string; underlying_px: number | null; oi_qty: number; oi_chg_qty: number; contracts: number }[]>`
    SELECT d, expiry, strike, opt, underlying_px, oi_qty, oi_chg_qty, contracts FROM fo_contracts
     WHERE underlying = ${u} AND opt IN ('CE', 'PE') AND expiry >= d ORDER BY expiry, strike`;
  const expiries = [...new Set(cr.map((r) => iso(r.expiry)))].slice(0, maxExpiries);
  const chains: OiChain[] = expiries.map((e) => {
    const list = cr.filter((r) => iso(r.expiry) === e);
    const m = new Map<number, OiStrike>();
    for (const r of list) {
      const k = Number(r.strike);
      const s = m.get(k) ?? { strike: k, ceOi: 0, peOi: 0, ceChg: 0, peChg: 0, ceContracts: 0, peContracts: 0 };
      if (r.opt === "CE") { s.ceOi += Number(r.oi_qty); s.ceChg += Number(r.oi_chg_qty); s.ceContracts += Number(r.contracts); }
      else { s.peOi += Number(r.oi_qty); s.peChg += Number(r.oi_chg_qty); s.peContracts += Number(r.contracts); }
      m.set(k, s);
    }
    const px = list.find((r) => r.underlying_px !== null)?.underlying_px;
    return { d: iso(list[0].d), expiry: e, underlyingPx: px === undefined || px === null ? null : Number(px), strikes: [...m.values()].sort((a, b) => a.strike - b.strike) };
  });
  return { status: "ok", underlying: u, days, chains, source: "NSE F&O bhavcopy (end of day, per underlying; latest-session option chain)" };
}
