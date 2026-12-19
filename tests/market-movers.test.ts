// WP2 (MKT-05 Market Movers, MKT-09 Equity Market Watch). The SQL is compared with a direct in-memory evaluation of
// the documented rules over a generated SYNTHETIC session (made-up symbols SYN00..., prices, volumes and OI; never
// market data). The NSE PR bundle parser is tested on small hand-written fixtures in NSE's column layout.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freshDb, makeUser, noDbReason, scratchDb } from "./helpers/test-db.ts";
import { nsePrUrl, parsePrBundle, prMember, priceComparable } from "../lib/market/nse-pr.ts";
import { DAY_STATS_CA_KEEP_DAYS, DAY_STATS_KEEP_DAYS, atrRatio, storeAtrRatios, storeDayStats } from "../lib/market/day-stats.ts";
import {
  MAX_PAGE, MIN_BARS_52W, MOVER_CATEGORIES, UNUSUAL_MIN_VOLUME, UNUSUAL_REL_VOL, VOL_CONTRACTION, VOL_EXPANSION,
  availability, categoryUnavailable, queryEquities, sanitizeEquityFilters, type MoverCategoryId,
} from "../lib/market/equities.ts";
import { priceOiPattern } from "../lib/intelligence/futures/analyze.ts";
import { PRESETS } from "../lib/screener.ts";

const PD = `MKT,SERIES,SYMBOL,SECURITY,PREV_CL_PR,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,CLOSE_PRICE,NET_TRDVAL,NET_TRDQTY,IND_SEC,CORP_IND,TRADES,HI_52_WK,LO_52_WK
Y, , ,Nifty 50,     25660.25,     25709.60,     25819.60,     25543.30,     25728.55,1514046616252.51,6977494611,Y, ,39080314,     26373.20,     22179.90
N,EQ,SYNA,SYN A LTD,      100.00,      101.00,      103.00,       99.00,      102.00,               5000000.50,49000,Y, ,1200,      150.00,       80.00
N,BE,SYNA,SYN A LTD,       99.00,       99.00,       99.00,       99.00,       99.00,                   990.00,10,N, ,1,      150.00,       80.00
N,BE,SYNB,SYN B LTD,       50.00,       26.00,       27.00,       25.00,       26.00,                 26000.00,1000,N,XB,10,       60.00,       25.00
N,EQ,SYNETF,SYN NIFTY ETF,       10.00,       10.10,       10.20,       10.00,       10.10,                101000.00,10000,N, ,50,       11.00,        9.00
N,GS,SYNGS,SYN GOVT SEC,      100.00,      100.00,      100.00,      100.00,      100.00,                 10000.00,100,N, ,1,      101.00,       99.00
N,SM,SYNC,SYN C LTD,        0.00,       20.00,       22.00,       20.00,       22.00,                 22000.00,1000,N,XD,5,       -,       -
`;
const MCAP = `Trade Date,Symbol,Series,Security Name,Category,Last Trade Date,Face Value(Rs.),Issue Size,Close Price/Paid up value(Rs.),Market Cap(Rs.)
18 DEC 2026,SYNA,EQ,SYN A LTD                ,Listed    ,18 DEC 2026,               5.00,          1000000,            102.00,     102000000.00
18 DEC 2026,SYNA,BE,SYN A LTD                ,Listed    ,18 DEC 2026,               5.00,          1000000,             99.00,      99000000.00
18 DEC 2026,SYNB,BE,SYN B LTD                ,Listed    ,18 DEC 2026,               5.00,          2000000,             26.00,      52000000.00
`;
const BH = `SYMBOL,SERIES,SECURITY,HIGH/LOW
SYNC,SM,SYN C LTD,H
SYNB,EQ,SYN B LTD,L
`;
const ETF = `MARKET,SERIES,SYMBOL,SECURITY,PREVIOUS CLOSE PRICE,OPEN PRICE,HIGH PRICE,LOW PRICE,CLOSE PRICE,NET TRADED VALUE,NET TRADED QTY,TRADES,52 WEEK HIGH,52 WEEK LOW,UNDERLYING
N,EQ,SYNETF,SYN NIFTY ETF,       10.00,       10.10,       10.20,       10.00,       10.10,                   101000.00,10000,50,       11.00,        9.00,NIFTY 50
`;

