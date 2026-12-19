// OSC-01 / OSC-03: contract identity, actual expiries, expired exclusion. All contracts here are SYNTHETIC
// fixtures (made-up prices, OI and volumes), never market data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freshDb, noDbReason } from "./helpers/test-db.ts";
import { screenOptions, sanitizeOptFilters } from "../lib/options/screener-core.ts";
import { optionContractId, parseInstrumentId } from "../lib/intelligence/instruments/master.ts";
import { dedupeFoContracts, parseFoContracts, type FoContract } from "../lib/eod-parse.ts";
import { dedupeContractIdentity, mapContract } from "../lib/instrument-map.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";

test("canonical option id round-trips through the shared parser", () => {
  const id = optionContractId("NFO", "NIFTY", "2026-12-22", 25800, "CE");
  assert.equal(id, "NFO:OPT:NIFTY:2026-12-22:25800:CE");
  assert.deepEqual(parseInstrumentId(id), { kind: "option", exchange: "NFO", symbol: "NIFTY", expiry: "2026-12-22", strike: 25800, right: "CE" });
  assert.equal(optionContractId("NFO", "ABC", "2026-12-29", 2450.5, "PE"), "NFO:OPT:ABC:2026-12-29:2450.5:PE");
});

test("expiry filter accepts listed ISO dates and the per-underlying keywords only", () => {
  assert.equal(sanitizeOptFilters({ expiry: "2026-12-22" }).expiry, "2026-12-22");
  assert.equal(sanitizeOptFilters({ expiry: "near" }).expiry, "near");
  assert.equal(sanitizeOptFilters({ expiry: "Nearest" }).expiry, undefined);
  assert.equal(sanitizeOptFilters({ expiry: "2026-13-45" }).expiry, undefined);
  assert.equal(sanitizeOptFilters({ expiry: "2026-02-29" }).expiry, undefined);
  assert.equal(sanitizeOptFilters({ expiry: "2026-04-31" }).expiry, undefined);
  assert.equal(sanitizeOptFilters({ expiry: "2028-02-29" }).expiry, "2028-02-29");
  assert.equal(sanitizeOptFilters({ expiry: "2026-12-22'; DROP" }).expiry, undefined);
});

test("source collisions are counted, not silently dropped (bhavcopy and broker master)", () => {
  const c = (strike: number, expiry = "2026-12-22"): FoContract => ({ underlying: "SYNTH", inst: "IDO", expiry, strike, opt: "CE", close: 1, prev_close: 1, underlying_px: 100, oi_qty: 1, oi_chg_qty: 0, contracts: 1, lot: 1 });
  const r = dedupeFoContracts([c(100), c(100), c(110), c(100, "2026-12-29")]);
  assert.equal(r.rows.length, 3);
  assert.deepEqual(r.collisions, ["SYNTH|2026-12-22|100|CE"]);
  const m = dedupeContractIdentity([
    { exchange: "NFO", underlying: "SYNTH", expiry: "2026-12-22", strike: 100, option_type: "CE" as const },
    { exchange: "NFO", underlying: "SYNTH", expiry: "2026-12-22", strike: 100, option_type: "CE" as const },
    { exchange: "NFO", underlying: "SYNTH", expiry: "2026-12-22", strike: null, option_type: null },
  ]);
  assert.equal(m.rows.length, 2);
  assert.equal(m.collisions, 1);
});

test("bhavcopy rows in the real UDiFF layout parse to one contract per identity (synthetic values)", () => {
  const head = "TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4";
  const row = (id: number, exp: string, strike: string) => `2026-12-18,2026-12-18,FO,NSE,IDO,${id},,SYNTHIDX,,${exp},${exp},${strike},CE,X,1,1,1,10.00,10.00,9.00,1000.00,10.00,500,50,20,1,1,F1,25,,,,,`;
  const rows = parseFoContracts([head, row(1, "2026-12-22", "1000.00"), row(2, "2026-12-29", "1000.00"), row(3, "2027-01-25", "1000.00")].join("\n"));
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map((r) => optionContractId("NFO", r.underlying, r.expiry, r.strike, r.opt))).size, 3);
});

