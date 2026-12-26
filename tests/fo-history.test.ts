// DATA-003/004: per-contract F&O history. The CSV rows are SYNTHETIC (made-up underlyings, prices and OI) in the
// real NSE F&O bhavcopy column layout; they are not market data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFoHistory } from "../lib/eod-parse.ts";
import { foBars, foIvSeries, foOiSeries, FO_IV_MODEL, rollover, type FoHistoryRow } from "../lib/market/fo-history-core.ts";
import { foHistorySessions, storeFoHistory } from "../lib/market/fo-history-store.ts";
import { bsPrice } from "../lib/options/bs.ts";
import { RISK_FREE_RATE, yearsToExpiryAt } from "../lib/options/conventions.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";
import { expectedObjects } from "../lib/migrations/schema-objects.ts";
import { freshDb, noDbReason } from "./helpers/test-db.ts";

const HEAD = "TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4";
const row = (d: string, inst: string, sym: string, exp: string, strike: string, opt: string, o: string, h: string, l: string, c: string, und: string, settle: string, oi: string, chg: string, vol: string, lot: string) =>
  `${d},${d},FO,NSE,${inst},1,,${sym},,${exp},${exp},${strike},${opt},X,${o},${h},${l},${c},${c},${c},${und},${settle},${oi},${chg},${vol},1000.00,1,F1,${lot},,,,,`;
const day = (d: string, px: number, extra: string[] = []) => [HEAD,
  row(d, "IDO", "SYNIDX", "2027-01-27", "1000.00", "CE", String(px - 2), String(px + 5), String(px - 4), String(px), "1010.00", String(px), "5000", "100", "40", "50"),
  row(d, "IDO", "SYNIDX", "2027-01-27", "1000.00", "PE", "0.00", "0.00", "0.00", "4.50", "1010.00", "4.50", "800", "0", "0", "50"),
  row(d, "IDF", "SYNIDX", "2027-01-27", "", "", "1012.00", "1020.00", "1005.00", "1015.00", "1010.00", "1015.00", "9000", "300", "70", "50"),
  row(d, "IDF", "SYNIDX", "2027-02-24", "", "", "1020.00", "1028.00", "1015.00", "1022.00", "1010.00", "1022.00", "3000", "500", "20", "50"),
  ...extra].join("\n");

test("migration 021 creates the two history tables, keyed by contract and session", () => {
  const m = MIGRATIONS.find((x) => x.id === "021-fo-history")!;
  assert.ok(m, "021 registered");
  assert.ok(MIGRATIONS.findIndex((x) => x.id === "021-fo-history") === MIGRATIONS.findIndex((x) => x.id === "020-xi-discovery-jobs") + 1, "append-only order");
  assert.deepEqual(expectedObjects(m.sql).tables, ["fo_option_history", "fo_future_history"]);
  assert.match(m.sql, /PRIMARY KEY \(underlying, expiry, strike, opt, d\)/);
  assert.match(m.sql, /PRIMARY KEY \(underlying, expiry, d\)/);
});