test("PR bundle: normal-market equities only, EQ preferred, fields and flags joined by symbol and series", () => {
  const rows = parsePrBundle("2026-12-18", PD, MCAP, BH, ETF);
  const by = new Map(rows.map((r) => [r.symbol, r]));
  assert.deepEqual([...by.keys()].sort(), ["SYNA", "SYNB", "SYNC", "SYNETF"], "index (Y) and GS rows are not equities");
  const a = by.get("SYNA")!;
  assert.equal(a.series, "EQ", "EQ wins over BE for the same symbol");
  assert.equal(a.prev_close, 100);
  assert.equal(a.turnover, 5000000.5);
  assert.equal(a.trades, 1200);
  assert.equal(a.high52, 150);
  assert.equal(a.low52, 80);
  assert.equal(a.mcap, 102000000, "market cap of the EQ series, not the BE one");
  assert.equal(a.corp_ind, null);
  assert.equal(a.is_etf, false);
  const b = by.get("SYNB")!;
  assert.equal(b.corp_ind, "XB");
  assert.equal(b.band_hit, null, "a band hit in another series is not applied");
  const c = by.get("SYNC")!;
  assert.equal(c.prev_close, null, "zero previous close is unavailable, not zero");
  assert.equal(c.high52, null, "'-' is unavailable");
  assert.equal(c.band_hit, "U");
  assert.equal(c.mcap, null, "no market cap row: null, never estimated");
  assert.equal(by.get("SYNETF")!.is_etf, true);
  assert.equal(parsePrBundle("2026-12-18", PD).find((r) => r.symbol === "SYNA")!.mcap, null, "optional files may be missing");
});

test("PR bundle: URL and member file names follow NSE's date formats", () => {
  assert.equal(nsePrUrl("2026-12-18"), "https://nsearchives.nseindia.com/archives/equities/bhavcopy/pr/PR181226.zip");
  const files = { "pd18122026.csv": new Uint8Array([1]), "Pd17122026.csv": new Uint8Array([2]), "mcap18122026.csv": new Uint8Array([3]) };
  assert.deepEqual(prMember(files, "pd", "2026-12-18"), new Uint8Array([1]));
  assert.deepEqual(prMember(files, "mcap", "2026-12-18"), new Uint8Array([3]));
  assert.equal(prMember(files, "bh", "2026-12-18"), null);
  assert.equal(prMember(files, "pd", "2026-12-19"), null, "a file for another date is never used");
});

test("corporate actions: only dividend and interest leave the price change comparable", () => {
  assert.equal(priceComparable(null), true);
  assert.equal(priceComparable("XD"), true);
  assert.equal(priceComparable("XI"), true);
  for (const c of ["XB", "XS", "XR", "XO"]) assert.equal(priceComparable(c), false, c);
});

test("ATR ratio: last ATR over the mean of the previous 50; null without enough finite values", () => {
  const atr = [...Array(50).fill(2), 3];
  assert.equal(atrRatio(atr), 1.5);
  assert.equal(atrRatio(atr.slice(1)), null, "needs 51 values");
  assert.equal(atrRatio([NaN, ...atr]), 1.5, "only the window is read");
  assert.equal(atrRatio([...Array(49).fill(2), NaN, 3]), null);
  assert.equal(atrRatio([...Array(50).fill(0), 1]), null, "zero average");
});

test("mover categories: 24 distinct, each with a stated rule; unavailable ones say why", () => {
  assert.equal(MOVER_CATEGORIES.length, 24);
  assert.equal(new Set(MOVER_CATEGORIES.map((c) => c.id)).size, 24);
  for (const c of MOVER_CATEGORIES) assert.ok(c.rule.length > 20, c.id);
  const none = { stats: false, futures: false }, all = { stats: true, futures: true };
  const off = (a: typeof all) => MOVER_CATEGORIES.filter((c) => categoryUnavailable(c, a)).map((c) => c.id);
  assert.deepEqual(off(all), ["ath", "atl", "intraday_breakout", "intraday_breakdown"], "no intraday bars or full adjusted history");
  assert.deepEqual(off(none).sort(), ["ath", "atl", "intraday_breakout", "intraday_breakdown", "long_buildup", "long_unwinding", "lower_circuit", "short_buildup", "short_covering", "turnover", "upper_circuit", "vol_contraction", "vol_expansion"].sort());
  assert.match(categoryUnavailable(MOVER_CATEGORIES.find((c) => c.id === "turnover")!, none)!, /migration 015/);
  assert.match(categoryUnavailable(MOVER_CATEGORIES.find((c) => c.id === "long_buildup")!, none)!, /migration 004/);
  const v = PRESETS.find((p) => p.id === "volume")!.filters;
  assert.equal(UNUSUAL_REL_VOL, v.relVolMin, "unusual volume uses the stock screener's thresholds");
  assert.equal(UNUSUAL_MIN_VOLUME, v.volumeMin);
});

