import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { timeAxis } from "../lib/xchart-pro/time-axis.ts";
import { LAYERS, ORIGIN_STYLE, layerState, sortByLayer } from "../lib/xchart-pro/layers.ts";
import { ok, unavailable, validateProvenance, type Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import { LIFECYCLE, currentState, transition, validateOverlay, type AnalyticalOverlay } from "../lib/xchart-pro/contracts/overlay.ts";
import { gammaExposurePerPct, validateExposure, type ExposureResult } from "../lib/xchart-pro/contracts/xgamma.ts";
import { VERIFIED_CAPABILITIES, approximateVolumeAtPrice, missingCapabilities } from "../lib/xchart-pro/contracts/market-data.ts";
import { evaluate, validateRule, type Rule } from "../lib/xchart-pro/contracts/rules.ts";
import { barsChecksum, validateSnapshot, type FrozenSnapshot } from "../lib/xchart-pro/contracts/snapshot.ts";
import { AI_ACTIONS, aiActionToDrawing, validateAiAction } from "../lib/xchart-pro/contracts/ai-drawing.ts";
import { LEGACY_FIB_LEVELS, canModify, exportDrawings, importDrawings, isLegacyDrawing, migrateLegacy, toDrawingData, validateInstance, fromDrawingData, type InstanceContext } from "../lib/xchart-pro/instance.ts";
import { REGISTERED_TOOL_IDS, TOOL_REGISTRY, buildRegistry, unsupportedScale } from "../lib/xchart-pro/registry.ts";
import { OBSERVED_KINDS, PRIMITIVE_KINDS, hitPrimitive, renderPrimitive, validatePrimitive, type PaneGeo, type Primitive } from "../lib/xchart-pro/primitives.ts";
import { createDrawingHost, type EngineGeometry } from "../lib/xchart-pro/drawing-host.ts";
import { DrawingManager } from "../lib/xchart-sdk/drawings/manager.ts";
import { TOOLS } from "../lib/xchart-sdk/drawings/tools.ts";
import { PRO_TOOLS } from "../lib/xchart-pro/registry.ts";
import { fibRetracement } from "../lib/xchart-sdk/drawings/geometry.ts";
import type { DrawingEvent } from "../lib/xchart-sdk/drawings/types.ts";
import type { PointerInfo } from "../components/chart/engine.ts";

const DAY = 86400;
const T0 = 1_700_000_000 - (1_700_000_000 % DAY);
const bars = Array.from({ length: 50 }, (_, i) => ({ t: T0 + i * DAY, o: 100 + i, h: 102 + i, l: 99 + i, c: 101 + i, v: 1000 }));
const prov = (over: Partial<Provenance> = {}): Provenance => ({ provider: "test", instrument: "X", exchange: "NSE", exchangeTime: T0, receiptTime: T0, quality: "verified", freshness: "historical", entitlement: "public-eod", nature: "observed", missing: [], ...over });
const ctx: InstanceContext = { owner: "u1", instrument: { exchange: "NSE", symbol: "NIFTY 50" }, chartId: "c1", now: 1000 };

test("time axis: exact, interpolated and extrapolated indexes round-trip (no pixels stored)", () => {
  const ax = timeAxis(bars.map((b) => b.t));
  assert.equal(ax.indexOfTime(T0 + 10 * DAY), 10);
  assert.equal(ax.indexOfTime(T0 + 10.5 * DAY), 10.5);
  assert.equal(ax.indexOfTime(T0 + 55 * DAY), 55); // beyond the last bar, median step
  assert.equal(ax.indexOfTime(T0 - 3 * DAY), -3);
  for (const i of [-3, 0, 7, 49, 60]) assert.equal(ax.indexOfTime(ax.timeAt(i)), i);
  // Gaps (weekend) keep anchors attached to their bar times.
  const gap = timeAxis([0, 1, 2, 5, 6].map((d) => d * DAY));
  assert.equal(gap.indexOfTime(5 * DAY), 3);
  assert.equal(gap.indexOfTime(3.5 * DAY), 2.5);
});

test("18 layers, ordered, with distinguishable origins", () => {
  assert.equal(LAYERS.length, 18);
  assert.deepEqual(LAYERS.map((l) => l.order), [...Array(18).keys()]);
  const origins = new Set(LAYERS.map((l) => l.origin));
  for (const o of ["observed", "manual", "model", "ai", "frozen"]) assert.ok(origins.has(o as never), o);
  const styles = Object.values(ORIGIN_STYLE).map((s) => JSON.stringify(s));
  assert.equal(new Set(styles).size, styles.length, "origins render distinguishably");
  const st = layerState({ ai: { visible: false, opacity: 5 }, bogus: { visible: true } });
  assert.equal(st.ai.visible, false);
  assert.ok(st.ai.opacity <= 1);
  assert.ok(!("bogus" in st));
  assert.deepEqual(sortByLayer([{ layer: "ai" }, { layer: "price" }, { layer: "manual-drawings" }]).map((x) => x.layer), ["price", "manual-drawings", "ai"]);
});

test("provenance and explicit unavailability", () => {
  assert.deepEqual(validateProvenance(prov()), []);
  assert.ok(validateProvenance(prov({ nature: "approximated" })).length > 0);
  assert.deepEqual(unavailable(["depth"], "B.38", "no depth"), { status: "unavailable", missing: ["depth"], blocker: "B.38", reason: "no depth" });
  assert.deepEqual(ok(1), { status: "ok", value: 1 });
  assert.deepEqual(missingCapabilities(["ohlcv", "depth", "trades"]), ["depth", "trades"]);
  assert.ok(!VERIFIED_CAPABILITIES.has("trades"), "trade-level data is not verified");
  const vap = approximateVolumeAtPrice([{ t: 0, o: 10, h: 12, l: 10, c: 11, v: 300 }], 1, prov());
  assert.equal(vap.p.nature, "approximated");
  assert.equal(vap.rows.reduce((s, r) => s + r.volume, 0), 300);
});

test("overlay lifecycle: legal transitions only, time-ordered, strength is not a probability", () => {
  assert.deepEqual([...LIFECYCLE], ["FORMING", "CONFIRMED", "TESTED", "WEAKENED", "INVALIDATED", "EXPIRED"]);
  const base: AnalyticalOverlay = {
    id: "o1", module: "XSmart Zones", instrument: "NIFTY", timeframe: "1D", sourceSnapshot: "s", calculationVersion: "1", formationTime: 10, confirmationTime: 20,
    drawings: [], evidence: [], dataQuality: "verified", methodology: "swing pivots", strength: 60, invalidation: { rule: "close below 100" }, lifecycle: [{ state: "FORMING", time: 10, reason: "pivot" }], expiry: null, visible: true,
  };
  let o = transition(base, "CONFIRMED", 20, "confirmed");
  o = transition(o, "TESTED", 30, "touch");
  o = transition(o, "INVALIDATED", 40, "close below");
  assert.equal(currentState(o), "INVALIDATED");
  assert.deepEqual(validateOverlay(o), []);
  assert.throws(() => transition(o, "TESTED", 50, "x"), /Illegal/);
  assert.throws(() => transition(base, "CONFIRMED", 5, "x"), /time order/);
  assert.ok(validateOverlay({ ...o, strength: 150 }).length);
  assert.ok(validateOverlay({ ...o, methodology: "probability of success" }).length);
  assert.ok(validateOverlay({ ...o, confirmationTime: 5 }).length);
});

test("XGamma contract: no dealer-positioning or directional labels on estimates; GEX formula", () => {
  const r: ExposureResult = {
    kind: "gamma", source: "unsigned-aggregate", signAssumption: "unsigned", units: { unit: "INR per 1% move", contractMultiplier: 75, spot: 20000 },
    modelInputs: { model: "black-76", rate: 0.07, ivSource: "provider", valuationTime: T0 }, provenance: prov({ nature: "modelled" }),
    byStrike: [{ strike: 20000, expiry: "2026-12-31", callOI: 10, putOI: 5, value: 3 }], total: 3, label: "Unsigned gamma exposure (OI-weighted estimate)",
  };
  assert.deepEqual(validateExposure(r), []);
  assert.ok(validateExposure({ ...r, label: "Dealer position is short gamma" }).length);
  assert.ok(validateExposure({ ...r, label: "Positive gamma = bullish" }).length);
  assert.ok(validateExposure({ ...r, total: 4 }).length);
  assert.ok(validateExposure({ ...r, source: "signed-scenario" }).length);
  assert.equal(gammaExposurePerPct(0.001, 100, 75, 20000), 0.001 * 100 * 75 * 20000 ** 2 * 0.01);
});

test("declarative rules: validated, past data only, missing capabilities are unavailable", () => {
  const rule: Rule = { id: "x", kind: "entry", version: 1, when: { op: "crossesAbove", left: { kind: "field", field: "close" }, right: { kind: "const", value: 110 } } };
  assert.deepEqual(validateRule(rule), []);
  const closes = bars.map((b) => b.c);
  const src = { field: (f: string) => (f === "close" ? closes : null), indicator: () => null };
  const at = closes.findIndex((c) => c > 110);
  assert.deepEqual(evaluate(rule, src, at, VERIFIED_CAPABILITIES), ok(true));
  assert.deepEqual(evaluate(rule, src, at + 1, VERIFIED_CAPABILITIES), ok(false));
  assert.equal(evaluate(rule, src, 0, VERIFIED_CAPABILITIES).status, "unavailable"); // warm-up
  assert.ok(validateRule({ ...rule, when: { op: "gt", left: { kind: "field", field: "close", offset: -1 }, right: { kind: "const", value: 1 } } }).length, "negative offset = future bar");
  const flow: Rule = { ...rule, when: { op: "gt", left: { kind: "field", field: "delta" }, right: { kind: "const", value: 0 } } };
  assert.equal(evaluate(flow, src, 10, VERIFIED_CAPABILITIES).status, "unavailable");
  assert.ok(validateRule({ ...rule, when: "return 1" as never }).length);
});

test("XFreeze snapshot references (does not copy) data and is marked frozen", () => {
  const ck = barsChecksum(bars);
  assert.equal(ck, barsChecksum(bars.map((b) => ({ ...b }))));
  assert.notEqual(ck, barsChecksum([...bars.slice(0, -1), { ...bars[49], c: 1 }]));
  const s: FrozenSnapshot = {
    schema: "xchart.snapshot", version: 1, frozen: true, id: "s", createdAt: 1, instrument: { exchange: "NSE", symbol: "NIFTY" }, asOf: bars[49].t, chart: { timeframe: "1D", style: "candles" },
    drawings: [], indicators: [], marketDataRef: { source: "test", firstBar: bars[0].t, lastBar: bars[49].t, bars: 50, checksum: ck }, overlays: [],
  };
  assert.deepEqual(validateSnapshot(s), []);
  assert.ok(validateSnapshot({ ...s, frozen: false as never }).length);
  assert.ok(validateSnapshot({ ...s, asOf: s.asOf + 1 }).length);
});

test("registry: every engine tool has complete metadata, scale semantics and unsupported combinations", () => {
  // Every SDK engine tool is registered; the registry is exactly the PRO tool set (SDK + extension tools).
  for (const id of Object.keys(TOOLS)) assert.ok(TOOL_REGISTRY[id], id);
  assert.deepEqual(Object.keys(TOOL_REGISTRY).sort(), Object.keys(PRO_TOOLS).sort());
  for (const d of Object.values(TOOL_REGISTRY)) {
    assert.ok(d.name && d.category && d.icon && d.geometry, d.id);
    assert.equal(d.coordinateSystem, "time-price");
    assert.equal(d.serialization.version, 2);
    assert.equal(typeof d.render, "function");
    assert.equal(typeof d.hitTest, "function");
    assert.ok(d.requires.includes("ohlcv"));
  }
  assert.ok(REGISTERED_TOOL_IDS.has("fib-retracement"));
  assert.equal(unsupportedScale(TOOL_REGISTRY.trendline, "log"), null);
  assert.match(unsupportedScale(TOOL_REGISTRY.ellipse, "log") ?? "", /visual only/);
  assert.throws(() => buildRegistry({ ...TOOLS, extra: TOOLS.trendline }), /no registry metadata/);
});

test("instances: legacy migration preserves geometry and meaning (incl. Fibonacci levels)", () => {
  const legacyFib = { kind: "fib" as const, a: { t: T0, p: 120 }, b: { t: T0 + 5 * DAY, p: 100 }, color: "#22c55e" };
  assert.ok(isLegacyDrawing(legacyFib));
  assert.ok(isLegacyDrawing({ kind: "hline", p: 101, color: "#fff" }));
  assert.ok(!isLegacyDrawing({ kind: "hline", a: { t: 1, p: 1 } }));
  assert.ok(!isLegacyDrawing({ kind: "script", a: { t: 1, p: 1 }, b: { t: 1, p: 1 } }));
  const i = migrateLegacy(legacyFib, 0, ctx);
  assert.equal(i.tool, "fib-retracement");
  assert.deepEqual(i.style.levels, LEGACY_FIB_LEVELS);
  assert.deepEqual(validateInstance(i), []);
  // Legacy price = b + (a − b)·f equals the engine's fibRetracement(a, b) at every level.
  for (const { level, price } of fibRetracement(120, 100, LEGACY_FIB_LEVELS)) assert.ok(Math.abs(price - (100 + (120 - 100) * level)) < 1e-9);
  const h = migrateLegacy({ kind: "hline", p: 101 }, 1, ctx, T0);
  assert.deepEqual(h.points, [{ time: T0, price: 101 }]);
  assert.equal(h.tool, "horizontal-line");
});

test("instances: validation, timeframe visibility, ownership, round trip", () => {
  const i = migrateLegacy({ kind: "trend", a: { t: T0, p: 1 }, b: { t: T0 + DAY, p: 2 } }, 0, ctx);
  assert.ok(validateInstance({ ...i, owner: "someone@example.com" }).length, "owner must be opaque");
  assert.ok(validateInstance({ ...i, schemaVersion: 3 as never }).length);
  assert.ok(validateInstance({ ...i, points: [{ time: T0, price: NaN }, i.points[1]] }).length);
  assert.ok(validateInstance({ ...i, timeframes: ["daily"] }).length);
  const tfOnly = { ...i, timeframes: ["1D"] };
  assert.equal(toDrawingData(tfOnly, "5m").visible, false);
  assert.equal(toDrawingData(tfOnly, "1D").visible, true);
  assert.equal(canModify(i, "u1"), true);
  assert.equal(canModify(i, "u2"), false);
  assert.equal(canModify({ ...i, locked: true }, "u1"), false);
  const back = fromDrawingData(toDrawingData(i), 0, ctx, i);
  assert.deepEqual(back, i);
  assert.ok(!JSON.stringify(toDrawingData(i)).match(/"x"|"y"/), "no pixel coordinates stored");
});

test("safe import: size cap, schema validation, migration, ownership rewrite, id de-duplication", () => {
  assert.equal(importDrawings("x".repeat(1_000_001), ctx).rejected[0].reason, "file larger than 1 MB");
  assert.equal(importDrawings("{nope", ctx).rejected[0].reason, "not valid JSON");
  const foreign = { ...migrateLegacy({ kind: "ray", a: { t: T0, p: 1 }, b: { t: T0 + DAY, p: 2 } }, 0, ctx), owner: "attacker", id: "a" };
  const r = importDrawings(JSON.stringify({ format: "xchart-drawings", drawings: [
    { kind: "trend", a: { t: T0, p: 1 }, b: { t: T0 + DAY, p: 2 } },
    foreign, { ...foreign },
    { type: "trendline", points: [{ time: T0, price: 1 }, { time: T0 + DAY, price: 2 }] },
    { type: "eval", points: [] }, { kind: "trend", a: { t: "x", p: 1 }, b: { t: 1, p: 1 } }, null,
  ] }), ctx);
  assert.equal(r.ok.length, 4);
  assert.equal(r.migrated, 2);
  assert.equal(r.rejected.length, 3);
  assert.ok(r.ok.every((d) => d.owner === "u1" && d.chartId === "c1"));
  assert.equal(new Set(r.ok.map((d) => d.id)).size, 4);
  const ex = exportDrawings(r.ok, ctx.instrument);
  assert.equal(ex.version, 2);
  assert.ok(!JSON.stringify(ex).includes("@"));
  assert.equal(importDrawings(ex, ctx).ok.length, 4, "export → import round trip");
});

test("24 primitives: validation, observed-data provenance, render and hit-test", () => {
  assert.equal(PRIMITIVE_KINDS.length, 24);
  const g: PaneGeo = { x: (t) => (t - T0) / DAY * 10, y: (p) => 500 - p, width: 600, top: 0, height: 500, barWidth: 10 };
  const P = (d: number, p: number) => ({ t: T0 + d * DAY, p });
  const samples: Primitive[] = [
    { kind: "point", at: P(1, 100) }, { kind: "line", a: P(0, 100), b: P(10, 110) }, { kind: "ray", a: P(0, 100), b: P(10, 110) }, { kind: "segment", a: P(0, 100), b: P(10, 110) },
    { kind: "parallel", a: P(0, 100), b: P(10, 110), offset: 20 }, { kind: "polygon", pts: [P(0, 100), P(10, 100), P(5, 150)] }, { kind: "curve", pts: [P(0, 100), P(5, 120), P(10, 100)] },
    { kind: "arc", center: P(10, 100), edge: P(14, 100), from: 0, to: Math.PI }, { kind: "circle", center: P(10, 100), edge: P(14, 100) }, { kind: "ellipse", a: P(0, 100), b: P(10, 150) },
    { kind: "region", upper: [P(0, 120), P(10, 130)], lower: [P(0, 100), P(10, 110)] }, { kind: "rectangle", a: P(0, 100), b: P(10, 150) }, { kind: "text", at: P(1, 100), text: "hi" },
    { kind: "handle", at: P(1, 100) }, { kind: "label", at: P(1, 100), text: "L" }, { kind: "measure", a: P(0, 100), b: P(10, 110) }, { kind: "price-band", from: 100, to: 110 },
    { kind: "time-band", from: P(0, 0).t, to: P(5, 0).t }, { kind: "histogram-cell", t0: P(0, 0).t, t1: P(1, 0).t, p0: 100, p1: 101, value: 5, max: 10, provenance: prov() },
    { kind: "heatmap-cell", t0: P(0, 0).t, t1: P(1, 0).t, p0: 100, p1: 101, intensity: 0.5, provenance: prov() },
    { kind: "trade-marker", at: P(1, 100), qty: 100, side: "unknown", provenance: prov() },
    { kind: "profile-bar", anchorT: P(0, 0).t, p0: 100, p1: 101, value: 5, max: 10, widthBars: 10, provenance: prov() },
    { kind: "confidence-band", upper: [P(10, 120), P(15, 130)], lower: [P(10, 100), P(15, 95)], level: 0.9, method: "bootstrap" },
    { kind: "price-path", pts: [P(10, 100), P(15, 110)] },
  ];
  assert.deepEqual(samples.map((s) => s.kind).sort(), [...PRIMITIVE_KINDS].sort());
  const calls: string[] = [];
  const ctx2d = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 10 }) : typeof k === "string" && /^[a-z]/.test(k) && !["fillStyle", "strokeStyle", "lineWidth", "globalAlpha", "font", "textAlign", "textBaseline"].includes(k) ? (...a: unknown[]) => calls.push(String(k) + a.length) : undefined), set: () => true }) as unknown as CanvasRenderingContext2D;
  for (const s of samples) {
    assert.deepEqual(validatePrimitive(s), [], s.kind);
    renderPrimitive(ctx2d, g, s);
  }
  assert.ok(calls.length > 40);
  for (const k of OBSERVED_KINDS) {
    const s = samples.find((x) => x.kind === k)! as Primitive & { provenance?: unknown };
    assert.ok(validatePrimitive({ ...s, provenance: undefined }).length, `${k} without provenance is refused`);
  }
  assert.ok(validatePrimitive({ kind: "confidence-band", upper: [P(0, 1)], lower: [P(0, 0)], level: 95, method: "x" }).length, "level is a fraction");
  assert.ok(hitPrimitive(g, samples[3], { x: 50, y: 500 - 105 }));
  assert.ok(!hitPrimitive(g, samples[3], { x: 50, y: 0 }));
  assert.ok(hitPrimitive(g, samples[11], { x: 50, y: 500 - 120 }));
  assert.ok(hitPrimitive(g, samples[8], { x: 140, y: 400 }));
  assert.ok(hitPrimitive(g, samples[7], { x: 100, y: 440 }), "lower half of arc (canvas y down, 0..π)");
  assert.ok(!hitPrimitive(g, samples[7], { x: 100, y: 360 }));
});

