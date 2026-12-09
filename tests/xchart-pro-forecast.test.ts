/**
 * B.10 forecasting and projection tests.
 * - Forecast evaluation against real bars.
 * - Measured-move projection.
 * - Hypothetical bar copies and scenario paths: labelled, never market data.
 * - Empirical volatility cone: by hand; causal; out-of-sample coverage on i.i.d. data and under a volatility regime
 *   change.
 * - The XForecast engine passes the shared engine validation.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { TOOL_REGISTRY, EXTENSION_TOOL_IDS, REGISTERED_TOOL_IDS } from "../lib/xchart-pro/registry.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { AUTO_FORECAST_TOOLS, XFORECAST_ENGINE } from "../lib/xchart-pro/auto-tools.ts";
import { ENGINE_INTERFACES, runEngine } from "../lib/xchart-pro/contracts/engines.ts";
import { forecastOutcome, projectionTarget, copiedBars, MAX_COPIED_BARS } from "../lib/xchart-pro/tools/forecast.ts";
import { autoVolatilityCone, coneCoverage, empiricalCone, quantileSorted, wilson } from "../lib/xchart-pro/analytics/forecast.ts";
import { mulberry32 } from "../lib/xchart-pro/analytics/cycle.ts";
import type { OBar } from "../lib/xchart-pro/analytics/core.ts";
import { DAY, GEOS, LIN, LOG, T0, close, harness, path, polylines, pt, texts, walk } from "./helpers/xchart-harness.ts";

const IDS = ["forecast", "projection", "bar-pattern", "scenario-path", "volatility-cone"];
const gauss = (u: () => number) => Math.sqrt(-2 * Math.log(Math.max(u(), 1e-12))) * Math.cos(2 * Math.PI * u());
const bar = (o: number, h: number, l: number, c: number) => ({ o, h, l, c });
const series = (closes: number[]): OBar[] => closes.map((c, i) => ({ t: T0 + i * DAY, o: c, h: c, l: c, c, v: 1000 }));

test("inventory: five forecasting tools on the single engine, one automatic XForecast tool and engine", () => {
  for (const id of IDS) {
    assert.equal(TOOL_REGISTRY[id].category, "forecasting", id);
    assert.equal(TOOL_REGISTRY[id].package, "B.10");
    assert.ok(EXTENSION_TOOL_IDS.includes(id));
  }
  const slots = DRAWING_GROUPS.filter((g) => g.id === "forecasting" || g.id === "projections").flatMap((g) => g.tools.map((t) => t.tool));
  for (const id of [...IDS, "auto-volatility-cone"]) assert.ok(slots.includes(id), id);
  assert.deepEqual(AUTO_FORECAST_TOOLS.map((t) => t.id), ["auto-volatility-cone"]);
  assert.equal(XFORECAST_ENGINE.module, "XForecast");
  for (const d of ENGINE_INTERFACES.XForecast.drawings) assert.ok(REGISTERED_TOOL_IDS.has(d), d);
  assert.equal(TOOL_REGISTRY["scenario-path"].anchors, "multi");
});

test("forecast outcome: reached, not reached and pending against real bars; the source bar never counts", () => {
  const bars = [bar(100, 112, 99, 101), bar(101, 103, 97, 102), bar(102, 106, 100, 105), bar(105, 111, 104, 110), bar(110, 113, 108, 112)];
  // Source at bar 10 (from = 10): the source bar's own high (112) touches 110 but is ignored.
  const r = forecastOutcome(10, 100, 14, 110, 10, bars);
  assert.equal(r.status, "reached");
  assert.equal(r.status === "reached" && r.at, 13);
  close(r.adverse, 0.03); // low 97 on bar 11
  // Target 120 by bar 14: never touched, and bar 14 is loaded.
  assert.equal(forecastOutcome(10, 100, 14, 120, 10, bars).status, "not reached");
  // Target time beyond the loaded data: pending with bars left.
  const p = forecastOutcome(10, 100, 20, 120, 10, bars);
  assert.equal(p.status, "pending");
  assert.equal(p.status === "pending" && p.barsLeft, 6);
  // Down forecast mirrors on lows.
  const d = forecastOutcome(10, 100, 14, 97, 10, bars);
  assert.equal(d.status === "reached" && d.at, 11);
});

test("forecast tool reads only real bars and labels its status on every pane", () => {
  const bars = path([[0, 100], [20, 120], [40, 100]], 0.5);
  for (const g of GEOS) {
    const h = harness(bars, g);
    h.m.add({ type: "forecast", points: [pt(5, 105), pt(15, 115)] });
    h.m.add({ type: "forecast", points: [pt(25, 115), pt(30, 140)] });
    h.m.add({ type: "forecast", points: [pt(38, 102), pt(60, 50)] });
    const tx = texts(h.draw()).join(" | ");
    assert.ok(tx.includes("Forecast +9.52% in 10 bars · reached after 10 bars"), tx);
    assert.ok(tx.includes("not reached by the target time"), tx);
    assert.ok(tx.includes("pending (20 bars left)"), tx);
  }
});

test("projection: C + r·(B − A) by hand, drawn through the target on every pane", () => {
  const t = projectionTarget({ i: 0, p: 100 }, { i: 10, p: 130 }, { i: 15, p: 115 }, 1.618);
  close(t.i, 15 + 16.18);
  close(t.p, 115 + 1.618 * 30);
  for (const g of GEOS) {
    const h = harness(walk(120, 2), g);
    h.m.add({ type: "projection", points: [pt(10, 100), pt(20, 130), pt(25, 115)], style: { levels: [1, 1.618] } });
    const calls = h.draw(), tx = texts(calls);
    assert.ok(tx.some((s) => s.startsWith("1.000 · 145.00")) && tx.some((s) => s.startsWith("1.618 · 163.54")), tx.join(" | "));
    const ends = polylines(calls, g).filter((pl) => pl.length === 2).map((pl) => pl[1]);
    assert.ok(ends.some(([i, p]) => Math.abs(i - 35) < 1e-6 && Math.abs(p - 145) < 1e-6));
    assert.ok(texts(calls).some((s) => s.includes("convention, not a forecast")));
  }
});

test("bar pattern: multiplicative hypothetical copy of real bars, labelled, never added to the series", () => {
  const src = [bar(100, 104, 98, 102), bar(102, 103, 95, 96)];
  const c = copiedBars(src, 50, 2);
  assert.deepEqual(c[1], { i: 51, o: 204, h: 206, l: 190, c: 192 });
  assert.equal(copiedBars(Array.from({ length: 900 }, () => src[0]), 0, 1).length, MAX_COPIED_BARS);
  const bars = walk(80, 4);
  for (const g of [LIN, LOG]) {
    const h = harness(bars, g);
    h.m.add({ type: "bar-pattern", points: [pt(10, bars[10].o), pt(14, bars[14].c), pt(60, 200)] });
    const calls = h.draw();
    assert.ok(texts(calls).includes("Hypothetical copy of 5 bars (not market data)"));
    // Every high/low wick vertex of the copy maps back to source × (200 / first open).
    const k = 200 / bars[10].o;
    const wick = polylines(calls, g).filter((pl) => pl.length === 2 && Math.abs(pl[0][0] - pl[1][0]) < 1e-9 && pl[0][0] >= 59.5);
    const highs = wick.map((pl) => pl[0][1]);
    for (let j = 0; j < 5; j++) assert.ok(highs.some((y) => Math.abs(y - bars[10 + j].h * k) < 1e-6), `bar ${j}`);
  }
  assert.equal(bars.length, 80, "the bar series is unchanged");
});

test("scenario path: multi-point hypothetical path with per-leg changes", () => {
  const h = harness(walk(60, 1), LIN);
  h.m.add({ type: "scenario-path", points: [pt(50, 100), pt(55, 110), pt(60, 99), pt(70, 121)] });
  const tx = texts(h.draw());
  assert.ok(tx.includes("+10.00%") && tx.includes("-10.00%") && tx.includes("+22.22%"));
  assert.ok(tx.some((s) => s.startsWith("Hypothetical scenario path (not market data) · +21.00% overall")));
});

test("cone maths: quantiles, Wilson intervals and a cone by hand", () => {
  close(quantileSorted([1, 2, 3, 4], 0.5), 2.5);
  close(quantileSorted([1, 2, 3, 4, 5], 0.1), 1.4);
  const [lo, hi] = wilson(8, 10);
  close(lo, 0.4902, 1e-3);
  close(hi, 0.9433, 1e-3);
  // Alternating ±1% log returns: every 1-bar return is ±0.01; 2-bar returns are all 0.
  const closes = Array.from({ length: 201 }, (_, t) => 100 * Math.exp(t % 2 ? 0.01 : 0));
  const cone = empiricalCone(closes, 200, 2, 500, [0.5])!;
  close(cone.bands[0].hi[0], 0.01);
  close(cone.bands[0].lo[0], -0.01);
  close(cone.bands[0].hi[1], 0, 1e-12);
  assert.equal(cone.samples[0], 200);
  assert.equal(empiricalCone(closes.slice(0, 50), 49), null);
});

test("cone is causal: bars after the anchor never change it, on the chart or in analytics", () => {
  const u = mulberry32(9);
  let x = 0;
  const closes = Array.from({ length: 700 }, () => 100 * Math.exp((x += 0.01 * gauss(u))));
  const a = empiricalCone(closes, 600, 20);
  const mutated = closes.map((c, i) => (i > 600 ? c * 3 : c));
  assert.deepEqual(empiricalCone(mutated, 600, 20), a);
  // Rendering: the cone anchored at bar 600 is identical with mutated future bars.
  const draw = (cs: number[]) => {
    const h = harness(series(cs), LIN);
    h.m.add({ type: "volatility-cone", points: [pt(600, cs[600])], style: { period: 10 } });
    return polylines(h.draw(), LIN);
  };
  assert.deepEqual(draw(mutated), draw(closes));
  // Vertices map back to close × exp(quantile).
  const c10 = empiricalCone(closes, 600, 10)!;
  const outer = draw(closes).find((pl) => pl.some(([i, p]) => Math.abs(i - 610) < 1e-6 && Math.abs(p - closes[600] * Math.exp(c10.bands[2].hi[9])) < 1e-6));
  assert.ok(outer, "95% band reaches close·exp(q97.5) at horizon 10");
});

test("out-of-sample coverage: near nominal on i.i.d. returns, too low after a volatility jump (measured, reported)", () => {
  const u = mulberry32(21);
  let x = 0;
  const iid = Array.from({ length: 1400 }, () => 100 * Math.exp((x += 0.01 * gauss(u))));
  const cov = coneCoverage(iid, 1399, 5, 500, [0.5, 0.8, 0.95], 600).coverage;
  for (const c of cov) {
    assert.equal(c.n, 600);
    assert.ok(Math.abs(c.rate - c.level) < 0.1, `${c.level}: ${c.rate}`);
    assert.ok(c.ci[0] <= c.rate && c.rate <= c.ci[1]);
  }
  // Volatility triples for the last 400 bars: the unconditional cone under-covers, and the measurement shows it.
  x = 0;
  const jump = Array.from({ length: 1400 }, (_, t) => 100 * Math.exp((x += (t >= 1000 ? 0.03 : 0.01) * gauss(u))));
  const j80 = coneCoverage(jump, 1399, 5, 500, [0.8], 300).coverage[0];
  assert.ok(j80.ci[1] < 0.8, `coverage ${j80.rate} [${j80.ci}] should be below 80%`);
});

test("auto volatility cone: anchored at asOf, reports coverage evidence, passes engine validation; unavailable when short", () => {
  const u = mulberry32(5);
  let x = 0;
  const bars = series(Array.from({ length: 900 }, () => 100 * Math.exp((x += 0.01 * gauss(u)))));
  const r = autoVolatilityCone(bars, 899);
  assert.equal(r.status, "ok");
  if (r.status === "ok") {
    const d = r.value.drawings[0];
    assert.equal(d.type, "volatility-cone");
    assert.equal(d.points.length, 1);
    assert.equal(d.points[0].time, bars[899].t);
    assert.ok(r.value.overlay.evidence.some((e) => e.label === "Nominal 80.0% band: measured coverage"));
    assert.match(r.value.overlay.methodology, /not a directional forecast/);
  }
  const e = runEngine(XFORECAST_ENGINE, bars, 899, { instrument: "X", timeframe: "1d" }, REGISTERED_TOOL_IDS);
  assert.equal(e.status, "ok");
  assert.equal(autoVolatilityCone(bars.slice(0, 40), 39).status, "unavailable");
  assert.equal(autoVolatilityCone(bars.slice(0, 100), 99).status, "unavailable"); // fewer than 30 completed origins
});
