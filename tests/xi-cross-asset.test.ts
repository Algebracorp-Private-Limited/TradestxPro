import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Bar } from "../lib/intelligence/market-data/data.ts";
import { bankParticipation, concentration, crossAsset, cryptoRisk, directionalAgreement, rotationWithVolume, volatilityRegime, CROSS_NOTE, type CrossInput } from "../lib/intelligence/xi/cross-asset.ts";

const NOW = new Date("2026-12-18T14:00:00Z");
const DAY = 86400;
/** Synthetic return paths on weekday dates (not market data). */
function path(rets: number[], start = 100, v = 1000): Bar[] {
  let c = start, t = NOW.getTime() / 1000 - DAY;
  const ts: number[] = [];
  while (ts.length < rets.length) { const wd = new Date(t * 1000).getUTCDay(); if (wd && wd !== 6) ts.unshift(t); t -= DAY; }
  return rets.map((r, i) => { const o = c; c *= 1 + r; return { t: ts[i], o, h: Math.max(o, c), l: Math.min(o, c), c, v }; });
}
const noise = (n: number, seed: number) => Array.from({ length: n }, (_, i) => Math.sin(i * 1.7 + seed) * 0.01 + Math.cos(i * 0.31 * seed) * 0.005);
const scale = (xs: number[], k: number, add: number[] = []) => xs.map((x, i) => x * k + (add[i] ?? 0));

test("equity, futures and options agreement: aligned, conflicting and partial", () => {
  const aligned = directionalAgreement({ symbol: "X", regime: "uptrend", direction: 0.8, futures: { label: "long buildup", lean: "bullish" }, options: { ceOiChange: 100, peOiChange: 500, pcrOi: 1.2 } });
  assert.match(aligned.conclusion, /Aligned bullish: 3 of 3/);
  assert.equal(aligned.status, "computed");
  const conflict = directionalAgreement({ symbol: "X", regime: "uptrend", direction: 0.8, futures: { label: "short buildup", lean: "bearish" }, options: null });
  assert.match(conflict.conclusion, /Conflicting/);
  assert.equal(conflict.status, "partial");
  assert.deepEqual(conflict.unavailable, ["Options (OI change)"]);
  assert.equal(directionalAgreement(null).status, "unavailable");
});

test("bank participation counts members moving with the index and correlates each on common dates", () => {
  const base = noise(120, 1);
  const idx = path(scale(base, 1, Array(120).fill(0.002)));
  const members = [1, 2, 3, 4].map((k) => ({ symbol: `B${k}`, bars: path(scale(base, 1, Array(120).fill(k === 4 ? -0.004 : 0.002))) }));
  const r = bankParticipation(idx, members);
  assert.equal(r.correlations.length, 4);
  assert.ok(r.correlations.every((c) => c.result.n === 60 && (c.result.corr ?? 0) > 0.9));
  assert.match(r.rows[1].value, /3 of 4/);
  assert.match(r.conclusion, /Broad participation: 75%/);
  assert.equal(bankParticipation([], []).status, "unavailable");
});

test("sector rotation ranks leaders against the benchmark and flags emerging leadership with volume", () => {
  const sectors = { benchmark: "B", asOf: "2026-12-18", rows: [
    { key: "B", w1: 0, m1: 0 }, { key: "S1", w1: 1, m1: 6 }, { key: "S2", w1: 0.5, m1: 4 }, { key: "S3", w1: -1, m1: 2 }, { key: "S4", w1: -2, m1: 1 }, { key: "S5", w1: 3, m1: -3 },
  ] };
  const vol = [{ key: "S5", members: [{ symbol: "M", bars: path(Array(80).fill(0.001)).map((b, i) => ({ ...b, v: i >= 60 ? 3000 : 1000 })) }] }];
  const r = rotationWithVolume(sectors, vol);
  assert.equal(r.rows[0].label, "Leader: S1");
  assert.match(r.conclusion, /Emerging leadership.*S5.*volume confirms S5/);
  assert.equal(rotationWithVolume(null, []).status, "unavailable");
});

