// WP2 (MKT-07 Market Breadth, MKT-06 Market Heatmap). Pure functions are checked against hand-worked values and
// independent re-implementations; the SQL is checked against a direct evaluation of the documented rules over a
// generated SYNTHETIC market (made-up symbols SYB00..., prices, volumes, corporate actions; never market data).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freshDb, noDbReason, scratchDb } from "./helpers/test-db.ts";
import {
  DIVERGENCE_LOOKBACK, HISTORY_SESSIONS, MARKET_UNIVERSE, MCCLELLAN_MIN_SESSIONS, RECOMPUTE_SESSIONS,
  adLine, aggregateBreadth, breadthDivergence, breadthSnapshot, computeBreadthHistories, computeBreadthHistory, loadBreadthHistory, mcclellan,
  refreshBreadthHistory, sectorBreadth, storeBreadthHistory, type BreadthDay, type BreadthRow,
} from "../lib/market/breadth.ts";
import { COLOUR_METRICS, SIZE_METRICS, aggregateSectors, colourValue, groupUnavailable, indexRet20, metricUnavailable, runHeatmapQuery, sizeValue, type HeatRow, type HeatStock } from "../lib/market/heatmap.ts";
import { intensity } from "../lib/market/heat-scale.ts";
import { squarify } from "../lib/market/treemap.ts";
import { queryEquities } from "../lib/market/equities.ts";
import { dashboardData } from "../lib/intelligence/dashboard.ts";
import { ema } from "../lib/ta/indicators.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";

// ---------------------------------------------------------------- pure

const row = (o: Partial<BreadthRow>): BreadthRow => ({
  symbol: "S", sector: null, change_pct: 0, comparable: true, recent_ca: false, ca_52w: false, close: 100, ema20: null, ema50: null, ema200: null,
  new_high: false, new_low: false, ...o,
});

test("aggregateBreadth: counts, exclusions, ratio, EMA shares and participation", () => {
  const rows = [
    row({ symbol: "A", change_pct: 2, close: 110, ema20: 105, ema50: 100, ema200: 90, new_high: true }), // up trend
    row({ symbol: "B", change_pct: -1, close: 80, ema20: 85, ema50: 90, ema200: 95, new_low: true }), // below 200
    row({ symbol: "C", change_pct: 0, close: 100, ema20: 99, ema50: 101, ema200: 98 }), // mixed
    row({ symbol: "D", comparable: false, change_pct: null, recent_ca: true, ca_52w: true, close: 50, ema20: 100, ema50: 100, ema200: 100 }), // ex-bonus
    row({ symbol: "E", change_pct: null }), // no previous close
    row({ symbol: "F", change_pct: 3, close: 120, ema20: 100, ema50: 110, ema200: 130, ca_52w: true }), // action 6 months ago
  ];
  const c = aggregateBreadth(rows);
  assert.equal(c.members, 6);
  assert.deepEqual([c.advances, c.declines, c.unchanged, c.excludedCorporateAction, c.noPreviousClose], [2, 1, 1, 1, 1]);
  assert.equal(c.adRatio, 2);
  assert.deepEqual([c.newHighs, c.newLows], [1, 1]);
  // EMA 20/50 leave out D (action in 90 days); EMA 200 also leaves out F (action within the year).
  assert.deepEqual(c.above.ema20, { above: 3, eligible: 4, pct: 75 }); // A, C, F above; B below
  assert.deepEqual(c.above.ema200, { above: 2, eligible: 3, pct: 66.67 }); // A, C
  assert.deepEqual(c.participation, { bullish: 1, bearish: 1, eligible: 3, bullishPct: 33.33, bearishPct: 33.33 });
  assert.equal(aggregateBreadth([row({ change_pct: 1 })]).adRatio, null, "no declines: ratio undefined, not infinite");
  assert.deepEqual(aggregateBreadth([]).above.ema50, { above: 0, eligible: 0, pct: null });
});

test("sectorBreadth: minimum size, ordering, average change", () => {
  const rows = [
    ...[1, 2, 3].map((x) => row({ symbol: `X${x}`, sector: "Alpha", change_pct: x })),
    ...[-1, -2, 1, 0].map((x, i) => row({ symbol: `Y${i}`, sector: "Beta", change_pct: x })),
    row({ symbol: "Z1", sector: "Gamma", change_pct: 5 }), row({ symbol: "Z2", sector: "Gamma", change_pct: 5 }),
    row({ symbol: "U", sector: null, change_pct: 9 }),
  ];
  const s = sectorBreadth(rows);
  assert.deepEqual(s.map((x) => x.sector), ["Alpha", "Beta"], "Gamma (2 members) and unclassified are left out");
  assert.equal(s[0].advancePct, 100);
  assert.equal(s[1].advancePct, 25);
  assert.equal(s[1].avgChangePct, -0.5);
});

const day = (d: string, a: number, dec: number): BreadthDay => ({ d, advances: a, declines: dec, unchanged: 0, excluded: 0, compared: a + dec });

