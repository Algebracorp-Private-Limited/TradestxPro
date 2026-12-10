import test from "node:test";
import assert from "node:assert/strict";
import { alignOi, oiChange, oiEvents, percentileRank, priceOiDays, strikeProfile, xinterestSummary } from "../lib/xchart-pro/analytics/xinterest.ts";
import { readOiData, underlyingOf, type OiDay } from "../lib/xchart-pro/oi-store.ts";
import { maxPain } from "../lib/options/bs.ts";
import { freshDb, noDbReason } from "./helpers/test-db.ts";

// Daily bars stamped at 00:00 IST (18:30 UTC previous day), weekdays only.
function sessions(n: number, start = Date.UTC(2026, 0, 5)) {
  const out: string[] = [];
  for (let d = start; out.length < n; d += 86400000) { const w = new Date(d).getUTCDay(); if (w && w < 6) out.push(new Date(d).toISOString().slice(0, 10)); }
  return out;
}
const tOf = (d: string) => Date.parse(`${d}T00:00:00Z`) / 1000 - 19800;
function fixture(n: number, seed = 5) {
  let s = seed, p = 1000, oi = 1e6;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const ds = sessions(n);
  const bars = ds.map((d) => { p *= 1 + (r() - 0.5) * 0.02; return { t: tOf(d), c: p }; });
  const days: OiDay[] = ds.map((d) => { oi *= 1 + (r() - 0.5) * 0.04; return { d, futOi: Math.round(oi), futContracts: 1000, ceOi: 5e5 + r() * 1e5, peOi: 5e5 + r() * 1e5, ceContracts: 10, peContracts: 10 }; });
  return { bars, days, ds };
}

test("chart symbols map to F&O underlyings", () => {
  assert.equal(underlyingOf("NSE:RELIANCE"), "RELIANCE");
  assert.equal(underlyingOf("NSEIDX:NIFTY 50"), "NIFTY");
  assert.equal(underlyingOf("NSEIDX:NIFTY BANK"), "BANKNIFTY");
  assert.equal(underlyingOf("NSEIDX:NIFTY 500"), null);
  assert.equal(underlyingOf("DELTA:BTCUSD"), null);
  assert.equal(underlyingOf("NSE:'; drop"), null);
});

test("daily alignment matches IST dates and never fills gaps", () => {
  const { bars, days } = fixture(20);
  const gap = days.filter((_, i) => i !== 7);
  const a = alignOi(bars, gap, "1D");
  assert.equal(a.matched, 19);
  assert.ok(Number.isNaN(a.futOi[7]));
  assert.equal(a.futOi[8], gap[7].futOi);
  const ch = oiChange(a.futOi);
  assert.ok(Number.isNaN(ch.abs[7]) && Number.isNaN(ch.abs[8]), "no change bridged across the gap");
  assert.ok(Math.abs(a.pcr[3] - days[3].peOi / days[3].ceOi) < 1e-12);
});

test("weekly alignment takes the last session inside each bar", () => {
  const { days, ds } = fixture(15);
  const weekly = [0, 5, 10].map((k) => ({ t: tOf(ds[k]), c: 1 }));
  const a = alignOi(weekly, days, "1W");
  assert.deepEqual(a.date, [ds[4], ds[9], ds[14]]);
});

test("price/OI combinations reuse the Futures AI wording", () => {
  const ds = sessions(5);
  const bars = [100, 101, 100, 99, 100].map((c, i) => ({ t: tOf(ds[i]), c }));
  const oi = [10, 11, 12, 11, 10];
  const p = priceOiDays(bars, oi);
  assert.deepEqual(p.map((x) => x.conventional), ["long build-up", "short build-up", "long unwinding", "short covering"]);
});

test("OI events and percentiles are causal", () => {
  const { bars, days } = fixture(160);
  days[120] = { ...days[120], futOi: days[119].futOi * 1.3 };
  const a = alignOi(bars, days, "1D");
  const ev = oiEvents(bars, a.futOi);
  assert.ok(ev.some((e) => e.index === 120 && e.kind === "expansion"));
  assert.ok(ev.some((e) => e.index === 121 && e.kind === "contraction"));
  const cut = 100, later = a.futOi.map((x, i) => (i > cut ? x * 3 : x));
  assert.deepEqual(oiEvents(bars, later).filter((e) => e.index <= cut), ev.filter((e) => e.index <= cut));
  const p1 = percentileRank(a.futOi), p2 = percentileRank(later);
  for (let i = 0; i <= cut; i++) assert.ok(Object.is(p1[i], p2[i]));
});