test("AI drawings: declarative only, evidence required, no future evidence, data-dependent actions unavailable", () => {
  assert.equal(AI_ACTIONS.length, 12);
  const a = { action: "draw-trendline", points: [{ time: T0, price: 100 }, { time: T0 + 5 * DAY, price: 105 }], evidence: [{ kind: "bar", time: T0, value: 100, label: "swing low" }], rationale: "Rising lows", promptId: "p", promptVersion: "1" };
  assert.deepEqual(validateAiAction(a), []);
  const r = aiActionToDrawing(a, T0 + 49 * DAY);
  assert.equal(r.status, "ok");
  if (r.status === "ok") assert.equal(r.value.type, "trendline");
  assert.ok(validateAiAction({ ...a, evidence: [] }).length);
  assert.ok(validateAiAction({ ...a, script: "x" }).length);
  assert.ok(validateAiAction({ ...a, rationale: "() => fetch('/x')" }).length);
  assert.equal(aiActionToDrawing({ ...a, evidence: [{ ...a.evidence[0], time: T0 + 99 * DAY }] }, T0 + 49 * DAY).status, "unavailable");
  const liq = { ...a, action: "draw-liquidity-zone", points: [], zone: { upper: 110, lower: 100, from: T0, to: T0 + DAY } };
  const u = aiActionToDrawing(liq, T0 + 49 * DAY);
  assert.equal(u.status, "unavailable");
  if (u.status === "unavailable") assert.deepEqual(u.missing, ["depth"]);
  assert.equal(aiActionToDrawing({ ...liq, action: "draw-oi-zone" }, T0 + 49 * DAY).status, "ok");
});

