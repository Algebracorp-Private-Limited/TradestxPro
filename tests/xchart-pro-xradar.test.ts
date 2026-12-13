// B.54 — XMarket Radar (original TradestXPro methodology).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { abnormalSeries, ewmaVol, parseSymbols, pressureSeries, radarFeatures, rankUniverse, FEATURES, RADAR_LIMITS } from "../lib/xchart-pro/studies/xradar.ts";
import { periodsPerYear, runRadar } from "../lib/xchart-pro/studies/xradar-run.ts";
import type { OBar } from "../lib/xchart-pro/analytics/core.ts";
import type { OiData } from "../lib/xchart-pro/oi-store.ts";

const T0 = 1_700_000_000 - (1_700_000_000 % 86400) - 19800 + 9 * 3600 + 15 * 60; // a 09:15 IST bar
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function series(n: number, seed: number, drift = 0): OBar[] {
  const r = rng(seed), out: OBar[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p, c = o * (1 + drift + (r() - 0.5) * 0.02), h = Math.max(o, c) * (1 + r() * 0.005), l = Math.min(o, c) * (1 - r() * 0.005);
    out.push({ t: T0 + i * 86400, o, h, l, c, v: Math.round(1000 + r() * 500) });
    p = c;
  }
  return out;
}

test("pressure: closes at the high are all buying, at the low all selling; h = l contributes nothing", () => {
  const up: OBar[] = Array.from({ length: 20 }, (_, i) => ({ t: i, o: 10, h: 11, l: 9, c: 11, v: 100 }));
  const p = pressureSeries(up);
  assert.equal(p.buy[19], 1); assert.equal(p.sell[19], 0);
  const flat: OBar[] = up.map((b) => ({ ...b, h: 10, l: 10, c: 10 }));
  assert.equal(pressureSeries(flat).buy[19], 0);
  const mid: OBar[] = up.map((b) => ({ ...b, c: 10 }));
  assert.equal(pressureSeries(mid).buy[19], 0);
  assert.ok(Number.isNaN(p.buy[18]), "needs a full window");
});

test("features are causal: adding later bars never changes an earlier bar's feature series", () => {
  const bars = series(300, 4);
  const full = { p: pressureSeries(bars), e: ewmaVol(bars), a: abnormalSeries(bars) };
  const pre = bars.slice(0, 200);
  const part = { p: pressureSeries(pre), e: ewmaVol(pre), a: abnormalSeries(pre) };
  assert.deepEqual(part.p.buy, full.p.buy.slice(0, 200));
  assert.deepEqual(part.e, full.e.slice(0, 200));
  assert.deepEqual(part.a, full.a.slice(0, 200));
  const r = radarFeatures("NSE:X", "X", pre, { intraday: false });
  const r2 = radarFeatures("NSE:X", "X", bars.slice(0, 200), { intraday: false });
  assert.deepEqual(r, r2);
});

test("a volume spike raises relative volume and abnormal z alerts; trend and conflicts are reported", () => {
  const bars = series(260, 9, 0.004);
  bars[259] = { ...bars[259], v: 20_000 };
  const r = radarFeatures("NSE:UP", "Up", bars, { intraday: false });
  assert.equal(r.status, "ok");
  assert.ok(r.values.relVolume! > 10);
  assert.ok(r.values.abnormalZ! >= 3);
  assert.deepEqual(r.alerts.map((a) => a.feature).sort(), ["abnormalZ", "relVolume"]);
  assert.equal(r.trendDirection, "up");
  assert.ok(r.history.relVolume! >= 99);
  assert.ok(r.unavailable.some((u) => u.feature === "Liquidity strength" && /rate limits/.test(u.reason)));
  assert.ok(r.unavailable.some((u) => u.feature === "Gamma concentration"));
  assert.ok(r.unavailable.some((u) => /OI/.test(u.feature)), "no OI supplied");
  // Disagreement between trend and short-term return is listed, not resolved into a score.
  const down = bars.slice();
  for (let i = 248; i < 260; i++) down[i] = { ...down[i], o: down[i - 1].c, c: down[i - 1].c * 0.99, h: down[i - 1].c, l: down[i - 1].c * 0.985 };
  const r2 = radarFeatures("NSE:MIX", "Mix", down, { intraday: false });
  assert.ok(r2.conflicts.some((c) => /Disagree/.test(c) && /trend up/.test(c) && /20-bar return down/.test(c)), JSON.stringify(r2.conflicts));
  assert.equal(radarFeatures("NSE:S", "S", bars.slice(0, 30), { intraday: false }).status, "unavailable");
});

