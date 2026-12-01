import { test } from "node:test";
import assert from "node:assert/strict";
import { buyChecklist, explainEvidence, readings } from "../lib/intelligence/equity/evidence-explain.ts";

// The exact evidence lines the engine produced for a stock (from a user report).
const ev = [
  { id: "ma-alignment", label: "Moving averages", detail: "Close 10550 vs EMA20 10673.59, EMA50 10721.2, EMA200 10380.57; EMA50 slope -0.1% over 10 bars." },
  { id: "adx", label: "ADX(14)", detail: "ADX 19.6 (+DI 13.2, −DI 28.5): no trend." },
  { id: "momentum", label: "Momentum", detail: "20-bar rate of change 1.61%, RSI(14) 46.5." },
  { id: "volatility", label: "Volatility", detail: "Realised volatility (20) 22% annualised (56th percentile of 1 year); ATR(14) 2.52% of price; ATR14/ATR50 1.07." },
  { id: "bandwidth", label: "Bollinger bandwidth", detail: "Bandwidth 7.29% (36th percentile of 1 year)." },
  { id: "volume", label: "Relative volume", detail: "Latest volume 2.05× its 20-bar average; median daily traded value ₹410.27 crore." },
  { id: "crosses", label: "EMA20 crossings", detail: "8 crossings of the 20 EMA in 40 bars with ADX below 20: price oscillates around its mean." },
];

test("readings parse every number from the evidence text", () => {
  const r = readings(ev);
  assert.deepEqual(
    { c: r.close, e20: r.ema20, e50: r.ema50, e200: r.ema200, s: r.slope50, adx: r.adx, p: r.pdi, m: r.mdi, roc: r.roc20, rsi: r.rsi, rv: r.rv20, rvp: r.rvPct, atr: r.atrPct, ar: r.atrRatio, bw: r.bw, bwp: r.bwPct, vol: r.relVol, cr: r.valueCr, x: r.crosses },
    { c: 10550, e20: 10673.59, e50: 10721.2, e200: 10380.57, s: -0.1, adx: 19.6, p: 13.2, m: 28.5, roc: 1.61, rsi: 46.5, rv: 22, rvp: 56, atr: 2.52, ar: 1.07, bw: 7.29, bwp: 36, vol: 2.05, cr: 410.27, x: 8 },
  );
});

test("a tile per evidence line, with the stock's own numbers", () => {
  const tiles = explainEvidence(ev);
  assert.equal(tiles.length, ev.length);
  for (const t of tiles) assert.ok(t.what && t.here.length && t.use, t.id);
  const adx = tiles.find((t) => t.id === "adx")!;
  assert.match(adx.here.join(" "), /no meaningful trend/);
  assert.match(adx.here.join(" "), /sellers have the upper hand/);
  assert.match(tiles.find((t) => t.id === "volatility")!.here.join(" "), /₹265\.86 a day/);
  assert.equal(tiles.find((t) => t.id === "ma-alignment")!.effect, "neutral");
});

test("buy checklist: long-term trend ok, but no medium-term trend, weak ADX, no trigger", () => {
  const b = buyChecklist(ev, 1.8);
  const m = Object.fromEntries(b.checks.map((c) => [c.id, c.met]));
  assert.deepEqual(m, { "lt-trend": true, "mt-trend": false, adx: false, rsi: false, "not-extended": true, volume: true, trigger: false, rr: true });
  assert.match(b.verdict, /no buy setup yet/);
});

test("the engine's rejection overrides the checklist verdict", () => {
  const bullish = [
    { id: "ma-alignment", label: "Moving averages", detail: "Close 110 vs EMA20 108, EMA50 104, EMA200 95; EMA50 slope 1.2% over 10 bars." },
    { id: "adx", label: "ADX(14)", detail: "ADX 28 (+DI 30, −DI 12): trending." },
    { id: "momentum", label: "Momentum", detail: "20-bar rate of change 5%, RSI(14) 62." },
    { id: "volume", label: "Relative volume", detail: "Latest volume 1.8× its 20-bar average; median daily traded value ₹1.2 crore." },
  ];
  assert.match(buyChecklist(bullish, 2).verdict, /valid setup/);
  assert.match(buyChecklist(bullish, 2, { status: "AVOID", reasonsToAvoid: ["liquidity below the minimum"] }).verdict, /AVOID \(liquidity below the minimum\): not a buy/);
});
