/**
 * Chart layout and XChart Explain: the chart keeps its own space with every analysis strip below it, the chart height
 * and sub-panes are resizable and saved, the generic AI card is gone from the chart page, and the explanation's
 * movement and historical-volatility ranges are exact, causal and worded without probability claims.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { completedDaily, movement, priceRanges, RANGE_NOTE, type XBar } from "../lib/xchart-pro/explain.ts";
import { provenance } from "../lib/intelligence/core/freshness.ts";
import { deterministicExplain, explainFacts, type ExplainInput } from "../lib/intelligence/equity/chart-explain.ts";

const D = 86_400, T0 = Date.parse("2022-01-03T00:00:00Z") / 1000;
function walk(n: number, seed = 3, vol = 0.015): XBar[] {
  let s = seed;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const out: XBar[] = [];
  let p = 1000;
  for (let i = 0; i < n; i++) {
    const o = p;
    // Box-Muller normal returns with a fixed volatility.
    const z = Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
    p = o * Math.exp(z * vol);
    out.push({ t: T0 + i * D, o, h: Math.max(o, p) * 1.002, l: Math.min(o, p) * 0.998, c: p, v: 1000 });
  }
  return out;
}

test("movement: changes over 1, 5, 20, 60 and 250 sessions and the 52-week position", () => {
  const b = walk(300);
  const m = movement(b)!;
  const n = b.length, c = b[n - 1].c;
  assert.equal(m.close, Math.round(c * 100) / 100);
  for (const ch of m.changes) assert.equal(ch.pct, Math.round((c / b[n - 1 - ch.bars].c - 1) * 10000) / 100, ch.label);
  const w = b.slice(-250), hi = Math.max(...w.map((x) => x.h)), lo = Math.min(...w.map((x) => x.l));
  assert.deepEqual(m.range52w, { high: Math.round(hi * 100) / 100, low: Math.round(lo * 100) / 100, positionPct: Math.round(((c - lo) / (hi - lo)) * 10000) / 100 });
  assert.equal(movement(b.slice(0, 100))!.range52w, null);
  assert.equal(movement(b.slice(0, 100))!.changes.find((x) => x.bars === 250)!.pct, null);
  assert.equal(movement([]), null);
});

test("price ranges: close × exp(±zσ√h) from the last 60 log returns", () => {
  const b = walk(400);
  const n = b.length, rets: number[] = [];
  for (let k = n - 60; k < n; k++) rets.push(Math.log(b[k].c / b[k - 1].c));
  const mean = rets.reduce((a, x) => a + x, 0) / 60;
  const sd = Math.sqrt(rets.reduce((a, x) => a + (x - mean) ** 2, 0) / 59);
  const rs = priceRanges(b);
  assert.equal(rs.length, 4);
  for (const r of rs) {
    const z = r.level === 0.68 ? 0.9945 : 1.6449;
    assert.ok(Math.abs(r.low - b[n - 1].c * Math.exp(-z * sd * Math.sqrt(r.horizonDays))) < 0.01, `${r.horizonDays}/${r.level}`);
    assert.ok(Math.abs(r.high - b[n - 1].c * Math.exp(z * sd * Math.sqrt(r.horizonDays))) < 0.01);
    assert.ok(r.low < b[n - 1].c && r.high > b[n - 1].c);
  }
  assert.deepEqual(priceRanges(b.slice(0, 50)), []);
});

test("price ranges: observed coverage is close to nominal on normal returns, and causal", () => {
  const b = walk(2000, 11);
  const rs = priceRanges(b);
  for (const r of rs) {
    assert.ok(r.coverage && r.coverage.windows > 1000);
    assert.ok(Math.abs(r.coverage!.pct - r.level * 100) < 6, `${r.horizonDays}d ${r.level}: ${r.coverage!.pct}%`);
  }
  // A later bar never changes the coverage of earlier windows: coverage on a prefix only counts windows inside it.
  const p = priceRanges(b.slice(0, 1200)).find((r) => r.horizonDays === 5 && r.level === 0.68)!;
  assert.equal(p.coverage!.windows, 1200 - 60 - 5);
  // The coverage equals a brute-force count: each window's range is built only from the 60 returns before its start.
  const bb = walk(500, 8), h = 20, z = 0.9945;
  let inside = 0, windows = 0;
  for (let i = 60; i + h < bb.length; i++) {
    const r: number[] = [];
    for (let q = i - 59; q <= i; q++) r.push(Math.log(bb[q].c / bb[q - 1].c));
    const mu = r.reduce((a, x) => a + x, 0) / 60, sd = Math.sqrt(r.reduce((a, x) => a + (x - mu) ** 2, 0) / 59);
    const w = z * sd * Math.sqrt(h), end = bb[i + h].c;
    windows++;
    if (end >= bb[i].c * Math.exp(-w) && end <= bb[i].c * Math.exp(w)) inside++;
  }
  const got = priceRanges(bb).find((r) => r.horizonDays === 20 && r.level === 0.68)!.coverage!;
  assert.deepEqual([got.inside, got.windows], [inside, windows]);
});

const input = (actionable: boolean): ExplainInput => {
  const b = walk(400);
  return {
    instrument: "NSE:TEST", name: "Test Ltd", kind: "equity", asOf: "2023-02-01", freshness: "eod", source: "synthetic",
    movement: movement(b)!, ranges: priceRanges(b), actionable,
    setup: {
      symbol: "TEST", name: "Test Ltd", sector: null, horizon: "swing", status: "ACTIONABLE" as never, direction: "long", setup: "Breakout", price: 1000, asOf: null, freshness: "eod" as never,
      entry: { low: 990, high: 1000 }, confirmation: "Daily close above 990", stop: 950, targets: [{ price: 1060, label: "Target 1 (1.5R)" }], trailing: null, invalidation: "Close below 960", timeExit: null,
      riskPerShare: null, rewardPerShare: null, rewardRisk: 1.5, sizing: null, costs: null, liquidity: { medianTradedValue: null, ok: true }, volatility: { atrPct: null, realisedVol: null },
      regime: null, score: null, evidenceQuality: "low", evidence: [], reasonsToAvoid: [], missing: [],
    },
  };
};

test("explanation: plan levels only when actionable output is on; no probability wording", () => {
  const on = deterministicExplain(input(true)), off = deterministicExplain(input(false));
  assert.ok(on.points.some((p) => p.includes("Entry zone 990 to 1000")) && on.points.some((p) => p.startsWith("Stop 950")));
  assert.ok(!off.points.some((p) => /Entry zone|Stop 950|Target/.test(p)));
  assert.ok(off.points.some((p) => /restricted/.test(p)));
  const fOff = explainFacts(input(false)) as Record<string, unknown>;
  assert.equal(fOff.plan, null);
  assert.equal(fOff.planWithheld, true);
  assert.ok((explainFacts(input(true)) as { plan: unknown }).plan);
  for (const t of [on.summary, ...on.points, RANGE_NOTE]) assert.doesNotMatch(t, /(?<!not (a )?)probability of profit|chance of profit|guarantee/i, t);
  assert.match(RANGE_NOTE, /not a probability of profit/);
});

test("layout: the chart has its own space; strips render below it; heights and sub-panes are resizable and saved", () => {
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  // The terminal no longer forces the viewport height on the whole column (which squeezed the chart).
  assert.doesNotMatch(term, /className="-m-4 flex h-\[calc\(100dvh/);
  const grid = term.indexOf("ref={chartBoxRef}"), below = term.indexOf('aria-label="Chart analysis and settings"');
  assert.ok(grid > 0 && below > grid, "strips container comes after the chart");
  for (const strip of ["<TradeVisionStrip", "<GexStrip", "<OptionVisionStrip", "<ConsensusStrip", "<XVolumeStrip", "<ReplayStrip", 'aria-label="Strategy"', "<ExplainPanel"]) {
    assert.ok(term.indexOf(strip) > below, `${strip} must render below the chart`);
  }
  assert.match(term, /role="separator" aria-orientation="horizontal" aria-label="Resize the chart height"/);
  assert.match(term, /paneSizes=\{layout\.paneSizes\}/);
  assert.match(term, /onPaneResize=\{\(sz\) => setLayout/);
  const pc = readFileSync("components/chart/price-chart.tsx", "utf8");
  assert.match(pc, /resizable\.current \? \{ onPaneResize/);
  // The generic AI card is gone from the chart page; the explanation lives under the chart.
  assert.doesNotMatch(readFileSync("app/(terminal)/charts/page.tsx", "utf8"), /AiAnalysis/);
});

test("completed daily bars: today's candle is cut and provenance follows the last kept bar (synthetic)", () => {
  const day = 86400, t0 = Date.parse("2026-12-14T00:00:00Z") / 1000; // Monday
  const bars: XBar[] = [0, 1, 2, 3, 4].map((i) => ({ t: t0 + i * day, o: 100, h: 101, l: 99, c: 100, v: 1 })); // Mon..Fri 18th
  const nowSec = Date.parse("2026-12-18T12:00:00Z") / 1000, now = new Date(nowSec * 1000);
  const raw = { value: bars, provenance: provenance({ source: "nse-equity-bhavcopy", kind: "eod-file", exchangeTime: "2026-12-18", entitlement: "public-eod", now }) };
  const r = completedDaily(raw, nowSec);
  assert.equal(r.bars.length, 4);
  assert.equal(r.provenance.exchangeTime, "2026-12-17");
  assert.equal(r.provenance.source, "nse-equity-bhavcopy");
  // Nothing cut: the original provenance is kept as is.
  const next = Date.parse("2026-12-19T01:00:00Z") / 1000;
  const k = completedDaily(raw, next);
  assert.equal(k.bars.length, 5);
  assert.equal(k.provenance, raw.provenance);
});

test("the Explain panel is hidden during replay before the last bar", () => {
  const term = readFileSync(new URL("../components/chart/chart-terminal.tsx", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../components/chart/pro/explain-panel.tsx", import.meta.url), "utf8");
  assert.match(term, /<ExplainPanel symbol=\{symbol\} replayBeforeEnd=\{replayBeforeEnd\} \/>/);
  assert.match(panel, /const ok = explainable\(symbol\) && !replayBeforeEnd;/);
  assert.match(panel, /const url = open && ok \?/);
});

test("saved pane sizes keep XScript pane ids with spaces", () => {
  const term = readFileSync(new URL("../components/chart/chart-terminal.tsx", import.meta.url), "utf8");
  const src = term.match(/const PANE_ID = (\/.*\/);/)![1];
  const re = new RegExp(src.slice(1, -1));
  assert.ok(re.test("xs-RSI Smoothed") && re.test("xs-Momentum Score") && re.test("main") && re.test("ind:ema-1"));
  assert.ok(!re.test("") && !re.test("bad\u0000id") && !re.test("x".repeat(161)));
  assert.match(term, /PROTO_KEYS = new Set\(\["__proto__", "constructor", "prototype"\]\)/);
  const pc = readFileSync(new URL("../components/chart/price-chart.tsx", import.meta.url), "utf8");
  assert.match(pc, /"xs-" \+ s\.title/);
});

test("a pane resize keeps the viewport, also on derived charts", () => {
  const pc = readFileSync(new URL("../components/chart/price-chart.tsx", import.meta.url), "utf8");
  assert.match(pc, /const keep = lastData\.current === data \|\|/);
  assert.match(pc, /lastData\.current = data;/);
});