test("filters are whitelisted and clamped", () => {
  assert.deepEqual(sanitizeEquityFilters({ q: "  infy ", index: "nifty 50", fno: "maybe", etf: "only", priceMin: "-5", mcapMinCr: "1e20", watchlistId: "2.5", junk: 1 }),
    { q: "infy", index: "NIFTY 50", etf: "only", priceMin: 0, mcapMinCr: 1e8 });
  assert.deepEqual(sanitizeEquityFilters(null), {});
  assert.deepEqual(sanitizeEquityFilters({ fno: "non_fno", watchlistId: 3, volumeMin: "" }), { fno: "non_fno", watchlistId: 3 });
});

// ---------- database: SQL vs direct evaluation over a synthetic session ----------

const D1 = "2026-12-18", D0 = "2026-12-17";
type Sym = {
  symbol: string; close: number; volume: number; rel_vol: number | null; macd_hist: number | null; macd_hist_prev: number | null; bars: number;
  high52s: number; low52s: number; fno: boolean; o: number; h: number; l: number; prev: { c: number; h: number; l: number } | null;
  st: { prev_close: number | null; turnover: number | null; high52: number | null; low52: number | null; mcap: number | null; band_hit: "U" | "L" | null; atr_ratio: number | null; is_etf: boolean; corp_ind: string | null } | null;
  oldCa: boolean; yearCa: boolean; sector: string | null; nifty50: boolean; futStale: boolean;
  fut: { close: number; prev_close: number | null; oi_qty: number; oi_chg_qty: number } | null;
};

function universe(): Sym[] {
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const out: Sym[] = [];
  for (let i = 0; i < 60; i++) {
    const pc = Math.round((20 + rnd() * 980) * 100) / 100;
    const close = Math.round(pc * (1 + (rnd() - 0.5) * 0.2) * 100) / 100;
    const o = Math.round(pc * (1 + (rnd() - 0.5) * 0.12) * 100) / 100;
    const h = Math.max(o, close) * (1 + rnd() * 0.03), l = Math.min(o, close) * (1 - rnd() * 0.03);
    const prev = rnd() < 0.08 ? null : { c: pc, h: pc * (1 + rnd() * 0.04), l: pc * (1 - rnd() * 0.04) };
    const hasSt = rnd() < 0.85;
    const fno = rnd() < 0.4;
    out.push({
      symbol: `SYN${String(i).padStart(2, "0")}`, close, volume: Math.round(rnd() * 400_000), rel_vol: rnd() < 0.1 ? null : Math.round(rnd() * 400) / 100,
      macd_hist: rnd() < 0.1 ? null : (rnd() - 0.5) * 4, macd_hist_prev: rnd() < 0.1 ? null : (rnd() - 0.5) * 4, bars: pick([120, 244, 245, 300]),
      high52s: h * (1 + pick([0, 0, 0.1, 0.3])), low52s: l * (1 - pick([0, 0, 0.1, 0.3])), fno, o, h, l, prev,
      st: hasSt ? {
        prev_close: rnd() < 0.1 ? null : (prev?.c ?? pc) * (rnd() < 0.2 ? 1.01 : 1),
        turnover: rnd() < 0.1 ? null : Math.round(rnd() * 5e9), high52: rnd() < 0.3 ? null : h * (1 + pick([0, 0, 0.2])), low52: rnd() < 0.3 ? null : l * (1 - pick([0, 0, 0.2])),
        mcap: rnd() < 0.1 ? null : Math.round(rnd() * 5e12), band_hit: pick([null, null, null, null, "U", "L"]), atr_ratio: rnd() < 0.1 ? null : Math.round(rnd() * 200) / 100,
        is_etf: rnd() < 0.1, corp_ind: pick([null, null, null, null, null, null, "XD", "XB", "XR"]),
      } : null,
      oldCa: hasSt && rnd() < 0.1, yearCa: hasSt && rnd() < 0.15, futStale: rnd() < 0.2,
      sector: rnd() < 0.7 ? pick(["Synthetic Banks", "Synthetic IT", "Synthetic Metals"]) : null, nifty50: rnd() < 0.3,
      fut: fno && rnd() < 0.9 ? { close: close * (1 + (rnd() - 0.5) * 0.01), prev_close: rnd() < 0.1 ? null : pc * (1 + (rnd() - 0.5) * 0.01), oi_qty: 100_000 + Math.round(rnd() * 900_000), oi_chg_qty: pick([0, Math.round((rnd() - 0.5) * 80_000)]) } : null,
    });
  }
  return out;
}

