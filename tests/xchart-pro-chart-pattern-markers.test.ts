import { test } from "node:test";
import assert from "node:assert/strict";
import { CHART_FILTERS, FILTERS_BY_KIND, filterDetections, normalizeChartDetection, toMarkers, toPolylineSpec } from "../lib/xchart-pro/pattern-markers.ts";
import { PATTERN_CATEGORIES, TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

const PATTERNS_MENU_IDS = TOP_MENUS.find((m) => m.id === "patterns")!.items.map((i) => i.id);

const times = [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000];
const gartley = {
  pattern: "gartley (harmonic)", direction: "bullish", detectedAt: 7, family: "harmonic", status: "forming",
  formation: { startBar: 1, endBar: 5, bars: 4 },
  points: [{ bar: 1, price: 100, type: "swing low" }, { bar: 2, price: 120, type: "swing high" }, { bar: 3, price: 107.6, type: "swing low" }, { bar: 4, price: 115.3, type: "swing high" }, { bar: 5, price: 104.3, type: "swing low" }],
  confirmationLevel: 108.5, invalidationLevel: 101.2, target: 113.8, ratios: { AB_XA: 0.618, AD_XA: 0.786 },
};

test("chart detections: bar indices become times, levels become stated rules, detection time is the confirmation bar", () => {
  const d = normalizeChartDetection(gartley, times)!;
  assert.equal(d.time, 8000, "reported at the bar the last swing was confirmed, not at D");
  assert.equal(d.startTime, 2000);
  assert.deepEqual(d.points!.map((p) => p.time), [2000, 3000, 4000, 5000, 6000]);
  assert.equal(d.type, "harmonic");
  assert.equal(d.name, "Gartley (harmonic)");
  assert.equal(d.patternHigh, 120);
  assert.equal(d.patternLow, 100);
  assert.match(d.confirmation, /above 108\.5/);
  assert.match(d.invalidation, /below 101\.2/);
  assert.equal(d.target, 113.8);
  assert.deepEqual(d.ratios, { AB_XA: 0.618, AD_XA: 0.786 });
  assert.equal(normalizeChartDetection({ ...gartley, detectedAt: 99 }, times), null, "a detection outside the bars is dropped");
});

test("neutral two-sided formations and structure events", () => {
  const rect = normalizeChartDetection({ pattern: "rectangle", direction: "neutral", detectedAt: 6, status: "forming", points: [{ bar: 1, price: 10, type: "swing high" }], confirmationLevel: { bullish: 11, bearish: 9 }, invalidationLevel: null, target: { bullish: 12, bearish: 8 } }, times)!;
  assert.match(rect.confirmation, /above 11 or below 9/);
  assert.equal(rect.invalidation, "None until a side breaks");
  assert.equal(rect.target, null, "a two-sided target is not reduced to one number");
  assert.equal(rect.type, "chart");
  const bos = normalizeChartDetection({ pattern: "break of structure", family: "structure", direction: "bearish", detectedAt: 5, status: "confirmed", points: [], confirmationLevel: 50, invalidationLevel: 55, target: null }, times)!;
  assert.equal(bos.type, "structure");
  assert.match(bos.confirmation, /below 50/);
  assert.deepEqual(filterDetections([rect, bos], "structure").map((x) => x.pattern), ["break of structure"]);
});

test("filters per kind and markers for chart detections", () => {
  assert.deepEqual([...FILTERS_BY_KIND.chart], [...CHART_FILTERS]);
  const d = normalizeChartDetection(gartley, times)!;
  const m = toMarkers([d], times, { bullish: "g", bearish: "r", neutral: "n" });
  assert.equal(m.length, 1);
  assert.equal(m[0].index, 7);
  assert.equal(m[0].position, "below");
  assert.equal(m[0].text, "G");
});

test("Draw: a detection becomes an ordinary polyline drawing through its points", () => {
  const d = normalizeChartDetection(gartley, times)!;
  const spec = toPolylineSpec(d, "#22c55e")!;
  assert.equal(spec.type, "polyline");
  assert.equal(spec.points.length, 5);
  assert.deepEqual(spec.points[0], { time: 2000, price: 100 });
  assert.match(spec.text, /Gartley \(harmonic\) · bullish · forming/);
  assert.equal(toPolylineSpec({ ...d, points: [d.points![0]] }, "#fff"), null);
  assert.equal(toPolylineSpec({ ...d, points: d.points!.slice(0, 2) }, "#fff")!.type, "trendline");
});

test("pattern menu: chart, harmonic, structure and Elliott-candidate entries are active", () => {
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("chart-pattern-markers"));
  for (const id of ["chart", "harmonic", "structure", "elliott"]) assert.equal(PATTERN_CATEGORIES.find((x) => x.id === id)!.status, "active", id);
  assert.match(PATTERN_CATEGORIES.find((x) => x.id === "elliott")!.label, /candidates/);
  assert.ok(PATTERNS_MENU_IDS.includes("chart-pattern-markers"));
});
