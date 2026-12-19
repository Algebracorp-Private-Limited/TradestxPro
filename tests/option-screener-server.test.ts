// OSC-05: server-side screening. The SQL screener is compared with a direct in-memory evaluation of the same
// rules over a generated SYNTHETIC session (made-up symbols, prices, OI and volumes, never market data).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freshDb, noDbReason } from "./helpers/test-db.ts";
import { MAX_PAGE, screenOptions, sanitizeOptFilters, type OptFilters, type OptSort } from "../lib/options/screener-core.ts";

const TODAY = "2026-12-19";
type C = { underlying: string; inst: string; expiry: string; strike: number; opt: "CE" | "PE"; close: number; prev_close: number | null; underlying_px: number | null; oi_qty: number; oi_chg_qty: number; contracts: number; lot: number };

function session(): C[] {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const out: C[] = [];
  const unds = [["SYNIDX", "IDO", 1000, 10, 50], ["SYNSTKA", "STO", 200, 5, 400], ["SYNSTKB", "STO", 55, 1, 1200], ["SYNNOPX", "STO", 0, 2, 100]] as const;
  const exps = ["2026-12-15", "2026-12-22", "2026-12-29", "2027-01-27"];
  for (const [u, inst, px, step, lot] of unds)
    for (const expiry of exps) {
      if (inst === "STO" && expiry === "2026-12-22") continue; // stocks list fewer expiries
      for (let k = -6; k <= 6; k++)
        for (const opt of ["CE", "PE"] as const) {
          const strike = (px || 100) + k * step;
          const prev = rnd() < 0.1 ? null : rnd() < 0.05 ? 0 : Math.round(rnd() * 5000) / 100 + 0.05;
          const oi = Math.round(rnd() * 200) * lot;
          out.push({
            underlying: u, inst, expiry, strike, opt,
            close: Math.round(rnd() * 5000) / 100 + 0.05, prev_close: prev, underlying_px: px ? px + (rnd() - 0.5) * step : null,
            oi_qty: oi, oi_chg_qty: rnd() < 0.15 ? 0 : Math.round((rnd() - 0.4) * 50) * lot, contracts: rnd() < 0.1 ? 0 : Math.round(rnd() * 3000), lot,
          });
        }
    }
  return out;
}