async function load(sql: Awaited<ReturnType<typeof freshDb>>, u: Sym[], withStats: boolean, withFutures: boolean) {
  await sql`INSERT INTO eod_days (exchange, kind, d, status, rows) VALUES ('NSE', 'equity', ${D0}, 'ok', 1), ('NSE', 'equity', ${D1}, 'ok', 1)`;
  for (const s of u) {
    await sql`INSERT INTO screener_snapshot (symbol, d, name, close, change_pct, volume, rel_vol, high52, low52, macd_hist, macd_hist_prev, bars, has_derivatives, ema20, ema50, ema200)
              VALUES (${s.symbol}, ${D1}, ${`${s.symbol} SYNTHETIC LTD`}, ${s.close}, 0, ${s.volume}, ${s.rel_vol}, ${s.high52s}, ${s.low52s}, ${s.macd_hist}, ${s.macd_hist_prev}, ${s.bars}, ${s.fno}, ${s.close * 0.9}, ${s.close * 0.8}, ${s.close * 0.7})`;
    await sql`INSERT INTO candles (series, d, o, h, l, c, v) VALUES (${`NSE:${s.symbol}`}, ${D1}, ${s.o}, ${s.h}, ${s.l}, ${s.close}, ${s.volume})`;
    if (s.prev) await sql`INSERT INTO candles (series, d, o, h, l, c, v) VALUES (${`NSE:${s.symbol}`}, ${D0}, ${s.prev.c}, ${s.prev.h}, ${s.prev.l}, ${s.prev.c}, 1)`;
    if (s.sector) await sql`INSERT INTO index_constituents (index_key, symbol, name, industry) VALUES (${s.symbol < "SYN30" ? "NIFTY TOTAL MARKET" : "NIFTY 500"}, ${s.symbol}, ${s.symbol}, ${s.sector})`;
    if (s.nifty50) await sql`INSERT INTO index_constituents (index_key, symbol, name, industry) VALUES ('NIFTY 50', ${s.symbol}, ${s.symbol}, ${s.sector})`;
    if (withStats && s.st) {
      await sql`INSERT INTO equity_day_stats (symbol, d, series, prev_close, turnover, trades, high52, low52, mcap, band_hit, atr_ratio, is_etf, corp_ind)
                VALUES (${s.symbol}, ${D1}, 'EQ', ${s.st.prev_close}, ${s.st.turnover}, 1, ${s.st.high52}, ${s.st.low52}, ${s.st.mcap}, ${s.st.band_hit}, ${s.st.atr_ratio}, ${s.st.is_etf}, ${s.st.corp_ind})`;
      if (s.oldCa) await sql`INSERT INTO equity_day_stats (symbol, d, corp_ind) VALUES (${s.symbol}, ${D0}, 'XS')`;
      // A bonus 200 days back: outside the indicator window, inside the 52-week window.
      if (s.yearCa) await sql`INSERT INTO equity_day_stats (symbol, d, corp_ind) VALUES (${s.symbol}, ${D1}::date - 200, 'XB')`;
    }
    if (withFutures && s.fut) {
      // A stale symbol has F&O data only for the previous session; it must not be attached to the D1 snapshot.
      const fd = s.futStale ? D0 : D1;
      await sql`INSERT INTO fo_futures (d, underlying, inst, expiry, close, prev_close, settle, underlying_px, oi_qty, oi_chg_qty, contracts, lot)
                VALUES (${fd}, ${s.symbol}, 'STF', '2026-12-29', ${s.fut.close}, ${s.fut.prev_close}, null, ${s.close}, ${s.fut.oi_qty}, ${s.fut.oi_chg_qty}, 10, 100),
                       (${fd}, ${s.symbol}, 'STF', '2027-01-27', ${s.fut.close * 1.01}, ${s.fut.close}, null, ${s.close}, 5, 5, 1, 100),
                       (${fd}, ${s.symbol}, 'STF', '2026-12-15', 1, 1, null, ${s.close}, 1, 1, 1, 100)`;
    }
  }
}

type V = Sym & {
  prev_close: number | null; change_pct: number | null; gap_pct: number | null; hi52: number | null; lo52: number | null; comparable: boolean; recent: boolean; ca52: boolean; etf: boolean;
  buildup: string | null; futOiPct: number | null; turnover: number | null; mcap: number | null; band: string | null; atr: number | null;
};