// ---------- the single drawing engine bound to /charts geometry ----------
function fakeEngine(): EngineGeometry & { redraws: number } {
  const e = {
    redraws: 0,
    xOfIndex: (i: number) => i * 10,
    getPlotWidth: () => 600,
    getPanes: () => [{ id: "main", top: 0, height: 500 }],
    priceToY: (p: number, pane = "main") => (pane === "main" ? 500 - (p - 50) * 5 : null),
    yToPrice: (y: number, pane = "main") => (pane === "main" ? 50 + (500 - y) / 5 : null),
    requestRedraw: () => void e.redraws++,
  };
  return e;
}
const ptr = (x: number, y: number, over: Partial<PointerInfo> = {}): PointerInfo => ({ x, y, index: x / 10, price: 50 + (500 - y) / 5, paneId: "main", shift: false, ctrl: false, pointerType: "mouse", ...over });

test("drawing host: /charts geometry drives the SDK engine (create, magnet, drag, lock, hide, undo/redo, pixels never stored)", () => {
  const eng = fakeEngine();
  const events: DrawingEvent[] = [];
  const host = createDrawingHost({ engine: () => eng, bars: () => bars, fmt: (p) => p.toFixed(2), timeLabel: String, emit: (e) => events.push(e) });
  assert.equal(host.indexOfTime(T0 + 3 * DAY), 3);
  assert.equal(host.geometry("missing"), null);
  const m = new DrawingManager(host);
  const del = m.delegate();
  // Create a trend line by two clicks with the magnet on: anchors snap to bar OHLC.
  m.setTool("trendline");
  const y = (p: number) => 500 - (p - 50) * 5;
  del.down!(ptr(100, y(110.6))); // bar 10 close = 111 (within 12px)
  del.up!(ptr(100, y(110.6)));
  del.down!(ptr(200, y(121.2))); // bar 20 close = 121
  del.up!(ptr(200, y(121.2)));
  const [d] = m.serialize();
  assert.equal(d.type, "trendline");
  assert.deepEqual(d.points, [{ time: T0 + 10 * DAY, price: 111 }, { time: T0 + 20 * DAY, price: 121 }]);
  assert.ok(!("x" in d.points[0]), "anchors are time/price only");
  assert.ok(events.some((e) => e.type === "create"));
  assert.equal(m.tool(), null);
  // Magnet off: raw price.
  m.snap = false;
  m.setTool("horizontal-line");
  del.down!(ptr(300, y(130.4)));
  assert.ok(Math.abs(m.serialize()[1].points[0].price - 130.4) < 1e-9);
  // Body drag moves both anchors by whole bars and price.
  m.select(null);
  assert.equal(del.down!(ptr(150, y(116))), true);
  del.move!(ptr(170, y(126)));
  del.up!(ptr(170, y(126)));
  assert.deepEqual(m.dataOf(d.id).points.map((p) => p.time), [T0 + 12 * DAY, T0 + 22 * DAY]);
  // Undo / redo.
  assert.ok(m.undo());
  assert.deepEqual(m.dataOf(d.id).points.map((p) => p.time), [T0 + 10 * DAY, T0 + 20 * DAY]);
  assert.ok(m.redo());
  assert.equal(m.dataOf(d.id).points[0].time, T0 + 12 * DAY);
  // Locked drawings are not modified by drag or Delete.
  m.patch(d.id, { locked: true });
  const before = JSON.stringify(m.dataOf(d.id).points);
  del.down!(ptr(170, y(126)));
  del.move!(ptr(250, y(140)));
  del.up!(ptr(250, y(140)));
  assert.equal(JSON.stringify(m.dataOf(d.id).points), before);
  m.select(d.id);
  del.key!({ key: "Delete", ctrlKey: false, metaKey: false, shiftKey: false } as KeyboardEvent);
  assert.ok(m.get(d.id), "locked drawing survived Delete");
  // Hidden drawings are not selectable.
  m.patch(d.id, { locked: false, visible: false });
  m.select(null);
  assert.equal(m.hitTest(170, y(126)), null);
  // Zoom/pan/resize: change geometry → same anchors, new pixels (meaning unchanged).
  eng.xOfIndex = (i) => i * 20 - 100;
  m.patch(d.id, { visible: true });
  const hit = m.hitTest(12 * 20 - 100, y(m.dataOf(d.id).points[0].price));
  assert.equal(hit?.id, d.id);
  assert.equal(JSON.stringify(m.dataOf(d.id).points), before);
});

test("/charts uses the single SDK drawing engine (no second engine, legacy drawing backend retired)", () => {
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.ok(!/LEGACY_TOOL|tool=\{legacyTool\}|drawings=\{layout\.drawings\}/.test(term), "legacy engine drawing props removed");
  assert.match(term, /useChartDrawings\(/);
  assert.match(term, /REGISTERED_TOOL_IDS/);
  const hook = readFileSync("components/chart/pro/use-chart-drawings.ts", "utf8");
  assert.match(hook, /new DrawingManager\(/);
  // The manager's delegate is the engine's interaction (wrapped only by box zoom, which passes everything through when off).
  assert.match(hook, /setInteraction\(withBoxZoom\(m\.delegate\(\)\)\)/);
  assert.match(hook, /if \(!st\.on\) return inner\.down\?\.\(p\) \?\? false;/);
  // Drawing control buttons that were "planned" in B.02 are now backed.
  for (const c of ["magnet", "stay", "lock-all", "hide-all", "redo"]) assert.match(term, new RegExp(`"?${c}"?: (true|dr\\.)`), c);
});
