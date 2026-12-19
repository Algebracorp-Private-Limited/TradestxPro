// OSC-02: stock/index option finder. All underlyings and contracts here are SYNTHETIC fixtures
// (made-up symbols, names, expiries and lot sizes), never market data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freshDb, noDbReason } from "./helpers/test-db.ts";
import { finderScore, parseRecent, pushRecent, RECENT_MAX, searchUnderlyings, type FinderItem } from "../lib/options/finder.ts";
import { listOptionUnderlyings } from "../lib/options/underlying-list.ts";

const items: FinderItem[] = [
  { symbol: "SYNIDX", name: "Synthetic Index", exchange: "NFO", kind: "index" },
  { symbol: "SYNBANKIDX", name: "Synthetic Bank Index", exchange: "NFO", kind: "index" },
  { symbol: "ALPHA", name: "Alpha Industries Limited", exchange: "NFO", kind: "stock" },
  { symbol: "ALPHAFIN", name: "Alpha Finance Limited", exchange: "NFO", kind: "stock" },
  { symbol: "SBX", name: "State Bank of Xanadu", exchange: "NFO", kind: "stock" },
  { symbol: "M&MX", name: "Mahindra & Mahindra Synthetic Ltd", exchange: "NFO", kind: "stock" },
  { symbol: "ZETA", name: "Zeta Power Corporation", exchange: "NFO", kind: "stock" },
  { symbol: "SYN-N", name: "United Synthetic Spirits Limited", exchange: "NFO", kind: "stock" },
];

test("finder ranks exact symbol, then symbol prefix, then company-name words", () => {
  assert.deepEqual(searchUnderlyings(items, "alpha").map((u) => u.symbol), ["ALPHA", "ALPHAFIN"]);
  assert.deepEqual(searchUnderlyings(items, "state bank").map((u) => u.symbol), ["SBX"]);
  assert.deepEqual(searchUnderlyings(items, "bank").map((u) => u.symbol).sort(), ["SBX", "SYNBANKIDX"]);
  assert.equal(searchUnderlyings(items, "m&m")[0].symbol, "M&MX");
  assert.equal(searchUnderlyings(items, "synbank")[0].symbol, "SYNBANKIDX");
  assert.equal(searchUnderlyings(items, "power")[0].symbol, "ZETA");
  // Hyphenated symbols match their full spelling, with or without the hyphen.
  for (const q of ["SYN-N", "syn-n", "synn", "SYN"]) assert.ok(searchUnderlyings(items, q).some((u) => u.symbol === "SYN-N"), q);
  assert.equal(searchUnderlyings(items, "syn-n")[0].symbol, "SYN-N");
  // Filler words ("limited") do not match everything.
  assert.deepEqual(searchUnderlyings(items, "limited"), []);
  assert.deepEqual(searchUnderlyings(items, "nothinglikethis"), []);
  assert.ok(finderScore(items[2], "ALPHA") > finderScore(items[3], "ALPHA"));
  assert.equal(searchUnderlyings(items, "a", 2).length, 2);
});

test("recent list is validated, unique, newest first and bounded", () => {
  assert.deepEqual(parseRecent(null), []);
  assert.deepEqual(parseRecent("not json"), []);
  assert.deepEqual(parseRecent('{"a":1}'), []);
  assert.deepEqual(parseRecent('["ALPHA","ALPHA","<script>",7,"M&MX"]'), ["ALPHA", "M&MX"]);
  let r: string[] = [];
  for (let i = 0; i < 12; i++) r = pushRecent(r, `S${i}`);
  assert.equal(r.length, RECENT_MAX);
  assert.equal(r[0], "S11");
  assert.deepEqual(pushRecent(["A", "B", "C"], "C"), ["C", "A", "B"]);
  assert.deepEqual(pushRecent(["A"], "bad symbol"), ["A"]);
});