function evaluate(u: Sym[], withStats: boolean, withFutures: boolean): V[] {
  return u.map((s) => {
    const st = withStats ? s.st : null;
    const prev_close = st?.prev_close ?? s.prev?.c ?? null;
    const comparable = !st?.corp_ind || ["XD", "XI"].includes(st.corp_ind);
    const recent = withStats && Boolean((st?.corp_ind && !["XD", "XI"].includes(st.corp_ind)) || (s.st && s.oldCa));
    const ca52 = recent || (withStats && Boolean(s.st && s.yearCa));
    const f = withFutures && !s.futStale ? s.fut : null;
    const fchg = f?.prev_close ? (f.close / f.prev_close - 1) * 100 : null;
    const pat = f ? priceOiPattern(fchg, f.oi_chg_qty) : null;
    const buildup = pat ? (pat.note.match(/"(.*)"/)?.[1] ?? null) : null;
    return {
      ...s, prev_close, comparable, recent, ca52, etf: st?.is_etf ?? false,
      change_pct: comparable && prev_close && prev_close > 0 ? (s.close / prev_close - 1) * 100 : null,
      gap_pct: comparable && prev_close && prev_close > 0 ? (s.o / prev_close - 1) * 100 : null,
      hi52: st?.high52 ?? (s.bars >= MIN_BARS_52W ? s.high52s : null), lo52: st?.low52 ?? (s.bars >= MIN_BARS_52W ? s.low52s : null),
      buildup: buildup ? buildup[0].toUpperCase() + buildup.slice(1) : null,
      futOiPct: f && f.oi_qty - f.oi_chg_qty > 0 ? (f.oi_chg_qty / (f.oi_qty - f.oi_chg_qty)) * 100 : null,
      turnover: st?.turnover ?? null, mcap: st?.mcap ?? null, band: st?.band_hit ?? null, atr: st?.atr_ratio ?? null,
    };
  });
}

const RULES: Partial<Record<MoverCategoryId, { keep: (v: V) => boolean; key: (v: V) => number | null; dir: 1 | -1 }>> = {
  gainers: { keep: (v) => (v.change_pct ?? 0) > 0, key: (v) => v.change_pct, dir: -1 },
  losers: { keep: (v) => (v.change_pct ?? 0) < 0, key: (v) => v.change_pct, dir: 1 },
  volume: { keep: (v) => v.volume > 0, key: (v) => v.volume, dir: -1 },
  turnover: { keep: (v) => (v.turnover ?? 0) > 0, key: (v) => v.turnover, dir: -1 },
  unusual_volume: { keep: (v) => v.rel_vol !== null && v.rel_vol >= UNUSUAL_REL_VOL && v.volume >= UNUSUAL_MIN_VOLUME, key: (v) => v.rel_vol, dir: -1 },
  relative_volume: { keep: (v) => v.rel_vol !== null, key: (v) => v.rel_vol, dir: -1 },
  high52: { keep: (v) => !v.ca52 && v.hi52 !== null && v.h >= v.hi52, key: (v) => v.change_pct, dir: -1 },
  low52: { keep: (v) => !v.ca52 && v.lo52 !== null && v.l <= v.lo52, key: (v) => v.change_pct, dir: 1 },
  gap_up: { keep: (v) => v.comparable && v.prev !== null && v.o > v.prev.h, key: (v) => v.gap_pct, dir: -1 },
  gap_down: { keep: (v) => v.comparable && v.prev !== null && v.o < v.prev.l, key: (v) => v.gap_pct, dir: 1 },
  upper_circuit: { keep: (v) => v.band === "U", key: (v) => v.change_pct, dir: -1 },
  lower_circuit: { keep: (v) => v.band === "L", key: (v) => v.change_pct, dir: 1 },
  bullish_signals: { keep: (v) => !v.recent && v.macd_hist !== null && v.macd_hist_prev !== null && v.macd_hist > 0 && v.macd_hist_prev <= 0, key: (v) => v.change_pct, dir: -1 },
  bearish_signals: { keep: (v) => !v.recent && v.macd_hist !== null && v.macd_hist_prev !== null && v.macd_hist < 0 && v.macd_hist_prev >= 0, key: (v) => v.change_pct, dir: 1 },
  long_buildup: { keep: (v) => v.buildup === "Long build-up", key: (v) => (v.futOiPct === null ? null : Math.abs(v.futOiPct)), dir: -1 },
  short_buildup: { keep: (v) => v.buildup === "Short build-up", key: (v) => (v.futOiPct === null ? null : Math.abs(v.futOiPct)), dir: -1 },
  short_covering: { keep: (v) => v.buildup === "Short covering", key: (v) => (v.futOiPct === null ? null : Math.abs(v.futOiPct)), dir: -1 },
  long_unwinding: { keep: (v) => v.buildup === "Long unwinding", key: (v) => (v.futOiPct === null ? null : Math.abs(v.futOiPct)), dir: -1 },
  vol_expansion: { keep: (v) => !v.recent && v.atr !== null && v.atr >= VOL_EXPANSION, key: (v) => v.atr, dir: -1 },
  vol_contraction: { keep: (v) => !v.recent && v.atr !== null && v.atr <= VOL_CONTRACTION, key: (v) => v.atr, dir: 1 },
};

