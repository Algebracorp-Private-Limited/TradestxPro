// Package 6 (4.1A.4.7): TradeVision analytical output contract 1.1. Declarative data only, validated, with provenance,
// and consumed by the shared renderer (lib/intelligence/tradevision/render.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateChartSpec, CONTRACT_REVISION } from "../lib/intelligence/tradevision/spec.ts";
import { patternElements, quantAnalytics } from "../lib/intelligence/tradevision/quant-elements.ts";
import { clearSpec, drawSpec } from "../lib/intelligence/tradevision/render.ts";
import type { EquityQuantEvidence } from "../lib/intelligence/equity/quant-evidence.ts";
import { presentQuant } from "../lib/intelligence/present.ts";

const T0 = 1_767_225_600, D = 86_400;
const window = { from: T0, to: T0 + 99 * D, low: 90, high: 130 };
const ctx = { window, indicatorIds: ["sma", "rsi", "linreg"] };
const PY = { engine: "python-quant-engine" as const, validation: "cross-validated" as const };
const series = (over: Record<string, unknown> = {}) => ({ id: "s1", kind: "series", source: "engine", label: "SMA 20", evidence: "validated", indicator: "sma", params: { length: 20 }, output: "sma", pane: "main", points: [[T0, 100], [T0 + D, null], [T0 + 2 * D, 101.5]], provenance: PY, ...over });

test("contract 1.1: series, provenance, new roles and analytics validate; v1 specs are unchanged", () => {
  assert.equal(CONTRACT_REVISION, "1.1");
  const raw = {
    instrument: "NSE:TEST", elements: [
      series(),
      { id: "rsi", kind: "series", source: "engine", label: "RSI", evidence: "x", indicator: "rsi", params: {}, output: "rsi", pane: "separate", points: [[T0, 55], [T0 + D, 61]], provenance: { engine: "typescript" } },
      { id: "c", kind: "level", source: "engine", label: "Confirmation", evidence: "x", role: "confirmation", price: 120, provenance: PY },
      { id: "st", kind: "level", source: "engine", label: "Trend +2σ", evidence: "x", role: "statistical", price: 125 },
      { id: "z", kind: "zone", source: "engine", label: "Formation", evidence: "x", role: "pattern", from: T0, to: T0 + 10 * D, low: 95, high: 110 },
    ],
    notes: [],
    analytics: {
      regime: { label: "Moderate bullish trend", confidence: "medium", provenance: { engine: "typescript" } },
      volatility: { values: { rv20AnnualPct: 18.2, garchNextAnnualPct: null }, provenance: PY },
      greeks: { values: { delta: 12.5, vanna: -0.3 }, units: "per position", provenance: PY },
      payoff: { points: [{ s: 100, pnl: -50 }, { s: 110, pnl: 200 }], provenance: { engine: "typescript" } },
      unavailable: [{ item: "risk", reason: "the quant engine is not enabled" }],
    },
  };
  const { spec, issues } = validateChartSpec(raw, ctx);
  assert.deepEqual(issues, []);
  assert.equal(spec.elements.length, 5);
  assert.deepEqual(spec.elements[0].provenance, PY);
  assert.deepEqual(Object.keys(spec.analytics!).sort(), ["greeks", "payoff", "regime", "unavailable", "volatility"]);
  const v1 = validateChartSpec({ instrument: "X", elements: [{ id: "l", kind: "level", source: "engine", label: "S", evidence: "e", role: "support", price: 100 }], notes: [] }, ctx);
  assert.deepEqual(v1.issues, []);
  assert.equal(v1.spec.analytics, undefined);
  assert.equal("provenance" in v1.spec.elements[0], false);
});

test("invalid series and analytics are dropped with an issue, never drawn or shown", () => {
  const bad = [
    series({ id: "a", points: [[T0 + D, 100], [T0, 101]] }), // descending
    series({ id: "b", points: [[T0 - D, 100]] }), // before the window
    series({ id: "c", points: [[T0, 1000]] }), // main pane, implausible price
    series({ id: "d", provenance: undefined }), // engine not stated
    series({ id: "e", indicator: "not-in-registry" }),
    series({ id: "f", points: [[T0, Number.NaN]] }),
    series({ id: "g", points: Array.from({ length: 2001 }, (_, i) => [T0 + i, 100]) }),
    series({ id: "h", provenance: { engine: "python-quant-engine", script: "x" } }),
    series({ id: "i", output: "a b" }),
  ];
  const { spec, issues } = validateChartSpec({ instrument: "X", elements: bad, notes: [], analytics: {
    volatility: { values: { rv: "high" }, provenance: PY },
    risk: { values: { var: 1 }, provenance: { engine: "excel" } },
    regime: { label: "<script>alert(1)</script>", confidence: null, provenance: PY },
    payoff: { points: [{ s: 100, pnl: 1, extra: 2 }, { s: 101, pnl: 2 }], provenance: PY },
    code: { x: 1 },
  } }, ctx);
  assert.equal(spec.elements.length, 0);
  assert.equal(spec.analytics, undefined);
  assert.ok(issues.length >= 13);
  assert.ok(issues.some((i) => i.path === "analytics.code"));
});