test("OI: a falling OI on a price move is flagged as not confirmed, with the conventional label", () => {
  const bars = series(120, 2);
  bars[119] = { ...bars[119], c: bars[118].c * 1.02, h: bars[118].c * 1.03 };
  const oi = bars.map((_, i) => 1e6 + (i % 3) * 1e3 - (i === 119 ? 8e4 : 0));
  const r = radarFeatures("NSE:F", "F", bars, { intraday: false, oi });
  assert.ok(r.values.oiChangePct! < 0);
  assert.ok(r.values.oiZ! <= -2);
  assert.match(r.oiLabel ?? "", /short covering/i);
  assert.ok(r.conflicts.some((c) => /not confirmed by OI/.test(c)));
  assert.ok(r.alerts.some((a) => a.feature === "oiZ"));
});

test("ranking uses only instruments on the latest bar; stale ones are listed", () => {
  const a = radarFeatures("NSE:A", "A", series(100, 1), { intraday: false });
  const b = radarFeatures("NSE:B", "B", series(100, 2), { intraday: false });
  const c = radarFeatures("NSE:C", "C", series(99, 3), { intraday: false });
  const ranked = rankUniverse([a, b, c]);
  assert.deepEqual(ranked.stale, ["NSE:C"]);
  assert.equal(c.rank.relVolume, undefined);
  for (const f of FEATURES) if (a.values[f.id] !== undefined && b.values[f.id] !== undefined) assert.deepEqual([a.rank[f.id]!, b.rank[f.id]!].sort((x, y) => x - y), [50, 100], f.id);
});

test("runRadar: completed bars only, OI aligned on daily bars, per-symbol failures reported", async () => {
  const bars = series(120, 5);
  const now = bars[119].t + 3600; // the last daily bar is still forming
  const calls: string[] = [];
  const oi: OiData = { status: "ok", underlying: "X", source: "test", chains: [], days: bars.map((b, i) => ({ d: new Date((b.t + 19800) * 1000).toISOString().slice(0, 10), futOi: 1e6 + i * 1e4, futContracts: 1, ceOi: 0, peOi: 0, ceContracts: 0, peContracts: 0 })) };
  const scan = await runRadar(["NSE:X", "NSE:MISSING", "NSE:BROKEN"], "1D", {
    bars: async (s) => { calls.push(s); if (s === "NSE:BROKEN") throw new Error("x"); return s === "NSE:X" ? { name: "X Ltd", source: "test", bars } : null; },
    oi: async () => oi,
    now,
  });
  const x = scan.rows.find((r) => r.symbol === "NSE:X")!;
  assert.equal(x.lastTime, bars[118].t, "the forming bar is excluded");
  assert.ok(x.values.oiChangePct! > 0);
  assert.equal(scan.rows.find((r) => r.symbol === "NSE:MISSING")!.reason, "Unknown symbol or timeframe.");
  assert.match(scan.rows.find((r) => r.symbol === "NSE:BROKEN")!.reason!, /unavailable/);
  assert.equal(calls.length, 3);
  assert.equal(periodsPerYear("5m"), 252 * 75);
  const intr = await runRadar(["NSE:X"], "5m", { bars: async () => ({ name: "X", source: "t", bars }), oi: async () => { throw new Error("must not be called"); }, now: 0 });
  assert.equal(intr.rows[0].status, "unavailable"); // now = 0 → no completed bars
});

test("symbol parsing, governance wording and route guards", () => {
  assert.deepEqual(parseSymbols("nse:reliance, NSE:RELIANCE\nNSEIDX:NIFTY 50").symbols, ["NSE:RELIANCE", "NSEIDX:NIFTY 50"]);
  assert.match(parseSymbols("DELTA:BTCUSD").error!, /Unsupported/);
  assert.match(parseSymbols(Array.from({ length: RADAR_LIMITS.maxSymbols + 1 }, (_, i) => `NSE:S${i}`).join(",")).error!, /At most/);
  const src = readFileSync("lib/xchart-pro/studies/xradar.ts", "utf8");
  assert.doesNotMatch(src, /probability of|win rate|smart money|institutional (buy|sell)/i);
  assert.match(src, /no\s+\* blended "radar score"|no blended "radar score"|There is no\s*\n?\s*\* blended/);
  const route = readFileSync("app/api/intelligence/radar/route.ts", "utf8");
  for (const g of ["userHandler", 'requireFlag("MARKET_ANALYTICS")', 'rateLimit("radar"', "parseSymbols"]) assert.ok(route.includes(g), g);
});