// Direct evaluation of the screener rules (independent of the SQL).
function reference(rows: C[], f: OptFilters, sort: Exclude<OptSort, "iv">, dir: "asc" | "desc"): string[] {
  const live = rows.filter((r) => r.expiry >= TODAY);
  const exps = new Map<string, string[]>();
  for (const r of live) exps.set(r.underlying, [...new Set([...(exps.get(r.underlying) ?? []), r.expiry])].sort());
  const steps = new Map<string, number>();
  for (const [u, es] of exps) for (const e of es) {
    const ks = [...new Set(live.filter((r) => r.underlying === u && r.expiry === e).map((r) => r.strike))].sort((a, b) => a - b);
    const gaps = ks.slice(1).map((k, i) => k - ks[i]).filter((g) => g > 0);
    if (gaps.length) steps.set(`${u}|${e}`, Math.min(...gaps));
  }
  const bu = { long: "Long build-up", short: "Short build-up", cover: "Short covering", unwind: "Long unwinding" } as const;
  const v = live.map((r) => {
    const chg = r.prev_close ? (r.close / r.prev_close - 1) * 100 : null;
    const prevOi = r.oi_qty - r.oi_chg_qty;
    const S = r.underlying_px;
    let mon: string | null = null;
    if (S) {
      const step = steps.get(`${r.underlying}|${r.expiry}`) ?? S * 0.01;
      mon = Math.abs(r.strike - S) <= step / 2 ? "ATM" : (r.opt === "CE" ? r.strike < S : r.strike > S) ? "ITM" : "OTM";
    }
    const b = chg === null || !chg || !r.oi_chg_qty ? null : chg > 0 ? (r.oi_chg_qty > 0 ? bu.long : bu.cover) : r.oi_chg_qty > 0 ? bu.short : bu.unwind;
    return { r, chg, oiChgPct: prevOi > 0 ? (r.oi_chg_qty / prevOi) * 100 : null, mon, b, rank: exps.get(r.underlying)!.indexOf(r.expiry) + 1 };
  }).filter(({ r, chg, oiChgPct, mon, b, rank }) =>
    (!f.kind || f.kind === "all" || (f.kind === "index") === (r.inst === "IDO")) &&
    (!f.opt || f.opt === "all" || r.opt === f.opt) &&
    (!f.underlying || r.underlying === f.underlying) &&
    (!f.minContracts || r.contracts >= f.minContracts) &&
    (!f.minOiLots || r.oi_qty >= f.minOiLots * r.lot) &&
    (f.minPremium === undefined || r.close >= f.minPremium) && (f.maxPremium === undefined || r.close <= f.maxPremium) &&
    (f.expiry !== "near" || rank === 1) && (f.expiry !== "next" || rank === 2) && (!f.expiry || !/^\d{4}-/.test(f.expiry) || r.expiry === f.expiry) &&
    (!f.moneyness || f.moneyness === "all" || mon === f.moneyness.toUpperCase()) &&
    (!f.buildup || f.buildup === "all" || b === bu[f.buildup]) &&
    (f.minChgPct === undefined || (chg !== null && chg >= f.minChgPct)) && (f.maxChgPct === undefined || (chg !== null && chg <= f.maxChgPct)) &&
    (f.minOiChgPct === undefined || (oiChgPct !== null && oiChgPct >= f.minOiChgPct)));
  const key = (x: (typeof v)[number]): number | null => {
    const r = x.r;
    switch (sort) {
      case "contracts": return r.contracts;
      case "oi": return r.lot ? r.oi_qty / r.lot : r.oi_qty;
      case "oiChg": return r.lot ? r.oi_chg_qty / r.lot : r.oi_chg_qty;
      case "oiChgPct": return x.oiChgPct;
      case "chgPct": return x.chg;
      case "turnover": return r.contracts * r.lot * r.close;
      case "expiry": return Date.parse(r.expiry);
    }
  };
  const ident = (a: C, b: C) => (a.underlying < b.underlying ? -1 : a.underlying > b.underlying ? 1 : a.expiry < b.expiry ? -1 : a.expiry > b.expiry ? 1 : a.strike - b.strike || (a.opt < b.opt ? -1 : a.opt > b.opt ? 1 : 0));
  v.sort((a, b) => {
    const x = key(a), y = key(b);
    if (x === null && y === null) return ident(a.r, b.r);
    if (x === null) return 1;
    if (y === null) return -1;
    return (dir === "asc" ? x - y : y - x) || ident(a.r, b.r);
  });
  return v.map(({ r }) => `NFO:OPT:${r.underlying}:${r.expiry}:${r.strike}:${r.opt}`);
}