const q = (over: Partial<EquityQuantEvidence> = {}): EquityQuantEvidence => ({
  modelVersion: "equity-quant-evidence-1", dataVersion: "v",
  patterns: { available: true, source: "python-quant-engine", lookbackBars: 20, note: "", recent: [
    { pattern: "Double bottom", direction: "bullish", status: "confirmed", date: new Date((T0 + 90 * D) * 1000).toISOString().slice(0, 10), confirmationLevel: 118, invalidationLevel: 96, target: 128 },
    { pattern: "Head and shoulders", direction: "bearish", status: "forming", date: "2030-01-01", confirmationLevel: 100, invalidationLevel: null, target: null },
  ] },
  trend: { available: false, reason: "needs 120 sessions of positive closes" },
  volatility: { available: false, reason: "the quant engine is not enabled" },
  risk: { available: true, confidence: 0.95, horizonDays: 1, observations: 399, historicalVarPct: 2.1, historicalEsPct: 2.9, parametricVarPct: null, note: "", provenance: { source: "python-quant-engine", engineVersion: "0.1.0", computedAt: "2026-12-06T10:00:00.000Z", cached: false } },
  relative: { available: false, reason: "x" },
  ...over,
});

test("pattern overlays are anchored on drawn bars only, with provenance, and pass the validator", () => {
  const times = Array.from({ length: 100 }, (_, i) => T0 + i * D);
  const els = patternElements(q(), times);
  assert.deepEqual(els.map((e) => e.kind + ":" + ("role" in e ? e.role : "")), ["marker:", "level:confirmation", "level:invalidation", "level:target"], "the pattern dated outside the bars is not drawn");
  assert.ok(els.every((e) => e.provenance?.engine === "python-quant-engine"));
  const { spec, issues } = validateChartSpec({ instrument: "X", elements: els, notes: [] }, ctx);
  assert.deepEqual(issues, []);
  assert.equal(spec.elements.length, 4);
  assert.deepEqual(patternElements(q({ patterns: { available: false, reason: "off" } }), times), []);
});

test("pattern overlays: long names keep valid ids, and neutral formations draw both boundaries", () => {
  const times = Array.from({ length: 100 }, (_, i) => T0 + i * D);
  const date = new Date((T0 + 90 * D) * 1000).toISOString().slice(0, 10);
  const longName = q({ patterns: { available: true, source: "python-quant-engine", lookbackBars: 20, note: "", recent: [
    { pattern: "Inverse head and shoulders", direction: "bullish", status: "confirmed", date, confirmationLevel: 118, invalidationLevel: 96, target: 128 },
  ] } });
  const a = patternElements(longName, times);
  assert.ok(a.every((e) => e.id.length <= 41), a.map((e) => e.id).join(", "));
  const va = validateChartSpec({ instrument: "X", elements: a, notes: [] }, ctx);
  assert.deepEqual(va.issues, []);
  assert.equal(va.spec.elements.length, 4, "marker, confirmation, invalidation and target all drawn");
  const neutral = q({ patterns: { available: true, source: "python-quant-engine", lookbackBars: 20, note: "", recent: [
    { pattern: "Symmetrical triangle", direction: "neutral", status: "forming", date, confirmationLevel: { bullish: 118, bearish: 100 }, invalidationLevel: null, target: { bullish: 126, bearish: 92 } },
  ] } });
  const n = patternElements(neutral, times);
  const vn = validateChartSpec({ instrument: "X", elements: n, notes: [] }, ctx);
  assert.deepEqual(vn.issues, []);
  assert.deepEqual(vn.spec.elements.map((e) => ("price" in e ? `${e.role}@${e.price}` : e.kind)), ["marker", "confirmation@118", "confirmation@100", "target@126", "target@92"]);
  assert.ok(vn.spec.elements.some((e) => /upper confirmation/.test(e.label)) && vn.spec.elements.some((e) => /lower measured move/.test(e.label)));
});