test("ICICI NIF150 maps to the NSE ticker NIFTYFPI", () => {
  const base = { Token: "123456", InstrumentName: "OPTIDX", ShortName: "NIF150", ExchangeCode: "NIFTY FPI 150", CompanyName: "Nifty India FPI 150 Index", ExpiryDate: "29-Dec-2026", StrikePrice: "20000", OptionType: "CE", LotSize: "50", TickSize: "0.05", ExAllowed: "NFO" };
  assert.equal(mapContract(base as Record<string, string>, "NFO", "2026-12-19")?.underlying, "NIFTYFPI");
});

test("migration 014 adds the contract identity unique index and is not applied by the app", () => {
  const m = MIGRATIONS.find((x) => x.id === "014-contract-identity");
  assert.ok(m);
  assert.match(m.sql, /CREATE UNIQUE INDEX IF NOT EXISTS derivative_contracts_identity_uq\s+ON derivative_contracts \(exchange, underlying, expiry, strike, option_type\) NULLS NOT DISTINCT/);
  const schema = readFileSync(new URL("../lib/schema.ts", import.meta.url), "utf8");
  assert.doesNotMatch(schema, /derivative_contracts_identity_uq/);
});

test("screener: distinct ids, actual expiries, per-underlying nearest, expired excluded (synthetic DB)", { skip: noDbReason }, async () => {
  const sql = await freshDb("osc_identity");
  try {
    const d = "2026-12-18", today = "2026-12-21";
    const c = (underlying: string, inst: "IDO" | "STO", expiry: string, strike: number, opt: "CE" | "PE", contracts: number) =>
      ({ d, underlying, inst, expiry, strike, opt, close: 10, prev_close: 9, underlying_px: underlying === "SYNTHIDX" ? 1000 : 200, oi_qty: 5000, oi_chg_qty: 500, contracts, lot: 25 });
    await sql`INSERT INTO fo_contracts ${sql([
      c("SYNTHIDX", "IDO", "2026-12-18", 1000, "CE", 900), // expired before today
      c("SYNTHIDX", "IDO", "2026-12-22", 1000, "CE", 800),
      c("SYNTHIDX", "IDO", "2026-12-29", 1000, "CE", 700),
      c("SYNTHIDX", "IDO", "2027-01-25", 1000, "CE", 600),
      c("SYNTHIDX", "IDO", "2026-12-22", 1010, "CE", 100),
      c("SYNTHSTK", "STO", "2026-12-29", 200, "PE", 500),
      c("SYNTHSTK", "STO", "2027-01-25", 200, "PE", 400),
    ])}`;
    const all = await screenOptions(sql, sanitizeOptFilters({ expiry: "all" }), "contracts", "desc", 300, today);
    assert.equal(all.asOf, d);
    assert.equal(all.expiredExcluded, 1);
    assert.equal(all.total, 6);
    assert.ok(all.rows.every((r) => r.expiry >= today), "no expired contract is shown");
    assert.equal(new Set(all.rows.map((r) => r.id)).size, all.rows.length, "every row is a distinct contract");
    // The same strike and type in three expiries: three different contracts, each with its own expiry.
    const same = all.rows.filter((r) => r.underlying === "SYNTHIDX" && r.strike === 1000);
    assert.deepEqual(same.map((r) => r.expiry), ["2026-12-22", "2026-12-29", "2027-01-25"]);
    assert.deepEqual(same.map((r) => r.dte), [1, 8, 35]);
    assert.deepEqual(same.map((r) => r.monthLast), [false, true, true]);
    assert.deepEqual(same.map((r) => r.id), ["NFO:OPT:SYNTHIDX:2026-12-22:1000:CE", "NFO:OPT:SYNTHIDX:2026-12-29:1000:CE", "NFO:OPT:SYNTHIDX:2027-01-25:1000:CE"]);
    // Picker: listed live dates only, with counts and index names.
    assert.deepEqual(all.expiries.map((e) => e.expiry), ["2026-12-22", "2026-12-29", "2027-01-25"]);
    assert.deepEqual(all.expiries[0], { expiry: "2026-12-22", contracts: 2, underlyings: 1, indices: ["SYNTHIDX"] });
    // Nearest is per underlying and skips the expired date.
    const near = await screenOptions(sql, sanitizeOptFilters({ expiry: "near" }), "contracts", "desc", 300, today);
    assert.deepEqual([...new Set(near.rows.map((r) => `${r.underlying} ${r.expiry}`))].sort(), ["SYNTHIDX 2026-12-22", "SYNTHSTK 2026-12-29"]);
    assert.ok(near.rows.every((r) => r.expiryRank === 1));
    const next = await screenOptions(sql, sanitizeOptFilters({ expiry: "next" }), "contracts", "desc", 300, today);
    assert.deepEqual([...new Set(next.rows.map((r) => `${r.underlying} ${r.expiry}`))].sort(), ["SYNTHIDX 2026-12-29", "SYNTHSTK 2027-01-25"]);
    // A chosen listed date.
    const dated = await screenOptions(sql, sanitizeOptFilters({ expiry: "2026-12-29" }), "contracts", "desc", 300, today);
    assert.deepEqual(dated.rows.map((r) => r.id).sort(), ["NFO:OPT:SYNTHIDX:2026-12-29:1000:CE", "NFO:OPT:SYNTHSTK:2026-12-29:200:PE"]);
    // Picker narrows to the underlying; sort by expiry is stable on the id.
    const stk = await screenOptions(sql, sanitizeOptFilters({ underlying: "SYNTHSTK" }), "expiry", "asc", 300, today);
    assert.deepEqual(stk.expiries.map((e) => e.expiry), ["2026-12-29", "2027-01-25"]);
    assert.deepEqual(stk.rows.map((r) => r.expiry), ["2026-12-29", "2027-01-25"]);
    // Expiry day itself: shown with dte 0.
    const onDay = await screenOptions(sql, sanitizeOptFilters({ expiry: "near", underlying: "SYNTHIDX" }), "contracts", "desc", 300, "2026-12-22");
    assert.ok(onDay.rows.length > 0 && onDay.rows.every((r) => r.dte === 0 && r.expiry === "2026-12-22"));
  } finally {
    await sql.end();
  }
});