test("parser: observed OHLC, settlement, OI and volume; untraded rows keep no invented range; duplicates and inactive rows skipped", () => {
  const extra = [
    row("2026-12-18", "STO", "SYNSTK", "2026-12-29", "50.00", "CE", "1", "2", "1", "1.5", "49", "1.5", "0", "0", "0", "100"), // neither traded nor open interest
    row("2026-12-18", "IDO", "SYNIDX", "2027-01-27", "1000.00", "CE", "9", "9", "9", "9", "1010.00", "9", "1", "1", "1", "50"), // duplicate identity
    row("2026-12-18", "STO", "SYNSTK", "2026-12-29", "55.00", "PE", "3", "2", "4", "3", "49", "3", "10", "0", "2", "100"), // high below low
  ];
  const { options, futures } = parseFoHistory(day("2026-12-18", 20, extra));
  assert.equal(options.length, 3);
  assert.equal(futures.length, 2);
  const ce = options.find((o) => o.opt === "CE" && o.underlying === "SYNIDX")!;
  assert.deepEqual([ce.open, ce.high, ce.low, ce.close, ce.settle, ce.oi_qty, ce.oi_chg_qty, ce.contracts, ce.lot, ce.underlying_px], [18, 25, 16, 20, 20, 5000, 100, 40, 50, 1010], "first row of a duplicated identity is kept");
  const pe = options.find((o) => o.opt === "PE" && o.underlying === "SYNIDX")!;
  assert.deepEqual([pe.open, pe.high, pe.low, pe.close], [null, null, null, 4.5], "no trades: close kept, no range");
  const bad = options.find((o) => o.underlying === "SYNSTK")!;
  assert.deepEqual([bad.open, bad.high, bad.low, bad.close], [null, null, null, 3], "inconsistent range dropped, never repaired");
  assert.equal(futures[0].settle, 1015);
});

const hist = (d: string, close: number, extra: Partial<FoHistoryRow> = {}): FoHistoryRow => ({ d, open: close - 1, high: close + 2, low: close - 2, close, settle: close, underlying_px: 1010, oi_qty: 5000, oi_chg_qty: 0, contracts: 40, lot: 50, ...extra });

test("bars: sessions with a published range only, oldest first, volume in quantity; untraded sessions counted, not drawn", () => {
  const { bars, closeOnly } = foBars([hist("2026-12-18", 20), hist("2026-12-16", 18), hist("2026-12-17", 4.5, { open: null, high: null, low: null, contracts: 0 })]);
  assert.equal(closeOnly, 1);
  assert.deepEqual(bars.map((b) => b.c), [18, 20]);
  assert.equal(bars[0].t, Date.parse("2026-12-16T00:00:00Z") / 1000);
  assert.equal(bars[1].v, 40 * 50);
  assert.deepEqual(foOiSeries([hist("2026-12-18", 20), hist("2026-12-16", 18)]).map((x) => x.d), ["2026-12-16", "2026-12-18"]);
});

test("implied volatility: derived with the named model and recovers the volatility that priced the close", () => {
  const d = "2026-12-18", expiry = "2027-01-27", K = 1000, S = 1010;
  const T = yearsToExpiryAt(expiry, new Date(`${d}T10:00:00Z`));
  const close = bsPrice({ S, K, T, r: RISK_FREE_RATE, sigma: 0.18, right: "CE" });
  const [x, untraded] = foIvSeries([hist(d, close), hist("2026-12-19", 4.5, { contracts: 0 })], { expiry, strike: K, right: "CE" });
  assert.ok(Math.abs(x.iv! - 0.18) < 1e-6, String(x.iv));
  assert.equal(untraded.iv, null, "no traded price, no implied volatility");
  assert.equal(foIvSeries([hist(d, 0.0001)], { expiry, strike: 2000, right: "PE" })[0].iv, null, "below intrinsic: out of bounds, not forced");
  assert.match(FO_IV_MODEL, /Black-Scholes, lib\/options\/bs\.ts/);
});

test("rollover: near and next contract per session, calendar spread and next-contract OI share from observed rows", () => {
  const rows = [
    { ...hist("2026-12-18", 1015, { oi_qty: 9000 }), expiry: "2027-01-27" },
    { ...hist("2026-12-18", 1022, { oi_qty: 3000 }), expiry: "2027-02-24" },
    { ...hist("2027-01-28", 1030, { oi_qty: 8000 }), expiry: "2027-02-24" },
    { ...hist("2027-01-28", 1015, { oi_qty: 1 }), expiry: "2027-01-27" },
  ];
  const r = rollover(rows);
  assert.deepEqual(r[0], { d: "2026-12-18", near: "2027-01-27", next: "2027-02-24", spread: 7, nextOiShare: 0.25 });
  assert.deepEqual(r[1], { d: "2027-01-28", near: "2027-02-24", next: null, spread: null, nextOiShare: null }, "an expired contract is never the near month");
});