test("listed underlyings come from the contract master with live expiries only (synthetic DB)", { skip: noDbReason }, async () => {
  const sql = await freshDb("osc_finder");
  try {
    let tok = 0;
    const c = (underlying: string, type: string, expiry: string, lot: number, exchange = "NFO", strike: number | null = 100, opt: string | null = "CE") => ({
      exchange, token: String(++tok), instrument_type: type, underlying, underlying_name: `${underlying} Synthetic`, breeze_code: underlying,
      expiry, strike, option_type: opt, lot_size: lot, tick_size: 0.05,
    });
    await sql`INSERT INTO derivative_contracts ${sql([
      c("NIFTY", "OPTIDX", "2026-12-15", 75), // expired
      c("NIFTY", "OPTIDX", "2026-12-22", 65),
      c("NIFTY", "OPTIDX", "2026-12-22", 65, "NFO", 100, "PE"),
      c("NIFTY", "OPTIDX", "2027-01-27", 65),
      c("SYNIDX", "OPTIDX", "2026-12-29", 30),
      c("ALPHA", "OPTSTK", "2026-12-29", 500),
      c("ALPHA", "OPTSTK", "2027-01-27", 250),
      c("ALPHA", "FUTSTK", "2026-12-29", 500, "NFO", null, null), // futures are not option underlyings
      c("GONE", "OPTSTK", "2026-11-24", 100), // no live expiry -> not listed
      c("BETA", "FUTSTK", "2026-12-29", 100, "NFO", null, null), // futures only -> not listed
      c("SYNBX", "OPTIDX", "2026-12-24", 20, "BFO"),
    ])}`;
    const r = await listOptionUnderlyings(sql, "2026-12-19");
    assert.deepEqual(r.indices.map((u) => [u.symbol, u.exchange]), [["NIFTY", "NFO"], ["SYNBX", "BFO"], ["SYNIDX", "NFO"]]);
    assert.deepEqual(r.stocks.map((u) => u.symbol), ["ALPHA"]);
    const nifty = r.indices[0];
    assert.equal(nifty.nearestExpiry, "2026-12-22"); // the expired 15 Dec is skipped
    assert.equal(nifty.expiries, 2);
    assert.equal(nifty.lotSize, 65); // lot of the nearest live expiry, not the expired one
    assert.equal(nifty.kind, "index");
    assert.equal(nifty.hasMembers, true);
    assert.equal(r.indices[2].hasMembers, false);
    assert.deepEqual({ ...r.stocks[0] }, { symbol: "ALPHA", name: "ALPHA Synthetic", exchange: "NFO", kind: "stock", nearestExpiry: "2026-12-29", expiries: 2, lotSize: 500 });
    // On the nearest expiry's day it is still live (expiry >= today in India).
    assert.equal((await listOptionUnderlyings(sql, "2026-12-22")).indices[0].nearestExpiry, "2026-12-22");
  } finally {
    await sql.end();
  }
});

test("one shared finder on the Options page and the screener; no free-text or hardcoded universe", () => {
  const term = readFileSync(new URL("../components/options/options-terminal.tsx", import.meta.url), "utf8");
  const scr = readFileSync(new URL("../components/options/option-screener.tsx", import.meta.url), "utf8");
  const finder = readFileSync(new URL("../components/options/underlying-finder.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(term, /function UnderlyingPicker/);
  assert.match(term, /<UnderlyingFinder /);
  assert.match(scr, /<UnderlyingFinder /);
  assert.doesNotMatch(scr, /placeholder="Underlying \(e\.g\. NIFTY\)"/);
  assert.match(scr, /exchanges=\{\["NFO"\]\}/); // the screener's session is NSE F&O only
  assert.match(scr, /Open chain/);
  assert.match(finder, /\/api\/options\/underlyings/);
  assert.match(finder, /ArrowDown/);
  assert.match(finder, /CACHE_MS/); // the shared universe cache is bounded and date-aware
  assert.match(finder, /cache\.day === dayNow\(\)/);
  assert.doesNotMatch(finder, /"RELIANCE"|"HDFCBANK"|"BANKNIFTY"/);
  const route = readFileSync(new URL("../app/api/options/underlyings/route.ts", import.meta.url), "utf8");
  assert.match(route, /listOptionUnderlyings\(await db\(\), istToday\(\)\)/);
});