test("migration 014 rejects a second token for the same contract (scratch DB)", { skip: noDbReason }, async () => {
  const sql = await freshDb("osc_identity_uq");
  try {
    const row = (token: string) => ({ exchange: "NFO", token, instrument_type: "OPTIDX", underlying: "SYNTHIDX", underlying_name: "Synthetic", breeze_code: "SYN", expiry: "2026-12-29", strike: 1000, option_type: "CE", lot_size: 25, tick_size: 0.05 });
    await sql`INSERT INTO derivative_contracts ${sql([row("1")])}`;
    await assert.rejects(sql`INSERT INTO derivative_contracts ${sql([row("2")])}`, /derivative_contracts_identity_uq/);
    const fut = (token: string) => ({ ...row(token), instrument_type: "FUTIDX", strike: null, option_type: null });
    await sql`INSERT INTO derivative_contracts ${sql([fut("3")])}`;
    await assert.rejects(sql`INSERT INTO derivative_contracts ${sql([fut("4")])}`, /derivative_contracts_identity_uq/);
    // The sync's untargeted ON CONFLICT skips such a row instead of failing the whole sync.
    await sql`INSERT INTO derivative_contracts ${sql([row("5")])} ON CONFLICT DO NOTHING`;
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM derivative_contracts`;
    assert.equal(n, 2);
  } finally {
    await sql.end();
  }
});

test("screener UI keys rows by contract id and shows the actual expiry", () => {
  const ui = readFileSync(new URL("../components/options/option-screener.tsx", import.meta.url), "utf8");
  assert.match(ui, /<tr key=\{r\.id\}/);
  assert.match(ui, /label: "Expiry"/);
  assert.match(ui, /Listed expiry dates/);
  assert.doesNotMatch(ui, /\["near", "Nearest"\]/);
  const ins = readFileSync(new URL("../lib/instruments.ts", import.meta.url), "utf8");
  assert.match(ins, /identityCollisions/);
});