function expected(vs: V[], id: MoverCategoryId, extra: (v: V) => boolean = (v) => !v.etf): string[] {
  const r = RULES[id]!;
  return vs.filter((v) => extra(v) && r.keep(v)).sort((a, b) => {
    const x = r.key(a), y = r.key(b);
    if (x === null && y !== null) return 1;
    if (y === null && x !== null) return -1;
    if (x !== null && y !== null && x !== y) return (x - y) * r.dir;
    return a.symbol < b.symbol ? -1 : 1;
  }).map((v) => v.symbol);
}

test("movers and market watch match a direct evaluation of the rules (synthetic DB, all sources)", { skip: noDbReason }, async () => {
  const sql = await freshDb("mkt_movers");
  try {
    const u = universe();
    await load(sql, u, true, true);
    const a = await availability(sql);
    assert.deepEqual(a, { stats: true, futures: true });
    const vs = evaluate(u, true, true);
    let checked = 0;
    for (const c of MOVER_CATEGORIES) {
      const r = await queryEquities(sql, { filters: {}, category: c.id, limit: MAX_PAGE }, a);
      if (categoryUnavailable(c, a)) {
        assert.equal(r.total, 0, c.id);
        continue;
      }
      const want = expected(vs, c.id);
      assert.deepEqual(r.rows.map((x) => x.symbol), want, c.id);
      assert.equal(r.total, want.length, c.id);
      if (want.length) checked++;
      // paging in pages of 3 reproduces the full list
      const paged: string[] = [];
      for (let off = 0; off < want.length; off += 3) paged.push(...(await queryEquities(sql, { filters: {}, category: c.id, limit: 3, offset: off }, a)).rows.map((x) => x.symbol));
      assert.deepEqual(paged, want, `${c.id} paged`);
    }
    assert.ok(checked >= 18, `non-empty categories checked: ${checked}`);
    // The guards are exercised: some year-old-action symbol would otherwise be a 52-week high/low, and some symbol
    // with only previous-session futures data would otherwise carry a build-up.
    const rawHiLo = vs.filter((v) => !v.etf && !v.recent && v.ca52 && ((v.hi52 !== null && v.h >= v.hi52) || (v.lo52 !== null && v.l <= v.lo52)));
    assert.ok(rawHiLo.length > 0, "fixture has a 52-week match suppressed by a year-old corporate action");
    const stale = vs.filter((v) => !v.etf && v.futStale && v.fut);
    assert.ok(stale.length > 0, "fixture has stale-session futures");
    const bu = await queryEquities(sql, { filters: {}, limit: MAX_PAGE }, a);
    for (const v of stale) assert.equal(bu.rows.find((x) => x.symbol === v.symbol)?.futures ?? null, null, `${v.symbol}: no futures from another session`);

    // filters: index, sector, F&O, ETF, price, market cap, volume, turnover, search
    const f = (x: V) => !x.etf && x.nifty50 && x.sector === "Synthetic Banks" && x.fno;
    assert.deepEqual((await queryEquities(sql, { filters: { index: "NIFTY 50", sector: "Synthetic Banks", fno: "fno" }, category: "volume", limit: 100 }, a)).rows.map((x) => x.symbol), expected(vs, "volume", f));
    assert.deepEqual((await queryEquities(sql, { filters: { etf: "only" }, category: "volume", limit: 100 }, a)).rows.map((x) => x.symbol), expected(vs, "volume", (v) => v.etf));
    assert.deepEqual((await queryEquities(sql, { filters: { etf: "include", fno: "non_fno", priceMin: 100, priceMax: 600 }, category: "volume", limit: 100 }, a)).rows.map((x) => x.symbol),
      expected(vs, "volume", (v) => !v.fno && v.close >= 100 && v.close <= 600));
    assert.deepEqual((await queryEquities(sql, { filters: { mcapMinCr: 100_000, turnoverMinCr: 100, volumeMin: 50_000 }, category: "volume", limit: 100 }, a)).rows.map((x) => x.symbol),
      expected(vs, "volume", (v) => !v.etf && (v.mcap ?? -1) >= 100_000e7 && (v.turnover ?? -1) >= 100e7 && v.volume >= 50_000));
    const s = await queryEquities(sql, { filters: { q: "syn0", etf: "include" }, sort: "symbol", limit: 100 }, a);
    assert.deepEqual(s.rows.map((x) => x.symbol), u.filter((x) => x.symbol.startsWith("SYN0")).map((x) => x.symbol));
    assert.equal((await queryEquities(sql, { filters: { q: "%" }, limit: 5 }, a)).total, 0, "LIKE wildcards are literal");

    // market watch: sort both ways with nulls last, row fields
    const w = await queryEquities(sql, { filters: { etf: "include" }, sort: "mcap", dir: "desc", limit: 100 }, a);
    const m = w.rows.map((x) => x.mcap);
    const nn = m.filter((x) => x !== null) as number[];
    assert.deepEqual(nn, [...nn].sort((x, y) => y - x));
    assert.ok(m.slice(nn.length).every((x) => x === null), "nulls last");
    assert.equal(w.total, 60);
    const ca = w.rows.find((x) => x.corporateAction === "XB");
    assert.ok(ca, "fixture has an ex-bonus row");
    assert.equal(ca.changePct, null, "no change on a bonus ex-date");
    assert.equal(ca.change, null);
    const one = w.rows.find((x) => x.prevCloseSource === "candles");
    assert.ok(one, "fixture has a candle-only previous close");
    assert.equal(w.asOf, D1);
    assert.equal(w.previousSession, D0);
    assert.equal(w.sectorCoverage.universe, 60);

    // watchlist filter is scoped to the owner
    const alice = await makeUser(sql, "alice@example.test"), bob = await makeUser(sql, "bob@example.test");
    const [inst] = await sql<{ id: string }[]>`INSERT INTO instruments (exchange, token, symbol, breeze_code, name, series) VALUES ('NSE', '1', 'SYN03', 'SYN03', 'SYN03', 'EQ') RETURNING id`;
    const [wl] = await sql<{ id: string }[]>`INSERT INTO watchlists (user_id, name) VALUES (${alice}, 'mine') RETURNING id`;
    await sql`INSERT INTO watchlist_items (watchlist_id, instrument_id) VALUES (${wl.id}, ${inst.id})`;
    const mine = await queryEquities(sql, { filters: { watchlistId: Number(wl.id), etf: "include" }, userId: alice, limit: 10 }, a);
    assert.deepEqual(mine.rows.map((x) => x.symbol), ["SYN03"]);
    assert.equal(mine.rows[0].instrumentId, Number(inst.id));
    assert.equal((await queryEquities(sql, { filters: { watchlistId: Number(wl.id), etf: "include" }, userId: bob, limit: 10 }, a)).total, 0, "another user's watchlist matches nothing");

    // sector: NIFTY TOTAL MARKET wins over NIFTY 500 for the same symbol; each symbol counted once
    const tm = u.find((x) => x.sector && x.symbol < "SYN30")!;
    await sql`INSERT INTO index_constituents (index_key, symbol, name, industry) VALUES ('NIFTY 500', ${tm.symbol}, ${tm.symbol}, 'Synthetic Other')`;
    const one2 = await queryEquities(sql, { filters: { q: tm.symbol, etf: "include" }, limit: 5 }, a);
    assert.equal(one2.rows[0].sector, tm.sector);
    assert.equal(one2.sectorCoverage.classified, u.filter((x) => x.sector).length);
  } finally {
    await sql.end();
  }
});