test("server-side screener matches a direct evaluation: exact totals, order and paging (synthetic DB)", { skip: noDbReason }, async () => {
  const sql = await freshDb("osc_server");
  try {
    const rows = session();
    await sql`INSERT INTO fo_contracts ${sql(rows.map((r) => ({ d: "2026-12-18", ...r })))}`;
    const cases: [Record<string, unknown>, Exclude<OptSort, "iv">, "asc" | "desc"][] = [
      [{ expiry: "all" }, "contracts", "desc"],
      [{ expiry: "all" }, "oi", "asc"],
      [{ expiry: "near" }, "oiChg", "desc"],
      [{ expiry: "next", kind: "index" }, "chgPct", "desc"],
      [{ moneyness: "atm" }, "turnover", "desc"],
      [{ moneyness: "itm", opt: "PE" }, "oiChgPct", "asc"],
      [{ moneyness: "otm", kind: "stock" }, "expiry", "asc"],
      [{ buildup: "long" }, "oiChg", "desc"],
      [{ buildup: "unwind", minContracts: 100 }, "contracts", "asc"],
      [{ buildup: "cover" }, "chgPct", "asc"],
      [{ buildup: "short", minOiLots: 20 }, "oi", "desc"],
      [{ minChgPct: -20, maxChgPct: 50 }, "chgPct", "desc"],
      [{ minOiChgPct: 5 }, "oiChgPct", "desc"],
      [{ minPremium: 10, maxPremium: 30, underlying: "SYNSTKA" }, "turnover", "asc"],
      [{ expiry: "2027-01-27" }, "contracts", "desc"],
    ];
    for (const [raw, sort, dir] of cases) {
      const f = sanitizeOptFilters(raw);
      const want = reference(rows, f, sort, dir);
      const all = await screenOptions(sql, f, sort, dir, MAX_PAGE, TODAY);
      const label = JSON.stringify([raw, sort, dir]);
      assert.equal(all.total, want.length, `total ${label}`);
      assert.deepEqual(all.rows.map((r) => r.id), want.slice(0, MAX_PAGE), `order ${label}`);
      // Pages of 7 concatenate to the same order, with the same exact total on every page.
      const got: string[] = [];
      for (let off = 0; off < want.length; off += 7) {
        const p = await screenOptions(sql, f, sort, dir, 7, TODAY, off);
        assert.equal(p.total, want.length);
        assert.equal(p.offset, off);
        got.push(...p.rows.map((r) => r.id));
      }
      assert.deepEqual(got, want, `paging ${label}`);
    }
    // Nothing is truncated: the whole live session is counted, the expired expiry is not.
    const live = rows.filter((r) => r.expiry >= TODAY).length;
    const all = await screenOptions(sql, sanitizeOptFilters({ expiry: "all" }), "contracts", "desc", 10, TODAY);
    assert.equal(all.total, live);
    assert.equal(all.expiredExcluded, rows.length - live);
    // IV is computed only for the shown page unless an IV filter or the IV sort needs it.
    assert.ok(all.ivComputed <= 10);
    const ivSort = await screenOptions(sql, sanitizeOptFilters({ underlying: "SYNIDX" }), "iv", "desc", 5, TODAY);
    assert.equal(ivSort.rows.length, 5);
    for (let i = 1; i < ivSort.rows.length; i++) {
      const a = ivSort.rows[i - 1].iv, b = ivSort.rows[i].iv;
      if (a !== null && b !== null) assert.ok(a >= b);
    }
    const minIv = await screenOptions(sql, sanitizeOptFilters({ minIv: 30 }), "contracts", "desc", MAX_PAGE, TODAY);
    assert.ok(minIv.rows.every((r) => r.iv !== null && r.iv >= 30));
    assert.ok(minIv.ivComputed >= minIv.total);
    // Contracts without an underlying price have no moneyness and no IV, and are never invented.
    const nopx = await screenOptions(sql, sanitizeOptFilters({ underlying: "SYNNOPX" }), "contracts", "desc", MAX_PAGE, TODAY);
    assert.ok(nopx.total > 0 && nopx.rows.every((r) => r.moneyness === null && r.iv === null && r.spot === null));
    // Limits are bounded.
    const big = await screenOptions(sql, sanitizeOptFilters({}), "contracts", "desc", 100000, TODAY, -5);
    assert.equal(big.limit, MAX_PAGE);
    assert.equal(big.offset, 0);
  } finally {
    await sql.end();
  }
});

test("screener SQL has no pre-filter row cap", () => {
  const src = readFileSync(new URL("../lib/options/screener-core.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /LIMIT 20000/);
  assert.match(src, /LIMIT \$\{lim\} OFFSET \$\{off\}/);
});
