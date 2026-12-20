// WP2 (MKT-02 indices and ticker strips, MKT-03 sectors). Pure functions are checked against hand-worked values;
// the SQL against a generated SYNTHETIC index calendar (made-up closes on index names; never market data).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { freshDb, noDbReason } from "./helpers/test-db.ts";
import {
  PERF_PERIODS, RS_BENCHMARK, hasConstituentList, indexHistory, indexPerformance, indexTechnicals, indexUnderlying, indexUniverse,
  perfAnchors, relativePerf, relativeStrengthLine, type Perf,
} from "../lib/market/indices.ts";
import { indexCategory } from "../lib/index-catalog.ts";
import { ema, rsi } from "../lib/ta/indicators.ts";

// ---------------------------------------------------------------- pure

test("periods: fixed session counts, YTD from the previous year's last session", () => {
  assert.deepEqual(PERF_PERIODS.map((p) => [p.id, p.sessions]), [["1d", 1], ["1w", 5], ["1m", 21], ["3m", 63], ["6m", 126], ["ytd", null], ["1y", 252]]);
  assert.equal(RS_BENCHMARK, "NIFTY 50");
});

test("relativeStrengthLine: ratio on common sessions only, rebased to 100", () => {
  const a = { dates: ["d1", "d2", "d3", "d4"], closes: [100, 110, 120, 90] };
  const b = { dates: ["d1", "d3", "d4"], closes: [50, 50, 60] }; // no d2
  const r = relativeStrengthLine(a, b);
  assert.deepEqual(r.dates, ["d1", "d3", "d4"]);
  assert.deepEqual(r.values.map((v) => +v.toFixed(6)), [100, 120, 75]);
  assert.deepEqual(relativeStrengthLine(a, { dates: [], closes: [] }), { dates: [], values: [] });
});

test("relativePerf: difference in percentage points, null when either side is missing", () => {
  const p = Object.fromEntries(PERF_PERIODS.map((x) => [x.id, 5])) as Perf;
  const b = { ...p, "1d": 2, "1y": null };
  const r = relativePerf(p, b);
  assert.equal(r["1d"], 3);
  assert.equal(r["1m"], 0);
  assert.equal(r["1y"], null);
});

test("indexTechnicals: EMAs and RSI from the shared indicators; 52-week range needs a full year", () => {
  const closes = Array.from({ length: 300 }, (_, i) => 100 + i + 10 * Math.sin(i / 7));
  const t = indexTechnicals(closes)!;
  const n = closes.length;
  assert.equal(t.ema20, ema(closes, 20)[n - 1]);
  assert.equal(t.ema200, ema(closes, 200)[n - 1]);
  assert.equal(t.rsi14, rsi(closes, 14)[n - 1]);
  const year = closes.slice(-252);
  assert.equal(t.high52, Math.max(...year));
  assert.equal(t.low52, Math.min(...year));
  assert.equal(t.fromHigh52Pct, (closes[n - 1] / Math.max(...year) - 1) * 100);
  assert.equal(t.trend, "up", "a steady rise stacks close > EMA20 > EMA50 > EMA200");
  const highs = closes.map((c, i) => c + 3 + (i % 5)), lows = closes.map((c, i) => c - 2 - (i % 3));
  const r = indexTechnicals(closes, highs, lows)!;
  assert.equal(r.high52, Math.max(...highs.slice(-252)), "52-week range from the bars' highs, not closes");
  assert.equal(r.low52, Math.min(...lows.slice(-252)));
  assert.equal(r.fromLow52Pct, (closes[n - 1] / Math.min(...lows.slice(-252)) - 1) * 100);
  assert.equal(r.ema20, t.ema20, "EMAs stay on closes");
  const short = indexTechnicals(closes.slice(0, 100))!;
  assert.equal(short.high52, null, "fewer than 252 sessions: no 52-week range");
  assert.equal(short.ema200, null);
  assert.equal(indexTechnicals([]), null);
});

test("catalogue helpers: F&O underlyings, constituent lists, families", () => {
  assert.equal(indexUnderlying("NIFTY BANK"), "BANKNIFTY");
  assert.equal(indexUnderlying("NIFTY AUTO"), null);
  assert.equal(hasConstituentList("NIFTY 50"), true);
  assert.equal(hasConstituentList("toString"), false, "own keys only");
  assert.equal(indexCategory("NIFTY AUTO"), "Sectoral");
  assert.equal(indexCategory("INDIA VIX"), "Volatility & derivatives");
});