test("strike profile totals, top strikes and max pain (shared routine)", () => {
  const strikes = [900, 950, 1000, 1050, 1100].map((k, i) => ({ strike: k, ceOi: [10, 20, 50, 80, 40][i], peOi: [61, 90, 40, 10, 5][i], ceChg: 1, peChg: -2, ceContracts: 0, peContracts: 0 }));
  const p = strikeProfile({ d: "2026-03-02", expiry: "2026-03-26", underlyingPx: 1010, strikes });
  assert.equal(p.ceTotal, 200); assert.equal(p.peTotal, 206);
  assert.equal(p.pcr, 1.03);
  assert.deepEqual(p.topCalls.map((x) => x.strike), [1050, 1000, 1100]);
  assert.equal(p.topCalls[0].sharePct, 40);
  assert.equal(p.maxPain, maxPain(strikes.map((r) => ({ strike: r.strike, ce: { oi: r.ceOi }, pe: { oi: r.peOi } })) as never));
  assert.equal(p.ceChange, 5); assert.equal(p.peChange, -10);
});

test("summary refuses intraday and non-overlapping data; flags a stale last session", () => {
  const { bars, days } = fixture(40);
  assert.equal(xinterestSummary(bars, days, [], "15m").status, "unavailable");
  assert.equal(xinterestSummary(bars, days.map((d) => ({ ...d, d: "2020" + d.d.slice(4) })), [], "1D").status, "unavailable");
  const s = xinterestSummary(bars, days.slice(0, -1), [], "1D");
  assert.equal(s.status, "ok");
  if (s.status === "ok") { assert.equal(s.last.stale, true); assert.equal(s.last.date, days.at(-2)!.d); assert.equal(s.profile, null); }
  const t0 = performance.now();
  const big = fixture(500);
  xinterestSummary(big.bars, big.days, [], "1D");
  assert.ok(performance.now() - t0 < 300);
});

test("readOiData aggregates fo_activity per session and the latest chain per expiry", { skip: noDbReason }, async () => {
  const sql = await freshDb("xinterest");
  try {
    await sql`INSERT INTO fo_activity ${sql([
      { d: "2026-03-02", underlying: "NIFTY", inst: "IDF", contracts: 100, ce_contracts: 0, pe_contracts: 0, oi_qty: 5000, ce_oi_qty: 0, pe_oi_qty: 0 },
      { d: "2026-03-02", underlying: "NIFTY", inst: "IDO", contracts: 900, ce_contracts: 500, pe_contracts: 400, oi_qty: 0, ce_oi_qty: 7000, pe_oi_qty: 8000 },
      { d: "2026-03-03", underlying: "NIFTY", inst: "IDF", contracts: 120, ce_contracts: 0, pe_contracts: 0, oi_qty: 5500, ce_oi_qty: 0, pe_oi_qty: 0 },
      { d: "2026-03-03", underlying: "RELIANCE", inst: "STF", contracts: 1, ce_contracts: 0, pe_contracts: 0, oi_qty: 1, ce_oi_qty: 0, pe_oi_qty: 0 },
    ])}`;
    const c = (expiry: string, strike: number, opt: string, oi: number, chg: number) => ({ d: "2026-03-03", underlying: "NIFTY", inst: "OPTIDX", expiry, strike, opt, close: 1, underlying_px: 22000, oi_qty: oi, oi_chg_qty: chg, contracts: 1, lot: 75 });
    await sql`INSERT INTO fo_contracts ${sql([c("2026-03-05", 22000, "CE", 10, 2), c("2026-03-05", 22000, "PE", 12, -1), c("2026-03-05", 22100, "CE", 4, 0), c("2026-03-26", 22000, "CE", 99, 9), c("2026-02-26", 22000, "CE", 1, 1)])}`;
    const r = await readOiData(sql, "NSEIDX:NIFTY 50");
    assert.equal(r.status, "ok");
    if (r.status !== "ok") return;
    assert.equal(r.underlying, "NIFTY");
    assert.deepEqual(r.days, [
      { d: "2026-03-02", futOi: 5000, futContracts: 100, ceOi: 7000, peOi: 8000, ceContracts: 500, peContracts: 400 },
      { d: "2026-03-03", futOi: 5500, futContracts: 120, ceOi: 0, peOi: 0, ceContracts: 0, peContracts: 0 },
    ]);
    assert.deepEqual(r.chains.map((x) => x.expiry), ["2026-03-05", "2026-03-26"], "expired series excluded");
    assert.deepEqual(r.chains[0].strikes[0], { strike: 22000, ceOi: 10, peOi: 12, ceChg: 2, peChg: -1, ceContracts: 1, peContracts: 1 });
    assert.equal(r.chains[0].underlyingPx, 22000);
    assert.equal((await readOiData(sql, "NSE:TCS")).status, "unavailable");
    assert.equal((await readOiData(sql, "NSEIDX:NIFTY 500")).status, "unavailable");
  } finally {
    await sql.end();
  }
});