test("without migrations 004 and 015 the price categories still run and the rest report unavailable", { skip: noDbReason }, async () => {
  const { sql } = await scratchDb("mkt_movers_nomig", { migrate: false });
  try {
    const u = universe();
    await load(sql, u, false, false);
    const a = await availability(sql);
    assert.deepEqual(a, { stats: false, futures: false });
    const vs = evaluate(u, false, false);
    for (const id of ["gainers", "losers", "gap_up", "high52", "bullish_signals", "unusual_volume"] as const) {
      assert.deepEqual((await queryEquities(sql, { filters: {}, category: id, limit: MAX_PAGE }, a)).rows.map((x) => x.symbol), expected(vs, id), id);
    }
    for (const id of ["turnover", "upper_circuit", "long_buildup", "vol_expansion"] as const) assert.equal((await queryEquities(sql, { filters: {}, category: id }, a)).total, 0, id);
    const r = await queryEquities(sql, { filters: { mcapMinCr: 1 }, limit: 5 }, a);
    assert.equal(r.total, 0, "a market-cap filter without market caps excludes rather than being ignored");
    const all = await queryEquities(sql, { filters: {}, sort: "symbol", limit: 100 }, a);
    assert.ok(all.rows.every((x) => x.turnover === null && x.mcap === null && x.futures === null && x.corporateAction === null));
    assert.ok(all.rows.every((x) => x.prevCloseSource !== "nse"));
  } finally {
    await sql.end();
  }
});