// ---------------------------------------------------------------- database

/** Weekday sessions ending on `end`, oldest first. */
function weekdays(end: string, n: number): string[] {
  const out: string[] = [];
  const d = new Date(`${end}T00:00:00Z`);
  while (out.length < n) {
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) out.unshift(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out;
}

test("index universe, anchors, exact-date performance, stale and gapped indices (synthetic DB)", { skip: noDbReason }, async () => {
  const sql = await freshDb("mkt_indices");
  try {
    const days = weekdays("2026-03-10", 300);
    await sql`INSERT INTO eod_days ${sql(days.map((d) => ({ exchange: "NSE", kind: "index", d, status: "ok", rows: 4 })))}`;
    // An equity-only session must not move the index calendar.
    await sql`INSERT INTO eod_days ${sql([{ exchange: "NSE", kind: "equity", d: "2026-03-11", status: "ok", rows: 1 }])}`;
    const close = { "NIFTY 50": (i: number) => 1000 + i, "NIFTY AUTO": (i: number) => 500 * (1 + 0.002 * i), "NIFTY STALEX": (i: number) => 10 + i, "NIFTY GAPPY": (i: number) => 100 + i };
    const rows: { series: string; d: string; o: number; h: number; l: number; c: number; v: number }[] = [];
    days.forEach((d, i) => {
      for (const [k, f] of Object.entries(close)) {
        if (k === "NIFTY STALEX" && i >= days.length - 3) continue; // stopped printing 3 sessions ago
        if (k === "NIFTY GAPPY" && i === days.length - 1 - 21) continue; // no print on the 1M anchor
        const c = f(i);
        rows.push({ series: `NSEIDX:${k}`, d, o: c, h: c, l: c, c, v: 0 });
      }
    });
    for (let i = 0; i < rows.length; i += 2000) await sql`INSERT INTO candles ${sql(rows.slice(i, i + 2000))}`;
    const last = days.length - 1;
    await sql`INSERT INTO market_indices ${sql([
      { key: "NIFTY 50", name: "Nifty 50", exchange: "NSE", last_d: days[last], close: close["NIFTY 50"](last), change_pct: 0.1, pe: 22, pb: 3.5, div_yield: 1.2 },
      { key: "NIFTY AUTO", name: "Nifty Auto", exchange: "NSE", last_d: days[last], close: close["NIFTY AUTO"](last), change_pct: 0.2, pe: null, pb: null, div_yield: null },
      { key: "NIFTY STALEX", name: "Nifty Stalex", exchange: "NSE", last_d: days[last - 3], close: 1, change_pct: 0, pe: null, pb: null, div_yield: null },
      { key: "NIFTY GAPPY", name: "Nifty Gappy", exchange: "NSE", last_d: days[last], close: 1, change_pct: 0, pe: null, pb: null, div_yield: null },
      { key: "SENSEX", name: "Sensex", exchange: "BSE", last_d: days[last], close: 1, change_pct: 0, pe: null, pb: null, div_yield: null },
    ])}`;

    const a = (await perfAnchors(sql))!;
    assert.equal(a.asOf, "2026-03-10", "the index calendar, not the later equity session");
    for (const p of PERF_PERIODS) if (p.sessions !== null) assert.equal(a.dates[p.id], days[last - p.sessions], p.id);
    assert.equal(a.dates.ytd, days.filter((d) => d < "2026-01-01").at(-1), "YTD from the last session of 2025");

    const perf = await indexPerformance(sql, null, a);
    const exp = (k: keyof typeof close, from: string) => (close[k](last) / close[k](days.indexOf(from)) - 1) * 100;
    for (const p of PERF_PERIODS) assert.ok(Math.abs(perf.get("NIFTY AUTO")![p.id]! - exp("NIFTY AUTO", a.dates[p.id]!)) < 1e-9, p.id);
    assert.deepEqual(Object.values(perf.get("NIFTY STALEX")!), PERF_PERIODS.map(() => null), "no close on the latest session: every period n/a");
    const g = perf.get("NIFTY GAPPY")!;
    assert.equal(g["1m"], null, "no close on the anchor date: n/a, never a neighbouring session");
    assert.ok(g["1w"] !== null && g["3m"] !== null);
    const only = await indexPerformance(sql, ["NIFTY AUTO"], a);
    assert.deepEqual([...only.keys()], ["NIFTY AUTO"]);

    const u = await indexUniverse(sql);
    assert.deepEqual(u.indices.map((i) => i.key), ["NIFTY 50", "NIFTY AUTO", "NIFTY GAPPY", "NIFTY STALEX"], "NSE only");
    const by = new Map(u.indices.map((i) => [i.key, i]));
    assert.equal(by.get("NIFTY STALEX")!.stale, true);
    assert.equal(by.get("NIFTY AUTO")!.stale, false);
    assert.equal(by.get("NIFTY AUTO")!.category, "Sectoral");
    assert.equal(by.get("NIFTY 50")!.underlying, "NIFTY");
    assert.equal(by.get("NIFTY 50")!.constituents, true);
    assert.equal(by.get("NIFTY 50")!.pe, 22);

    const h = await indexHistory(sql, "NIFTY AUTO", 10);
    assert.deepEqual(h.dates, days.slice(-10));
    assert.deepEqual(h.highs, h.closes, "synthetic bars have h = c");
    const h2 = await indexHistory(sql, "NIFTY AUTO", 5, days[last - 2]);
    assert.equal(h2.dates.at(-1), days[last - 2], "bounded by asOf");
  } finally {
    await sql.end();
  }
});

test("empty database: no anchors, every index n/a and stale", { skip: noDbReason }, async () => {
  const sql = await freshDb("mkt_indices_empty");
  try {
    assert.equal(await perfAnchors(sql), null);
    await sql`INSERT INTO market_indices ${sql([{ key: "NIFTY AUTO", name: "Nifty Auto", exchange: "NSE", last_d: null, close: null, change_pct: null, pe: null, pb: null, div_yield: null }])}`;
    const u = await indexUniverse(sql);
    assert.equal(u.asOf, null);
    assert.equal(u.indices[0].stale, true);
    assert.equal(u.indices[0].perf["1d"], null);
  } finally {
    await sql.end();
  }
});

// ---------------------------------------------------------------- wiring

test("ticker strips replace the fixed ticker bar; routes and pages are wired", () => {
  assert.equal(existsSync("components/ticker-bar.tsx"), false);
  assert.equal(existsSync("app/api/markets/ticker/route.ts"), false);
  const layout = readFileSync("app/(terminal)/layout.tsx", "utf8");
  assert.match(layout, /<TickerStrips \/>/);
  const strips = readFileSync("components/ticker-strips.tsx", "utf8");
  for (const s of ["primary", "sectoral", "global"]) assert.match(strips, new RegExp(`id: "${s}"`));
  assert.match(strips, /ticker-pause/);
  assert.match(strips, /txp\.tickers/);
  const svc = readFileSync("lib/market/service.ts", "utf8");
  assert.match(svc, /indexCategory\(k\) === "Sectoral"/, "sectoral strip is every sectoral index in the file, not a fixed list");
  assert.match(svc, /GLOBAL_STRIP_UNAVAILABLE/);
  assert.match(svc, /while \(all\.rows\.length < all\.total\)/, "index detail pages through every member (lists over 500 are not truncated)");
  assert.match(strips, /hidden=\{s\.id === "sectoral" \? config\.hidden : \[\]\}/, "sectoral hide choices do not hide dashboard indices");
  assert.match(strips, /scroll \? "overflow-hidden" : "overflow-x-auto"/, "a strip that does not animate can still be scrolled");
  assert.match(readFileSync("app/api/markets/index-detail/route.ts", "utf8"), /Unknown NSE index\./);
  assert.match(readFileSync("app/(terminal)/markets/indices/page.tsx", "utf8"), /<IndexHub \/>/);
  assert.match(readFileSync("app/(terminal)/markets/sectors/page.tsx", "utf8"), /<IndexHub category="Sectoral" \/>/);
  assert.match(readFileSync("components/terminal-nav.tsx", "utf8"), /"\/markets\/sectors"/);
  const detail = readFileSync("app/(terminal)/markets/indices/[key]/page.tsx", "utf8");
  assert.match(detail, /try \{ k = decodeURIComponent\(raw\); \} catch/, "a literal % in an index name must not crash the page");
});