test("A/D line and McClellan Oscillator match a direct calculation", () => {
  const days = Array.from({ length: 120 }, (_, i) => day(`d${i}`, 100 + ((i * 37) % 60), 100 + ((i * 53) % 70)));
  const ad = adLine(days);
  let acc = 0;
  days.forEach((x, i) => assert.equal(ad[i], (acc += x.advances - x.declines)));
  const mc = mcclellan(days)!;
  // Independent EMA: seeded with the simple mean of the first n values.
  const refEma = (xs: number[], n: number) => {
    const out = xs.map(() => NaN);
    let p = xs.slice(0, n).reduce((a, b) => a + b, 0) / n;
    out[n - 1] = p;
    for (let i = n; i < xs.length; i++) out[i] = p = (2 / (n + 1)) * xs[i] + (1 - 2 / (n + 1)) * p;
    return out;
  };
  const rana = days.map((x) => ((x.advances - x.declines) / (x.advances + x.declines)) * 1000);
  const f = refEma(rana, 19), s = refEma(rana, 39);
  for (let i = 38; i < days.length; i++) assert.ok(Math.abs(mc.values[i] - (f[i] - s[i])) < 1e-9, `session ${i}`);
  assert.ok(Number.isNaN(mc.values[37]), "undefined until the 39-session EMA exists");
  // Ratio adjustment: doubling the universe does not move the oscillator.
  const doubled = mcclellan(days.map((x) => ({ ...x, advances: x.advances * 2, declines: x.declines * 2 })))!;
  for (let i = 38; i < days.length; i++) assert.ok(Math.abs(doubled.values[i] - mc.values[i]) < 1e-9);
  assert.equal(mcclellan(days.slice(0, MCCLELLAN_MIN_SESSIONS - 1)), null, "too little history");
  assert.ok(mcclellan(days.slice(0, MCCLELLAN_MIN_SESSIONS)));
  assert.equal(MCCLELLAN_MIN_SESSIONS, 78);
  // A session with no advances and no declines (all unchanged) inside the EMA seed counts as 0 net advance; it does
  // not blank the oscillator.
  const flat = days.slice(0, 100).map((x, i) => (i === 10 ? { ...x, advances: 0, declines: 0, unchanged: 50, compared: 50 } : x));
  const mf = mcclellan(flat)!;
  assert.equal(mf.rana[10], 0);
  assert.ok(mf.values.slice(38).every(Number.isFinite), "finite once both EMAs exist");
  const rf = flat.map((x) => (x.advances + x.declines ? ((x.advances - x.declines) / (x.advances + x.declines)) * 1000 : 0));
  const ff = refEma(rf, 19), sf = refEma(rf, 39);
  for (let i = 38; i < flat.length; i++) assert.ok(Math.abs(mf.values[i] - (ff[i] - sf[i])) < 1e-9, `flat session ${i}`);
  // The library EMA is the same seeded EMA.
  assert.ok(Math.abs(ema(rana, 19)[60] - f[60]) < 1e-9);
});

test("breadth divergence: bearish, bullish, none and insufficient data", () => {
  const n = DIVERGENCE_LOOKBACK + 5;
  const dates = Array.from({ length: n }, (_, i) => `d${i}`);
  const up = new Map(dates.map((d, i) => [d, 100 + i])); // benchmark at a new high on the last session
  const down = new Map(dates.map((d, i) => [d, 100 - i])); // ... at a new low
  const adFalling = dates.map((_, i) => 1000 - i * 10);
  const adRising = dates.map((_, i) => i * 10);
  assert.equal(breadthDivergence(dates, adFalling, up, "IDX")!.kind, "bearish");
  assert.equal(breadthDivergence(dates, adRising, up, "IDX")!.kind, "none", "A/D line confirms the high");
  assert.equal(breadthDivergence(dates, adRising, down, "IDX")!.kind, "bullish");
  assert.equal(breadthDivergence(dates, adFalling, down, "IDX")!.kind, "none");
  assert.match(breadthDivergence(dates, adFalling, up, "IDX")!.detail, /IDX closed at a 20-session high/);
  assert.equal(breadthDivergence(dates.slice(0, DIVERGENCE_LOOKBACK), adFalling, up, "IDX"), null, "too short");
  const stale = new Map(up);
  stale.delete(dates[n - 1]);
  assert.equal(breadthDivergence(dates, adFalling, stale, "IDX"), null, "benchmark missing the latest session");
  // A missing benchmark close inside the window makes it unavailable; the window never stretches into older
  // sessions. Here the A/D high sits on the gap session, so a stretched window would hide a bearish divergence.
  const gap = new Map(up);
  gap.delete(dates[n - 5]);
  assert.equal(breadthDivergence(dates, adRising.map((v, i) => (i === n - 5 ? 1e6 : v)), gap, "IDX"), null, "gap inside the window");
  const old = new Map(up);
  old.delete(dates[0]);
  assert.equal(breadthDivergence(dates, adFalling, old, "IDX")!.kind, "bearish", "a gap before the window does not matter");
});