test("with ACTIONABLE_RECOMMENDATIONS off, pattern levels are withheld from the evidence and never drawn", () => {
  const times = Array.from({ length: 100 }, (_, i) => T0 + i * D);
  const off = { actionable: false, personalized: false, research: true };
  const gated = presentQuant(q(), off);
  assert.ok(gated.patterns.available);
  if (gated.patterns.available) for (const d of gated.patterns.recent) assert.deepEqual([d.confirmationLevel, d.invalidationLevel, d.target], [null, null, null]);
  assert.equal(gated.patterns.available && gated.patterns.recent[0].pattern, "Double bottom", "pattern, direction and status are kept");
  assert.deepEqual(patternElements(gated, times).map((e) => e.kind), ["marker"], "no confirmation, invalidation or target lines");
  const on = presentQuant(q(), { ...off, actionable: true }).patterns;
  assert.equal(on.available && on.recent[0].target, 128, "unchanged when actionable output is on");
});

test("analytics list what is unavailable instead of drawing placeholders", () => {
  const a = quantAnalytics(q(), null);
  assert.ok(a.risk);
  assert.equal(a.volatility, undefined);
  assert.deepEqual(a.unavailable?.map((u) => u.item), ["volatility", "statistical trend"]);
  const { spec, issues } = validateChartSpec({ instrument: "X", elements: [], notes: [], analytics: a }, ctx);
  assert.deepEqual(issues, []);
  assert.equal(spec.analytics?.risk?.values.historicalVarPct, 2.1);
});

test("the renderer consumes every element kind, honours layers and cleans up", () => {
  const calls: string[] = [];
  const handle = (name: string) => ({ remove: () => calls.push(`remove ${name}`), setData: (d: unknown[]) => calls.push(`setData ${name} ${d.length}`) });
  const chart = {
    addIndicator: (id: string) => (calls.push(`indicator ${id}`), { id }),
    removeIndicator: () => (calls.push("removeIndicator"), true),
    addLineSeries: (o: { pane: string }) => (calls.push(`line ${o.pane}`), handle(o.pane)),
    addDrawing: (d: { type: string }) => (calls.push(`drawing ${d.type}`), {}),
    clearDrawings: () => calls.push("clearDrawings"),
  };
  const candles = {
    createPriceLine: (o: { price: number }) => (calls.push(`line@${o.price}`), { price: o.price }),
    removePriceLine: () => calls.push("removePriceLine"),
    setMarkers: (m: unknown[]) => calls.push(`markers ${m.length}`),
  };
  const { spec } = validateChartSpec({ instrument: "X", notes: [], elements: [
    series(), { ...series({ id: "r", indicator: "rsi", pane: "separate", output: "rsi", points: [[T0, 50]] }) },
    { id: "ind", kind: "indicator", source: "engine", label: "RSI", evidence: "x", indicator: "rsi", params: { length: 14 } },
    { id: "l", kind: "level", source: "engine", label: "S", evidence: "x", role: "support", price: 100 },
    { id: "z", kind: "zone", source: "engine", label: "D", evidence: "x", role: "demand", from: T0, to: null, low: 95, high: 99 },
    ...patternElements(q(), Array.from({ length: 100 }, (_, i) => T0 + i * D)),
  ] }, ctx);
  const drawn = drawSpec(chart as never, candles as never, spec.elements, {}, T0 + 99 * D);
  assert.ok(calls.includes("line main") && calls.includes("line separate"), "series drawn on their panes");
  assert.ok(calls.includes("setData main 2"), "null points are gaps, not zeros");
  assert.ok(calls.includes("indicator rsi") && calls.includes("drawing rectangle") && calls.includes("line@100"));
  assert.ok(calls.includes("line@118") && calls.includes("line@96") && calls.includes("line@128"), "pattern levels");
  assert.ok(calls.includes("markers 1"), "pattern marker");
  assert.equal(drawn.skipped.length, 0);
  calls.length = 0;
  clearSpec(chart as never, candles as never, drawn);
  assert.equal(calls.filter((c) => c.startsWith("remove ")).length, 2);
  calls.length = 0;
  drawSpec(chart as never, candles as never, spec.elements, { patterns: false, ind: false }, T0 + 99 * D);
  assert.ok(!calls.some((c) => c.startsWith("line ") || c === "line@118" || c.startsWith("indicator")), "hidden layers are not drawn");
});
