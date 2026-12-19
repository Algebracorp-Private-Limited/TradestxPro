// OSC-04 end-of-day chain and OSC-16 chart links. All rows are SYNTHETIC fixtures (made-up symbols, prices,
// OI and tokens), never market data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freshDb, noDbReason } from "./helpers/test-db.ts";
import { eodChainLegs } from "../lib/options/eod-chain.ts";
import { chartHref, contractChartHref, underlyingChartSymbol } from "../lib/options/chart-links.ts";
import { screenOptions, sanitizeOptFilters } from "../lib/options/screener-core.ts";

const fo = (strike: number, opt: "CE" | "PE", over: Record<string, unknown> = {}) => ({
  d: "2026-12-18", underlying: "SYNIDX", inst: "IDO", expiry: "2026-12-29", strike, opt,
  close: 12.5, prev_close: 10, underlying_px: 1003, oi_qty: 5000, oi_chg_qty: 500, contracts: 40, lot: 50, ...over,
});

test("end-of-day legs: closes, changes, OI and traded quantity of the session, nothing invented (synthetic DB)", { skip: noDbReason }, async () => {
  const sql = await freshDb("osc_eod_chain");
  try {
    await sql`INSERT INTO fo_contracts ${sql([
      fo(1000, "CE"),
      fo(1000, "PE", { close: 8, prev_close: null, oi_chg_qty: -250 }),
      fo(1010, "CE", { close: 6, prev_close: 0 }),
      fo(1000, "CE", { expiry: "2027-01-27", close: 40 }), // other expiry: not mixed in
    ])}`;
    const r = await eodChainLegs(sql, "SYNIDX", "2026-12-29");
    assert.equal(r.session, "2026-12-18");
    assert.equal(r.spot, 1003);
    assert.equal(r.legs.size, 3);
    assert.deepEqual(r.legs.get("1000|CE"), { ltp: 12.5, change: 2.5, changePct: 25, oi: 5000, oiChange: 500, volume: 2000 });
    const pe = r.legs.get("1000|PE")!;
    assert.equal(pe.change, null); // no previous close: no change is made up
    assert.equal(pe.changePct, null);
    assert.equal(pe.oiChange, -250);
    assert.equal(r.legs.get("1010|CE")!.changePct, null); // a zero previous close gives no percentage
    assert.equal(r.legs.has("1010|PE"), false); // a strike side the session does not list stays empty
    const none = await eodChainLegs(sql, "SYNIDX", "2027-02-24");
    assert.equal(none.session, null);
    assert.equal(none.legs.size, 0);
  } finally {
    await sql.end();
  }
});

test("screener rows carry the contract-master token for chart links; unknown contracts get none (synthetic DB)", { skip: noDbReason }, async () => {
  const sql = await freshDb("osc_tokens");
  try {
    await sql`INSERT INTO fo_contracts ${sql([fo(1000, "CE"), fo(1000, "PE"), fo(1020, "CE")])}`;
    const dc = (token: string, strike: number, opt: string, exchange = "NFO") => ({ exchange, token, instrument_type: "OPTIDX", underlying: "SYNIDX", underlying_name: "Synthetic", breeze_code: "SYN", expiry: "2026-12-29", strike, option_type: opt, lot_size: 50, tick_size: 0.05 });
    await sql`INSERT INTO derivative_contracts ${sql([dc("71001", 1000, "CE"), dc("71002", 1000, "PE"), dc("99999", 1020, "CE", "BFO")])}`;
    const r = await screenOptions(sql, sanitizeOptFilters({}), "contracts", "desc", 50, "2026-12-19");
    const tok = Object.fromEntries(r.rows.map((x) => [x.id, x.token]));
    assert.equal(tok["NFO:OPT:SYNIDX:2026-12-29:1000:CE"], "71001");
    assert.equal(tok["NFO:OPT:SYNIDX:2026-12-29:1000:PE"], "71002");
    assert.equal(tok["NFO:OPT:SYNIDX:2026-12-29:1020:CE"], null); // only a BFO token exists: never borrowed
    const iv = await screenOptions(sql, sanitizeOptFilters({}), "iv", "desc", 50, "2026-12-19");
    assert.equal(iv.rows.find((x) => x.opt === "PE")!.token, "71002");
  } finally {
    await sql.end();
  }
});

test("chart links use the chart terminal's symbol formats", () => {
  assert.equal(underlyingChartSymbol("NIFTY"), "NSEIDX:NIFTY 50");
  assert.equal(underlyingChartSymbol("SENSEX", "BFO"), "BSEIDX:SENSEX");
  assert.equal(underlyingChartSymbol("SYNSTK"), "NSE:SYNSTK");
  assert.equal(chartHref("NSEIDX:NIFTY 50"), "/charts?symbol=NSEIDX%3ANIFTY%2050");
  assert.equal(contractChartHref("NFO", "71001"), "/charts?symbol=NFO%3A71001&tf=5m");
  assert.equal(contractChartHref("NFO", null), null);
  assert.equal(contractChartHref("NFO", "1&x=<y>"), null);
});

test("end-of-day fill is opt-in for the Options page only and labelled in the UI", () => {
  const chain = readFileSync(new URL("../lib/options/chain.ts", import.meta.url), "utf8");
  assert.match(chain, /opts\.eodFallback && !broker && expiryIso && meta\.exchange === "NFO"/);
  assert.match(chain, /dataSource: broker \? "broker" : eodSession \? "eod" : null/);
  const route = readFileSync(new URL("../app/api/options/chain/route.ts", import.meta.url), "utf8");
  assert.match(route, /\{ eodFallback: u\.get\("eod"\) === "1" \}/);
  // Only the labelling terminal asks for it; the strategy builder does not.
  assert.match(readFileSync(new URL("../components/options/options-terminal.tsx", import.meta.url), "utf8"), /q\.set\("eod", "1"\)/);
  assert.doesNotMatch(readFileSync(new URL("../components/options/strategy-builder.tsx", import.meta.url), "utf8"), /eod/);
  // No spot from another moment is mixed with session closes.
  assert.match(chain, /spot = eod\.spot;/);
  assert.match(chain, /if \(spot === null && !eodSession\)/);
  // The agent and the intelligence layer never receive closing prices as live ones.
  for (const f of ["../lib/agent/service.ts", "../lib/agent/bot.ts", "../lib/intelligence/market-data/live.ts"]) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), "utf8"), /eodFallback/, f);
  }
  const ui = readFileSync(new URL("../components/options/options-terminal.tsx", import.meta.url), "utf8");
  assert.match(ui, /End-of-day chain · NSE F&amp;O session/);
  assert.match(ui, /const pxLabel = eod \? "Close" : "LTP"/);
  assert.match(ui, /underlyingChartSymbol\(/);
  const scr = readFileSync(new URL("../components/options/option-screener.tsx", import.meta.url), "utf8");
  assert.match(scr, /contractChartHref\("NFO", r\.token\)/);
  assert.match(scr, /aria-label="Pages"/);
});