test("retention setting: everything kept by default; an explicit session limit is bounded; invalid values keep everything", () => {
  assert.equal(foHistorySessions({}), null);
  assert.equal(foHistorySessions({ FO_HISTORY_SESSIONS: "0" }), null);
  assert.equal(foHistorySessions({ FO_HISTORY_SESSIONS: "60" }), 60);
  assert.equal(foHistorySessions({ FO_HISTORY_SESSIONS: "99999" }), 5000);
  assert.equal(foHistorySessions({ FO_HISTORY_SESSIONS: "-3" }), null);
  assert.equal(foHistorySessions({ FO_HISTORY_SESSIONS: "abc" }), null);
});

test("wiring: daily ingest stores history, the EOD cron backfills a bounded number of sessions, the chart serves the contract's own bars", () => {
  const eod = readFileSync("lib/eod.ts", "utf8");
  assert.match(eod, /await storeFoHistory\(sql, d, text\)/);
  assert.match(eod, /export async function backfillFoHistory\(sql: Sql, limit = 3\)/);
  assert.match(readFileSync("app/api/cron/eod/route.ts", "utf8"), /backfillFoHistory\(await db\(\), 3\)/);
  const chart = readFileSync("lib/chart-data.ts", "utf8");
  assert.match(chart, /optionHistory\(sql, \{ underlying: c\.underlying, expiry, strike, right: c\.option_type \}\)/);
  assert.match(chart, /source: FO_HISTORY_SOURCE, delayed: "End of day"/);
  const route = readFileSync("app/api/derivatives/history/route.ts", "utf8");
  assert.match(route, /userHandler/);
  assert.match(route, /derived: true/);
  assert.match(readFileSync("lib/market/fo-history.ts", "utf8"), /^import "server-only";/);
});

test("store: sessions round-trip, re-running a session replaces it, an explicit limit prunes option history", { skip: noDbReason }, async () => {
  const sql = await freshDb("fohist");
  const prev = process.env.FO_HISTORY_SESSIONS;
  process.env.FO_HISTORY_SESSIONS = "2";
  try {
    for (const [d, px] of [["2026-12-16", 18], ["2026-12-17", 19], ["2026-12-18", 20]] as const) assert.deepEqual(await storeFoHistory(sql, d, day(d, px)), { options: 2, futures: 2 });
    assert.deepEqual(await storeFoHistory(sql, "2026-12-18", day("2026-12-18", 21)), { options: 2, futures: 2 }, "re-run");
    const opt = await sql<{ d: string; close: number }[]>`SELECT d::text AS d, close FROM fo_option_history WHERE opt = 'CE' ORDER BY d`;
    assert.deepEqual(opt.map((r) => [r.d, r.close]), [["2026-12-17", 19], ["2026-12-18", 21]], "two sessions kept; the re-run replaced its session");
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(DISTINCT d)::int AS n FROM fo_future_history`;
    assert.equal(n, 3, "futures history is kept in full");
    const [pe] = await sql<{ open: number | null; close: number }[]>`SELECT open, close FROM fo_option_history WHERE opt = 'PE' AND d = '2026-12-18'`;
    assert.deepEqual([pe.open, pe.close], [null, 4.5]);
  } finally {
    if (prev === undefined) delete process.env.FO_HISTORY_SESSIONS; else process.env.FO_HISTORY_SESSIONS = prev;
    await sql.end();
  }
});

test("store: does nothing when migration 021 is not applied", { skip: noDbReason }, async () => {
  const sql = await freshDb("fohist0");
  try {
    await sql`DROP TABLE fo_option_history`;
    assert.equal(await storeFoHistory(sql, "2026-12-18", day("2026-12-18", 20)), null);
  } finally {
    await sql.end();
  }
});