test("squarify: areas proportional, tiles inside the box and not overlapping", () => {
  const sizes = [500, 300, 120, 80, 80, 40, 30, 20, 10, 5, 3, 1, 0, -4, NaN];
  const W = 640, H = 400;
  const tiles = squarify(sizes.map((s, i) => ({ size: s, item: i })), W, H);
  assert.equal(tiles.length, 12, "non-positive and non-finite sizes are dropped");
  const total = sizes.filter((s) => s > 0).reduce((a, b) => a + b, 0);
  for (const t of tiles) {
    assert.ok(Math.abs((t.w * t.h) / (W * H) - sizes[t.item] / total) < 1e-9, `area of ${t.item}`);
    assert.ok(t.x >= -1e-9 && t.y >= -1e-9 && t.x + t.w <= W + 1e-9 && t.y + t.h <= H + 1e-9);
  }
  for (let i = 0; i < tiles.length; i++) {
    for (let j = i + 1; j < tiles.length; j++) {
      const a = tiles[i], b = tiles[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(ox <= 1e-6 || oy <= 1e-6, `tiles ${a.item} and ${b.item} overlap`);
    }
  }
  const worst = Math.max(...tiles.slice(0, 4).map((t) => Math.max(t.w / t.h, t.h / t.w)));
  assert.ok(worst < 3, `large tiles stay near square (worst ${worst.toFixed(2)})`);
  assert.deepEqual(squarify([], 10, 10), []);
  assert.deepEqual(squarify([{ size: 1, item: 0 }], 0, 10), []);
});

test("heatmap metrics: values, sizes, scales and sector aggregation", () => {
  const r: HeatRow = { symbol: "A", name: "A", sector: "S", change_pct: 1.5, vol_chg_pct: 40, rel_vol: 2, turnover: 5e8, ret20: 6, recent_ca: false, fut_oi_chg_pct: 3, mcap: 1e11, has_derivatives: true };
  assert.equal(colourValue(r, "change_pct", null), 1.5);
  assert.equal(colourValue(r, "rel_strength", 2), 4);
  assert.equal(colourValue(r, "rel_strength", null), null, "no benchmark, no relative strength");
  assert.equal(colourValue({ ...r, recent_ca: true }, "rel_strength", 2), null, "unadjusted 20-session return after an action");
  assert.equal(sizeValue(r, "equal"), 1);
  assert.equal(sizeValue({ ...r, mcap: null }, "mcap"), null);
  assert.equal(sizeValue({ ...r, turnover: 0 }, "turnover"), null);
  assert.equal(intensity(2, { kind: "diverging", range: 4 }, 0), 0.5);
  assert.equal(intensity(-9, { kind: "diverging", range: 4 }, 0), -1);
  assert.ok(Math.abs(intensity(2, { kind: "ratio", range: 4 }, 0)! - 0.5) < 1e-12, "2× is half-way to 4× on a log scale");
  assert.ok(Math.abs(intensity(0.5, { kind: "ratio", range: 4 }, 0)! + 0.5) < 1e-12);
  assert.equal(intensity(null, { kind: "sequential" }, 10), null);
  assert.equal(intensity(10, { kind: "sequential" }, 10), 1);

  const st = (symbol: string, sector: string | null, value: number | null, size: number | null): HeatStock => ({ symbol, name: symbol, sector, value, size, changePct: value, fno: false });
  const stocks = [st("A", "S1", 2, 300), st("B", "S1", -1, 100), st("C", "S1", null, 50), st("D", "S1", 5, null), st("E", "S2", 1, 10), st("F", null, 9, 1000)];
  const mean = aggregateSectors(stocks, COLOUR_METRICS.find((m) => m.id === "change_pct")!);
  assert.deepEqual(mean.map((s) => s.sector), ["S1", "S2"], "largest first; unclassified left out");
  assert.equal(mean[0].size, 450, "members without a size are left out of the area");
  assert.equal(mean[0].value, (2 * 300 - 1 * 100) / 400, "size-weighted over members with value and size");
  assert.equal(mean[0].valued, 2);
  const sum = aggregateSectors(stocks, COLOUR_METRICS.find((m) => m.id === "turnover")!);
  assert.equal(sum[0].value, 1, "turnover sums");

  const none = { stats: false, futures: false };
  assert.match(metricUnavailable(SIZE_METRICS.find((m) => m.id === "mcap")!, none)!, /migration 015/);
  assert.match(metricUnavailable(COLOUR_METRICS.find((m) => m.id === "oi_chg_pct")!, none)!, /migration 004/);
  assert.equal(metricUnavailable(COLOUR_METRICS.find((m) => m.id === "change_pct")!, none), null);
  assert.match(groupUnavailable("industry")!, /basic-industry/);
  assert.equal(groupUnavailable("sector"), null);
  for (const m of [...COLOUR_METRICS, ...SIZE_METRICS]) assert.ok(m.explain.length > 40, m.id);
});

// ---------------------------------------------------------------- database: SQL vs direct evaluation

const N = 230;
const sessions = (() => {
  const out: string[] = [];
  const d = new Date("2026-01-05T00:00:00Z");
  while (out.length < N) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
})();
const LAST = sessions[N - 1];
const SYMS = Array.from({ length: 24 }, (_, i) => `SYB${String(i).padStart(2, "0")}`);
const SECTOR = (s: string) => { const i = Number(s.slice(3)); return i < 20 ? ["Synthetic A", "Synthetic B", "Synthetic C"][i % 3] : null; };
const NIFTY = SYMS.slice(0, 12);
// Corporate actions: SYB11 ex-bonus 30 sessions back, SYB12 ex-dividend (price-neutral), SYB13 ex-split on the last session.
const CA: Record<string, [number, string]> = { SYB11: [N - 30, "XB"], SYB12: [N - 20, "XD"], SYB13: [N - 1, "XS"] };
const ETF = "SYB09";

function series() {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const out: Record<string, { k: number; c: number; v: number }[]> = {};
  for (const s of SYMS) {
    const bars: { k: number; c: number; v: number }[] = [];
    let c = 50 + rnd() * 500;
    for (let k = 0; k < N; k++) {
      const trades = s === "SYB05" ? (N - 1 - k) % 3 === 0 : s === "SYB07" ? k >= 150 : true; // illiquid; new listing
      const step = rnd() - 0.5, v = Math.round(1e4 + rnd() * 1e6);
      if (!trades) continue;
      c = Math.max(1, c * (1 + step * 0.04) * (CA[s]?.[0] === k && CA[s][1] !== "XD" ? 0.5 : 1));
      if (rnd() < 0.04 && bars.length) c = bars[bars.length - 1].c; // unchanged session
      bars.push({ k, c: Math.round(c * 100) / 100, v });
    }
    out[s] = bars;
  }
  return out;
}

async function load(sql: Awaited<ReturnType<typeof freshDb>>, withStats: boolean) {
  const sr = series();
  await sql`INSERT INTO eod_days ${sql(sessions.map((d) => ({ exchange: "NSE", kind: "equity", d, status: "ok", rows: 1 })))}`;
  const candles = Object.entries(sr).flatMap(([s, bars]) => bars.map((b) => ({ series: `NSE:${s}`, d: sessions[b.k], o: b.c, h: b.c * 1.01, l: b.c * 0.99, c: b.c, v: b.v })));
  for (let i = 0; i < candles.length; i += 2000) await sql`INSERT INTO candles ${sql(candles.slice(i, i + 2000))}`;
  for (const [key, mul] of [["NIFTY 50", 1], ["NIFTY TOTAL MARKET", 0.7]] as const) {
    const idx = sessions.map((d, k) => ({ series: `NSEIDX:${key}`, d, o: 1, h: 1, l: 1, c: 1000 * mul + k * (k % 7 === 0 ? -3 : 2), v: 0 }));
    await sql`INSERT INTO candles ${sql(idx)}`;
  }
  await sql`INSERT INTO index_constituents ${sql([
    ...SYMS.filter(SECTOR).map((s) => ({ index_key: "NIFTY TOTAL MARKET", symbol: s, name: s, industry: SECTOR(s) })),
    ...NIFTY.map((s) => ({ index_key: "NIFTY 50", symbol: s, name: s, industry: SECTOR(s) })),
  ])}`;
  for (const [s, bars] of Object.entries(sr)) {
    const last = bars[bars.length - 1];
    if (last.k !== N - 1) continue; // the snapshot holds stocks that traded on the latest session
    const cs = bars.map((b) => b.c);
    const e = (n: number) => { const v = ema(cs, n)[cs.length - 1]; return Number.isFinite(v) ? v : null; };
    const ret20 = cs.length > 20 ? (cs[cs.length - 1] / cs[cs.length - 21] - 1) * 100 : null;
    await sql`INSERT INTO screener_snapshot (symbol, d, name, close, change_pct, volume, rel_vol, high52, low52, ema20, ema50, ema200, ret20, bars, has_derivatives)
              VALUES (${s}, ${LAST}, ${`${s} SYNTHETIC LTD`}, ${last.c}, 0, ${last.v}, ${1 + (Number(s.slice(3)) % 5) / 2}, ${Math.max(...cs)}, ${Math.min(...cs)},
                      ${e(20)}, ${e(50)}, ${e(200)}, ${ret20}, ${bars.length}, ${Number(s.slice(3)) % 2 === 0})`;
    if (withStats) {
      await sql`INSERT INTO equity_day_stats (symbol, d, series, prev_close, turnover, mcap, is_etf, corp_ind)
                VALUES (${s}, ${LAST}, 'EQ', ${bars[bars.length - 2].c}, ${last.c * last.v}, ${1e9 * (1 + Number(s.slice(3)))}, ${s === ETF}, ${CA[s]?.[0] === N - 1 ? CA[s][1] : null})`;
    }
  }
  if (withStats) {
    for (const [s, [k, code]] of Object.entries(CA)) if (k !== N - 1) await sql`INSERT INTO equity_day_stats (symbol, d, corp_ind) VALUES (${s}, ${sessions[k]}, ${code})`;
  }
  return sr;
}

/** Direct evaluation of the documented history rule. */
function reference(sr: ReturnType<typeof series>, members: string[], window: number, withStats: boolean): BreadthDay[] {
  const from = N - window;
  const out: BreadthDay[] = [];
  for (let k = from; k < N; k++) {
    let a = 0, dn = 0, u = 0, x = 0, any = false;
    for (const s of members) {
      const bars = sr[s];
      const i = bars.findIndex((b) => b.k === k);
      if (i <= 0) continue;
      any = true;
      if (withStats && CA[s]?.[0] === k && CA[s][1] !== "XD") { x++; continue; }
      const c = bars[i].c, pc = bars[i - 1].c;
      if (c > pc) a++; else if (c < pc) dn++; else u++;
    }
    if (any) out.push({ d: sessions[k], advances: a, declines: dn, unchanged: u, excluded: x, compared: a + dn + u });
  }
  return out;
}

test("breadth history, snapshot and heatmap match a direct evaluation (synthetic DB, migrations applied)", { skip: noDbReason }, async () => {
  const sql = await freshDb("mkt_breadth");
  try {
    const sr = await load(sql, true);
    const market = SYMS.filter((s) => s !== ETF);
    const full = await computeBreadthHistory(sql, MARKET_UNIVERSE, HISTORY_SESSIONS);
    assert.deepEqual(full, reference(sr, market, Math.min(HISTORY_SESSIONS, N), true));
    assert.ok(full.some((x) => x.excluded > 0) && full.some((x) => x.unchanged > 0), "fixture exercises exclusions and unchanged sessions");
    assert.deepEqual(await computeBreadthHistory(sql, "NIFTY 50", 100), reference(sr, NIFTY, 100, true));
    // Any window gives the same counts for a session (the illiquid SYB05 is compared with its last traded close).
    const short = await computeBreadthHistory(sql, MARKET_UNIVERSE, RECOMPUTE_SESSIONS);
    assert.deepEqual(short, full.slice(-RECOMPUTE_SESSIONS));
    // One pass for several universes equals one universe at a time.
    const many = await computeBreadthHistories(sql, [MARKET_UNIVERSE, "NIFTY 50", "NIFTY TOTAL MARKET"], 60);
    for (const u of [MARKET_UNIVERSE, "NIFTY 50", "NIFTY TOTAL MARKET"]) assert.deepEqual(many.get(u), await computeBreadthHistory(sql, u, 60), u);

    // Current session from the shared scope agrees with the history and with the movers.
    const snap = await breadthSnapshot(sql, {});
    const lastDay = full[full.length - 1];
    assert.equal(snap.asOf, LAST);
    assert.deepEqual([snap.counts.advances, snap.counts.declines, snap.counts.unchanged, snap.counts.excludedCorporateAction],
      [lastDay.advances, lastDay.declines, lastDay.unchanged, lastDay.excluded]);
    assert.equal(snap.counts.excludedCorporateAction, 1, "SYB13 ex-split on the session");
    assert.equal((await queryEquities(sql, { filters: {}, category: "gainers", limit: 1 })).total, snap.counts.advances);
    assert.equal((await queryEquities(sql, { filters: {}, category: "losers", limit: 1 })).total, snap.counts.declines);
    assert.equal((await queryEquities(sql, { filters: {}, category: "high52", limit: 1 })).total, snap.counts.newHighs);
    assert.ok(!snap.sectors.some((s) => s.members < 3));
    const n50 = await breadthSnapshot(sql, { index: "NIFTY 50" });
    assert.equal(n50.counts.members, NIFTY.filter((s) => sr[s].at(-1)!.k === N - 1 && s !== ETF).length);
    assert.equal((await breadthSnapshot(sql, {}, { symbols: ["SYB00", "SYB01"] })).counts.members, 2);
    assert.equal((await breadthSnapshot(sql, {}, { symbols: [] })).counts.members, 0);

    // The AI dashboard reads the same engine.
    const dash = await dashboardData(sql);
    assert.deepEqual([dash.breadth!.advances, dash.breadth!.declines, dash.breadth!.newHighs], [snap.counts.advances, snap.counts.declines, snap.counts.newHighs]);
    assert.equal(dash.breadth!.above200, snap.counts.above.ema200.above);

    // Storage: first refresh fills the full history, later refreshes recompute the recent window; load reads it.
    assert.equal((await loadBreadthHistory(sql, MARKET_UNIVERSE)).source, "computed");
    const r1 = await refreshBreadthHistory(sql, ["NIFTY 50", "NIFTY TOTAL MARKET", "NIFTY BANK"]);
    assert.equal(r1.universes, 3, "market plus the two loaded lists (NIFTY BANK has none)");
    const stored = await loadBreadthHistory(sql, MARKET_UNIVERSE);
    assert.equal(stored.source, "stored");
    assert.deepEqual(stored.days, full);
    const r2 = await refreshBreadthHistory(sql, ["NIFTY 50", "NIFTY TOTAL MARKET"]);
    assert.equal(r2.rows, 3 * RECOMPUTE_SESSIONS);
    assert.deepEqual((await loadBreadthHistory(sql, "NIFTY 50")).days, await computeBreadthHistory(sql, "NIFTY 50", HISTORY_SESSIONS));
    // A stored history that is behind the latest session is not served.
    await sql`DELETE FROM market_breadth_daily WHERE universe = ${MARKET_UNIVERSE} AND d = ${LAST}`;
    assert.equal((await loadBreadthHistory(sql, MARKET_UNIVERSE)).source, "computed");
    await assert.rejects(storeBreadthHistory(sql, "X", [{ d: LAST, advances: 1, declines: 1, unchanged: 1, excluded: 0, compared: 5 }], "x"), /check/i);
    assert.deepEqual((await refreshBreadthHistory(sql, ["NIFTY 50", "NIFTY TOTAL MARKET"])).rebuilt, [MARKET_UNIVERSE], "a universe short of the latest session is rebuilt");
    // A constituent refresh changes the membership: the stored history is not served, and the next refresh
    // recomputes that universe in full (older rows from the previous membership are removed).
    await sql`DELETE FROM index_constituents WHERE index_key = 'NIFTY 50' AND symbol = 'SYB03'`;
    assert.equal((await loadBreadthHistory(sql, "NIFTY 50")).source, "computed");
    assert.equal((await loadBreadthHistory(sql, MARKET_UNIVERSE)).source, "stored", "other universes unaffected");
    const r3 = await refreshBreadthHistory(sql, ["NIFTY 50", "NIFTY TOTAL MARKET"]);
    assert.deepEqual(r3.rebuilt, ["NIFTY 50"]);
    const n50h = await loadBreadthHistory(sql, "NIFTY 50");
    assert.equal(n50h.source, "stored");
    assert.deepEqual(n50h.days, reference(sr, NIFTY.filter((x) => x !== "SYB03"), Math.min(HISTORY_SESSIONS, N), true));
    const [{ m }] = await sql<{ m: number }[]>`SELECT count(DISTINCT membership)::int AS m FROM market_breadth_daily WHERE universe = 'NIFTY 50'`;
    assert.equal(m, 1);
    // The ETF list defines the market universe: a change to it invalidates the market history too.
    await sql`UPDATE equity_day_stats SET is_etf = true WHERE symbol = 'SYB08' AND d = ${LAST}`;
    assert.equal((await loadBreadthHistory(sql, MARKET_UNIVERSE)).source, "computed");
    assert.deepEqual((await refreshBreadthHistory(sql, ["NIFTY 50", "NIFTY TOTAL MARKET"])).rebuilt, [MARKET_UNIVERSE]);
    await sql`UPDATE equity_day_stats SET is_etf = false WHERE symbol = 'SYB08' AND d = ${LAST}`;
    await refreshBreadthHistory(sql, ["NIFTY 50", "NIFTY TOTAL MARKET"]);
    // A newer session without a PR bundle: the snapshot build writes ATR-only stats rows (no series, no ETF flag).
    // The ETF list stays the last loaded one: same market history, same fingerprint, no rebuild, ETF still excluded.
    const NEXT = "2099-01-01";
    await sql`INSERT INTO equity_day_stats (symbol, d, atr_ratio) VALUES (${ETF}, ${NEXT}, 1), ('SYB00', ${NEXT}, 1)`;
    assert.deepEqual(await computeBreadthHistory(sql, MARKET_UNIVERSE, HISTORY_SESSIONS), full);
    assert.equal((await loadBreadthHistory(sql, MARKET_UNIVERSE)).source, "stored");
    assert.deepEqual((await refreshBreadthHistory(sql, ["NIFTY 50", "NIFTY TOTAL MARKET"])).rebuilt, []);
    await sql`UPDATE screener_snapshot SET d = ${NEXT} WHERE symbol = ${ETF}`;
    await sql`UPDATE screener_snapshot SET d = ${NEXT} WHERE symbol <> ${ETF}`;
    const etfRow = (await queryEquities(sql, { filters: { etf: "only" }, limit: 5 })).rows.map((r) => r.symbol);
    assert.deepEqual(etfRow, [ETF], "the current-session scope also keeps the last loaded ETF list");
    await sql`UPDATE screener_snapshot SET d = ${LAST}`;
    await sql`DELETE FROM equity_day_stats WHERE d = ${NEXT}`;
    // More than RECOMPUTE_SESSIONS sessions ingested without a refresh: the stored history stops 40 sessions back.
    // The update window alone would leave a gap, so the refresh rebuilds; a gap is never served.
    await sql`DELETE FROM market_breadth_daily WHERE universe = ${MARKET_UNIVERSE} AND d > ${sessions[N - 41]}`;
    assert.deepEqual((await refreshBreadthHistory(sql, ["NIFTY 50", "NIFTY TOTAL MARKET"])).rebuilt, [MARKET_UNIVERSE]);
    assert.deepEqual((await loadBreadthHistory(sql, MARKET_UNIVERSE)).days, full);
    await sql`DELETE FROM market_breadth_daily WHERE universe = ${MARKET_UNIVERSE} AND d = ${sessions[N - 60]}`;
    assert.equal((await loadBreadthHistory(sql, MARKET_UNIVERSE)).source, "computed", "a hole inside the stored history is not served");
    assert.deepEqual((await refreshBreadthHistory(sql, ["NIFTY 50", "NIFTY TOTAL MARKET"])).rebuilt, [MARKET_UNIVERSE]);
    assert.deepEqual((await refreshBreadthHistory(sql, ["NIFTY 50", "NIFTY TOTAL MARKET"])).rebuilt, [], "complete again");
    await sql`INSERT INTO index_constituents (index_key, symbol, name, industry) VALUES ('NIFTY 50', 'SYB03', 'SYB03', ${SECTOR("SYB03")})`;

    // Heatmap: sector tiles weighted by market cap, against a direct evaluation.
    const hm = await runHeatmapQuery(sql, { filters: {}, colour: "change_pct", size: "mcap", group: "sector" });
    assert.equal(hm.unavailable, null);
    const live = SYMS.filter((s) => s !== ETF && sr[s].at(-1)!.k === N - 1);
    for (const sec of ["Synthetic A", "Synthetic B", "Synthetic C"]) {
      const ms = live.filter((s) => SECTOR(s) === sec);
      const val = ms.filter((s) => CA[s]?.[0] !== N - 1 || CA[s][1] === "XD").map((s) => {
        const b = sr[s];
        return { ch: (b.at(-1)!.c / b.at(-2)!.c - 1) * 100, w: 1e9 * (1 + Number(s.slice(3))) };
      });
      const t = hm.sectors.find((x) => x.sector === sec)!;
      assert.equal(t.members, ms.length, sec);
      assert.ok(Math.abs(t.value! - val.reduce((a, x) => a + x.ch * x.w, 0) / val.reduce((a, x) => a + x.w, 0)) < 1e-9, sec);
      assert.equal(t.size, ms.reduce((a, s) => a + 1e9 * (1 + Number(s.slice(3))), 0));
    }
    assert.equal(hm.coverage.unclassified, live.filter((s) => !SECTOR(s)).length);
    // Drill-down: one sector's stocks; stock tiles largest first.
    const drill = await runHeatmapQuery(sql, { filters: {}, colour: "change_pct", size: "mcap", group: "sector", sector: "Synthetic B" });
    assert.equal(drill.group, "stock");
    assert.deepEqual(drill.stocks.map((s) => s.symbol), live.filter((s) => SECTOR(s) === "Synthetic B").sort((a, b) => Number(b.slice(3)) - Number(a.slice(3))));
    // Relative strength against the universe's own index when stored.
    const rs = await runHeatmapQuery(sql, { filters: { index: "NIFTY 50" }, colour: "rel_strength", size: "equal", group: "stock" });
    assert.equal(rs.benchmark!.name, "NIFTY 50");
    assert.equal(rs.benchmark!.ret20, await indexRet20(sql, "NIFTY 50", LAST));
    assert.equal(rs.stocks.find((s) => s.symbol === "SYB11")!.value, null, "ex-bonus inside 90 days: no relative strength");
    const s00 = sr.SYB00.map((b) => b.c);
    assert.ok(Math.abs(rs.stocks.find((s) => s.symbol === "SYB00")!.value! - ((s00.at(-1)! / s00.at(-21)! - 1) * 100 - rs.benchmark!.ret20!)) < 1e-9);
    // The illiquid SYB05 is measured over the same sessions as the index: from its last close on or before the
    // window start, not from its own 21st-last bar (which lies far earlier).
    const s05 = sr.SYB05, start = N - 21;
    const from05 = s05.filter((b) => b.k <= start).at(-1)!.c;
    assert.notEqual(from05, s05.at(-21)!.c, "fixture: own-bar window differs from the session window");
    assert.ok(Math.abs(rs.stocks.find((s) => s.symbol === "SYB05")!.value! - ((s05.at(-1)!.c / from05 - 1) * 100 - rs.benchmark!.ret20!)) < 1e-9);
    const idx50 = await sql<{ c: number }[]>`SELECT c FROM candles WHERE series = 'NSEIDX:NIFTY 50' AND d IN (${sessions[start]}, ${LAST}) ORDER BY d`;
    assert.ok(Math.abs(rs.benchmark!.ret20! - (idx50[1].c / idx50[0].c - 1) * 100) < 1e-9);
    const mk = await runHeatmapQuery(sql, { filters: {}, colour: "rel_strength", size: "equal", group: "sector" });
    assert.equal(mk.benchmark!.name, "NIFTY TOTAL MARKET");
    assert.match((await runHeatmapQuery(sql, { filters: {}, colour: "change_pct", size: "mcap", group: "industry" })).unavailable!, /basic-industry/);
    assert.match((await runHeatmapQuery(sql, { filters: {}, colour: "oi_chg_pct", size: "mcap", group: "sector" })).unavailable ?? "ok", /ok/, "fo_futures migrated");

    // A stock with no PR row that skipped the previous session is still compared with its last traded close.
    await sql`DELETE FROM equity_day_stats WHERE symbol = 'SYB05' AND d = ${LAST}`;
    const noPr = await breadthSnapshot(sql, {});
    assert.deepEqual([noPr.counts.advances, noPr.counts.declines, noPr.counts.unchanged], [lastDay.advances, lastDay.declines, lastDay.unchanged]);
    const p05 = sr.SYB05;
    const w05 = (await queryEquities(sql, { filters: {}, limit: 50 })).rows.find((r) => r.symbol === "SYB05")!;
    assert.equal(w05.prevClose, p05.at(-2)!.c);
    assert.equal(w05.prevCloseSource, "candles");

    // Benchmark returns end on the snapshot session: an index behind it is not used.
    await sql`DELETE FROM candles WHERE series = 'NSEIDX:NIFTY 50' AND d = ${LAST}`;
    assert.equal(await indexRet20(sql, "NIFTY 50", LAST), null);
    const fb = await runHeatmapQuery(sql, { filters: { index: "NIFTY 50" }, colour: "rel_strength", size: "equal", group: "stock" });
    assert.equal(fb.benchmark!.name, "NIFTY TOTAL MARKET", "falls back to the broad index for the same session");
    await sql`DELETE FROM candles WHERE series = 'NSEIDX:NIFTY TOTAL MARKET' AND d = ${LAST}`;
    const gone = await runHeatmapQuery(sql, { filters: { index: "NIFTY 50" }, colour: "rel_strength", size: "equal", group: "stock" });
    assert.match(gone.unavailable!, /20 sessions ending/);
    assert.equal(gone.stocks.length, 0);
  } finally {
    await sql.end();
  }
});

test("without migrations 015/016: history computed on request, refresh is a no-op, PR-based metrics unavailable", { skip: noDbReason }, async () => {
  const { sql } = await scratchDb("mkt_breadth_nomig", { migrate: false });
  try {
    const sr = await load(sql, false);
    const h = await loadBreadthHistory(sql, MARKET_UNIVERSE);
    assert.equal(h.source, "computed");
    assert.deepEqual(h.days, reference(sr, SYMS, Math.min(HISTORY_SESSIONS, N), false), "no ETF list and no action flags without the PR table");
    assert.deepEqual(await refreshBreadthHistory(sql, ["NIFTY 50"]), { universes: 0, rows: 0, rebuilt: [] });
    assert.deepEqual(await storeBreadthHistory(sql, MARKET_UNIVERSE, h.days, "x"), 0);
    const snap = await breadthSnapshot(sql, {});
    // Without the PR bundle the previous close comes from candles: the illiquid SYB05 (no trade on the previous
    // session) is still compared with its last traded close, so the snapshot equals the history's last day.
    const hl = h.days.at(-1)!;
    assert.deepEqual([snap.counts.advances, snap.counts.declines, snap.counts.unchanged], [hl.advances, hl.declines, hl.unchanged]);
    assert.equal(snap.counts.noPreviousClose, 0);
    const hm = await runHeatmapQuery(sql, { filters: {}, colour: "change_pct", size: "mcap", group: "sector" });
    assert.match(hm.unavailable!, /migration 015/);
    assert.equal((await runHeatmapQuery(sql, { filters: {}, colour: "change_pct", size: "equal", group: "sector" })).unavailable, null);
  } finally {
    await sql.end();
  }
});

test("migration 016 is registered, not auto-applied, and the end-of-day job refreshes breadth", () => {
  assert.ok(MIGRATIONS.some((m) => m.id === "016-market-breadth"));
  const schema = readFileSync(new URL("../lib/schema.ts", import.meta.url), "utf8");
  assert.ok(!schema.includes("market_breadth_daily"), "not in the auto-applied schema");
  const eod = readFileSync(new URL("../lib/eod.ts", import.meta.url), "utf8");
  assert.match(eod, /refreshBreadthHistory\(sql, Object\.keys\(CONSTITUENT_FILES\)\)/);
  for (const f of ["../lib/intelligence/dashboard.ts", "../lib/analysis.ts"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.match(src, /breadthSnapshot\(/, `${f} uses the shared breadth engine`);
    assert.ok(!/count\(\*\) FILTER \(WHERE change_pct > 0\)/.test(src), `${f} has no second breadth calculation`);
  }
});
