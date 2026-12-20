// Pure parser for NSE's daily "PR" bundle (archives/equities/bhavcopy/pr/PRddmmyy.zip), a public end-of-day file set.
// We use four of its files, keyed by symbol, for the equity series we already ingest (EQ, BE, BZ, SM, ST):
//   pd<ddmmyyyy>.csv    previous close, traded value (turnover), trades, NSE's 52-week high and low and the
//                       corporate-action indicator (CORP_IND: XB ex-bonus, XD ex-dividend, XR ex-rights, ...).
//                       NSE does not adjust the previous close on an ex-date: a 1:1 bonus shows as a ~50% fall;
//   mcap<ddmmyyyy>.csv  market capitalisation (rupees) = issue size × close;
//   bh<ddmmyyyy>.csv    securities that hit their price band (circuit) during the session, H or L;
//   etf<ddmmyyyy>.csv   the exchange-traded funds (also listed in pd), so ETFs can be told apart from company shares.
// Nothing is estimated: a field the bundle does not carry stays null. Unit tested.
import { parseCsv } from "../csv.ts";
import { EQUITY_SERIES } from "../eod-parse.ts";

export type EquityDayStat = {
  symbol: string;
  series: string;
  d: string;
  prev_close: number | null;
  turnover: number | null;
  trades: number | null;
  high52: number | null;
  low52: number | null;
  mcap: number | null;
  band_hit: "U" | "L" | null;
  is_etf: boolean;
  corp_ind: string | null;
};

/** Corporate-action indicators that do not change the share count: the session's price change stays comparable. */
export const PRICE_NEUTRAL_CORP_IND = ["XD", "XI"] as const;
export function priceComparable(corpInd: string | null | undefined): boolean {
  return !corpInd || (PRICE_NEUTRAL_CORP_IND as readonly string[]).includes(corpInd);
}

const num = (v: string | undefined): number | null => {
  const t = v?.trim();
  if (!t || t === "-") return null;
  const n = Number(t.replaceAll(",", ""));
  return Number.isFinite(n) ? n : null;
};
const pos = (v: string | undefined) => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

/** PRddmmyy.zip for an ISO date. */
export function nsePrUrl(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `https://nsearchives.nseindia.com/archives/equities/bhavcopy/pr/PR${d}${m}${y.slice(2)}.zip`;
}

/** Picks the bundle's member file whose name starts with `prefix` followed by the date (ddmmyyyy). */
export function prMember(files: Record<string, Uint8Array>, prefix: "pd" | "mcap" | "bh" | "etf", iso: string): Uint8Array | null {
  const [y, m, d] = iso.split("-");
  const want = `${prefix}${d}${m}${y}.csv`;
  const key = Object.keys(files).find((k) => k.split("/").pop()?.toLowerCase() === want);
  return key ? files[key] : null;
}

// EQ is the normal rolling-settlement series; when a symbol appears in two series the earlier one here wins.
const SERIES_RANK = ["EQ", "BE", "BZ", "SM", "ST"];

/** Joins pd, mcap, bh and etf into one row per symbol. `pd` is required; the others only add fields. */
export function parsePrBundle(iso: string, pd: string, mcap?: string | null, bh?: string | null, etf?: string | null): EquityDayStat[] {
  const by = new Map<string, EquityDayStat>();
  for (const r of parseCsv(pd)) {
    // MKT = N is the normal market; Y rows are indices, G and others are not equities.
    if (r.MKT?.trim() !== "N") continue;
    const series = r.SERIES?.trim() ?? "";
    const symbol = r.SYMBOL?.trim();
    if (!symbol || !EQUITY_SERIES.has(series)) continue;
    const prev = by.get(symbol);
    if (prev && SERIES_RANK.indexOf(prev.series) <= SERIES_RANK.indexOf(series)) continue;
    by.set(symbol, {
      symbol, series, d: iso,
      prev_close: pos(r.PREV_CL_PR), turnover: num(r.NET_TRDVAL), trades: num(r.TRADES),
      high52: pos(r.HI_52_WK), low52: pos(r.LO_52_WK), mcap: null, band_hit: null, is_etf: false,
      corp_ind: r.CORP_IND?.trim() || null,
    });
  }
  if (mcap) {
    for (const r of parseCsv(mcap)) {
      const row = by.get(r.Symbol?.trim() ?? "");
      if (row && r.Series?.trim() === row.series) row.mcap = pos(r["Market Cap(Rs.)"]);
    }
  }
  if (bh) {
    for (const r of parseCsv(bh)) {
      const row = by.get(r.SYMBOL?.trim() ?? "");
      const hl = r["HIGH/LOW"]?.trim();
      if (row && r.SERIES?.trim() === row.series && (hl === "H" || hl === "L")) row.band_hit = hl === "H" ? "U" : "L";
    }
  }
  if (etf) {
    for (const r of parseCsv(etf)) {
      const row = by.get(r.SYMBOL?.trim() ?? "");
      if (row && r.SERIES?.trim() === row.series) row.is_etf = true;
    }
  }
  return [...by.values()];
}