test("day stats storage keeps derived ATR ratios on reload and prunes old sessions", { skip: noDbReason }, async () => {
  const sql = await freshDb("mkt_daystats");
  try {
    const rows = parsePrBundle(D1, PD, MCAP, BH, ETF);
    assert.equal(await storeDayStats(sql, D1, rows), 4);
    assert.equal(await storeAtrRatios(sql, D1, new Map([["SYNA", 1.4], ["SYNNEW", 0.5]])), 2);
    assert.equal(await storeDayStats(sql, D1, rows), 4, "reload");
    const got = await sql<{ symbol: string; atr_ratio: number | null }[]>`SELECT symbol, atr_ratio FROM equity_day_stats WHERE d = ${D1} ORDER BY symbol`;
    assert.equal(got.find((r) => r.symbol === "SYNA")!.atr_ratio, 1.4, "ATR ratio survives a reload of the PR bundle");
    assert.ok(!got.some((r) => r.symbol === "SYNNEW"), "a reload replaces the session's rows with the bundle's symbols");
    await sql`INSERT INTO equity_day_stats (symbol, d) VALUES ('OLD', ${D1}::date - ${DAY_STATS_KEEP_DAYS + 1}::int), ('KEEP', ${D1}::date - ${DAY_STATS_KEEP_DAYS}::int)`;
    await storeDayStats(sql, D1, rows);
    const left = (await sql<{ symbol: string }[]>`SELECT symbol FROM equity_day_stats WHERE symbol IN ('OLD', 'KEEP')`).map((r) => r.symbol);
    assert.deepEqual(left, ["KEEP"]);
    // Corporate-action rows outlive the 90-day window so 52-week screens can still see them, up to a year and more.
    await sql`INSERT INTO equity_day_stats (symbol, d, corp_ind) VALUES
      ('CAKEEP', ${D1}::date - ${DAY_STATS_KEEP_DAYS + 200}::int, 'XB'), ('CAOLD', ${D1}::date - ${DAY_STATS_CA_KEEP_DAYS + 1}::int, 'XS')`;
    await storeDayStats(sql, D1, rows);
    const ca = (await sql<{ symbol: string }[]>`SELECT symbol FROM equity_day_stats WHERE symbol LIKE 'CA%'`).map((r) => r.symbol);
    assert.deepEqual(ca, ["CAKEEP"]);
    assert.ok(DAY_STATS_CA_KEEP_DAYS > 366);
  } finally {
    await sql.end();
  }
  const { sql: bare } = await scratchDb("mkt_daystats_nomig", { migrate: false });
  try {
    assert.equal(await storeDayStats(bare, D1, parsePrBundle(D1, PD)), 0, "no table: nothing written, no error");
    assert.equal(await storeAtrRatios(bare, D1, new Map([["X", 1]])), 0);
  } finally {
    await bare.end();
  }
});

test("EOD job loads the PR bundle only when migration 015 exists, and the snapshot writes ATR ratios", () => {
  const src = readFileSync(new URL("../lib/eod.ts", import.meta.url), "utf8");
  assert.match(src, /if \(await hasDayStats\(sql\)\) \{[\s\S]*ingestPrDay\(sql, d\)/);
  assert.match(src, /storeAtrRatios\(sql, lastD, atrRatios\)/);
  const mig = readFileSync(new URL("../lib/migrations/015-equity-market-data.ts", import.meta.url), "utf8");
  assert.match(mig, /Not applied by the application/);
  const schema = readFileSync(new URL("../lib/schema.ts", import.meta.url), "utf8");
  assert.doesNotMatch(schema, /equity_day_stats/, "the table is never created automatically");
});
