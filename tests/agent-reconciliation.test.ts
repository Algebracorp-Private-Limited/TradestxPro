import { test } from "node:test";
import assert from "node:assert/strict";
import * as ta from "../lib/ta/indicators.ts";
import { cdf } from "../lib/options/bs.ts";
import { atr, ema, rsi, technicals, type Bar } from "../lib/agent/engine.ts";
import { probAbove, stockMetrics } from "../lib/agent/equity/engine.ts";

// Phase 4.1A.1.5 reconciliation: the Options and Equity Agents use the app's shared, cross-validated
// indicator library (lib/ta) and normal CDF (lib/options/bs.ts), not private copies.

function bars(n: number, seed = 7, flat = false): Bar[] {
  let x = seed, p = 24000;
  const rnd = () => (x = (x * 9301 + 49297) % 233280) / 233280;
  const t0 = Date.parse("2026-12-01T03:45:00Z") / 1000;
  return Array.from({ length: n }, (_, i) => {
    const o = p;
    if (!flat) p *= 1 + (rnd() - 0.5) * 0.004;
    return { t: t0 + i * 300, o, h: Math.max(o, p) * (flat ? 1 : 1 + rnd() * 0.001), l: Math.min(o, p) * (flat ? 1 : 1 - rnd() * 0.001), c: p, v: 1000 };
  });
}

test("Options Agent indicators are lib/ta's (EMA SMA-seeded, Wilder RSI and ATR)", () => {
  const b = bars(120);
  const c = b.map((x) => x.c);
  assert.deepEqual(ema(c, 21), ta.ema(c, 21));
  assert.equal(rsi(c), Math.round(ta.rsi(c, 14)[c.length - 1] * 100) / 100);
  assert.equal(atr(b), ta.atr(b.map((x) => x.h), b.map((x) => x.l), c, 14)[c.length - 1]);
  const t = technicals(b);
  assert.ok(t.available);
  if (t.available) {
    assert.equal(t.ema21, Math.round(ta.ema(c, 21)[c.length - 1] * 100) / 100);
    assert.equal(t.atr14, Math.round(ta.atr(b.map((x) => x.h), b.map((x) => x.l), c, 14)[c.length - 1] * 100) / 100);
  }
});

test("RSI is a neutral 50 when prices do not move (both agents used to return 100)", () => {
  const flat = bars(60, 1, true).map((x) => x.c);
  assert.equal(rsi(flat), 50);
  const daily = Array.from({ length: 300 }, (_, i) => ({ t: 1.7e9 + i * 86400, o: 100, h: 100, l: 100, c: 100, v: 1e6 }));
  assert.equal(stockMetrics(daily)?.rsi14, 50);
});

test("Equity Agent probabilities use the double-precision normal CDF", () => {
  // probAbove(price, level, vol%, days) = N(ln(P/L)/s − s/2), s = vol·√(days/252)
  const s = 0.25 * Math.sqrt(63 / 252);
  assert.equal(probAbove(100, 110, 25, 63), cdf(Math.log(100 / 110) / s - s / 2));
});

test("cleanBars drops incomplete or inconsistent bars before any indicator sees them", async () => {
  const { cleanBars } = await import("../lib/ta/clean.ts");
  const ok = { t: 1, o: 10, h: 11, l: 9, c: 10.5, v: 100 };
  const input = [ok, { ...ok, t: 2, c: NaN }, { ...ok, t: 3, h: 8 }, { ...ok, t: 4, o: 0 }, { ...ok, t: 5, v: NaN }, { ...ok, t: 6, l: null as unknown as number }];
  const { bars, dropped } = cleanBars(input);
  assert.deepEqual(bars.map((b) => b.t), [1, 5]);
  assert.equal(dropped, 4);
  assert.equal(bars[1].v, 0, "a missing volume becomes 0; the bar's prices are still valid");
});

test("weekly bars: cleaning the daily bars first keeps a week that has one incomplete session", async () => {
  const { cleanBars } = await import("../lib/ta/clean.ts");
  const { resample } = await import("../lib/ta/catalog.ts");
  const mon = Date.UTC(2026, 10, 30) / 1000, day = 86_400;
  const daily = [
    { t: mon, o: 100, h: 105, l: 99, c: 104, v: 10 },
    { t: mon + day, o: 104, h: 106, l: null as unknown as number, c: 103, v: 10 }, // missing low
    { t: mon + 2 * day, o: 103, h: 108, l: 102, c: 107, v: 10 },
  ];
  // Aggregating first turns the missing low into 0 and the whole week is then dropped.
  assert.equal(cleanBars(resample(daily, "W")).bars.length, 0);
  // Cleaning first keeps the week, from its two valid sessions.
  const week = resample(cleanBars(daily).bars, "W");
  assert.equal(week.length, 1);
  assert.deepEqual([week[0].o, week[0].h, week[0].l, week[0].c], [100, 108, 99, 107]);
});