test("volatility regime places VIX in its 1-year range and compares ATM IV at one point", () => {
  const vix = path(Array.from({ length: 260 }, (_, i) => (i === 259 ? 0.5 : Math.sin(i / 9) * 0.03)), 12);
  const nifty = path(noise(260, 2));
  const r = volatilityRegime(vix, nifty, 18);
  assert.match(r.rows[0].value, /100th percentile/);
  assert.match(r.conclusion, /premiums are rich/);
  assert.equal(r.status, "computed");
  assert.ok(r.unavailable.some((x) => /IV history/.test(x)));
  assert.equal(volatilityRegime(vix, nifty, null).status, "partial");
  assert.equal(volatilityRegime(vix.slice(0, 50), nifty, 18).status, "unavailable");
});

test("crypto risk aligns Bitcoin's 7-day calendar with NSE sessions and reports global liquidity as missing", () => {
  const nifty = path(noise(150, 3));
  const btcDays: Bar[] = [];
  for (const b of nifty) btcDays.push({ ...b, c: b.c * 300 });
  const r = cryptoRisk(btcDays, nifty);
  assert.equal(r.correlations[0].result.n, 60);
  assert.ok((r.correlations[0].result.corr ?? 0) > 0.99);
  assert.match(r.conclusion, /moved together/);
  assert.ok(r.unavailable.some((x) => /global liquidity/.test(x)));
  assert.equal(cryptoRisk(null, nifty).status, "unavailable");
});

test("concentration reports correlated pairs, industry weights and a symmetric matrix", () => {
  const a = noise(100, 4), b = noise(100, 9);
  const members = [
    { symbol: "P", industry: "IT", bars: path(a), weight: 50 },
    { symbol: "Q", industry: "IT", bars: path(scale(a, 1.1)), weight: 30 },
    { symbol: "R", industry: "Banks", bars: path(b), weight: 20 },
  ];
  const r = concentration(members);
  assert.match(r.rows.find((x) => /Highly correlated/.test(x.label))!.label, /P \/ Q/);
  assert.match(r.rows.find((x) => /Industry: IT/.test(x.label))!.value, /^80% of position value/);
  assert.match(r.conclusion, /Concentration risk/);
  assert.deepEqual(r.matrix.corr.map((row, i) => row[i]), [1, 1, 1]);
  assert.equal(r.matrix.corr[0][2], r.matrix.corr[2][0]);
  assert.equal(concentration([]).status, "unavailable");
});

test("the brief covers all eight relationships, names missing commodity and currency inputs, and never calls correlations rules", () => {
  const input: CrossInput = { focus: null, nifty: [], bank: { index: [], members: [] }, vix: [], atmIvPct: null, sectors: null, sectorVolume: [], btc: null, portfolio: [], provenance: [] };
  const b = crossAsset(input, NOW);
  assert.deepEqual(b.relationships.map((r) => r.id), ["equity-fo", "banks-banknifty", "gold-dxy-rates", "crude-usdinr", "rotation-volume", "vix-iv", "crypto-liquidity", "portfolio"]);
  assert.ok(b.relationships.every((r) => r.status === "unavailable" && r.unavailable.length > 0));
  assert.ok(b.relationships.find((r) => r.id === "gold-dxy-rates")!.unavailable.some((x) => /Dollar Index/.test(x)));
  assert.match(CROSS_NOTE, /not permanent or predictive/);
  const page = readFileSync("app/(terminal)/agent/xintelligence/cross-asset/page.tsx", "utf8"), route = readFileSync("app/api/agent/xintelligence/cross-asset/route.ts", "utf8");
  assert.match(page, /isAdmin\(user\)\) notFound\(\)/);
  assert.match(route, /adminHandler/);
  assert.doesNotMatch(page + route + readFileSync("lib/intelligence/xi/cross-asset-server.ts", "utf8"), /placeOrder|orders\/|executeOrder/);
});
