import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TERMINAL_CHART_TYPES, isTerminalStyle, isPriceStyle, engineStyle, SETTINGS_FIELDS, cleanSettings, buildDerived, usableOnPriceAxis,
  rebaseCompare, PRICE_AXIS_HIDDEN, TERMINAL_DEFAULTS, type HostBar,
} from "../lib/xchart-pro/chart-types.ts";
import { computeDerived, DERIVED_KINDS, resolveSettings } from "../lib/xchart-sdk/derived/index.ts";
import { TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

const T0 = Date.UTC(2025, 0, 1) / 1000;
function daily(n: number, seed = 5): HostBar[] {
  let s = seed, p = 1000;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    const o = p; p = Math.max(10, p * (1 + (rnd() - 0.49) * 0.03));
    return { t: T0 + i * 86400, o, h: Math.max(o, p) * (1 + rnd() * 0.01), l: Math.min(o, p) * (1 - rnd() * 0.01), c: p, v: 1000 };
  });
}

test("16 distinct chart types: 11 time-based, 5 price-based (the SDK's derived kinds)", () => {
  const ids = TERMINAL_CHART_TYPES.map((t) => t.id);
  assert.equal(ids.length, 16);
  assert.equal(new Set(ids).size, 16);
  assert.equal(TERMINAL_CHART_TYPES.filter((t) => t.axis === "time").length, 11);
  assert.deepEqual(TERMINAL_CHART_TYPES.filter((t) => t.axis === "price").map((t) => t.id).sort(), [...DERIVED_KINDS].sort());
  for (const t of TERMINAL_CHART_TYPES) { assert.ok(isTerminalStyle(t.id)); assert.equal(isPriceStyle(t.id), t.axis === "price"); }
  assert.equal(isTerminalStyle("bogus"), false);
  assert.equal(isTerminalStyle(undefined), false);
});

test("engine mapping: Heikin-Ashi and line-with-markers are flags on the engine's draw types", () => {
  assert.deepEqual(engineStyle("heikin"), { type: "candles", markers: false, heikin: true });
  assert.deepEqual(engineStyle("line-markers"), { type: "line", markers: true, heikin: false });
  assert.deepEqual(engineStyle("hollow"), { type: "hollow", markers: false, heikin: false });
});

test("buildDerived is the SDK engine's output (no second implementation)", () => {
  const bars = daily(400);
  const src = bars.map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c }));
  for (const kind of DERIVED_KINDS) {
    const r = buildDerived(kind, bars, {});
    assert.ok(r.ok, kind);
    if (!r.ok) continue;
    const ref = computeDerived(kind, src, r.settings as never);
    assert.deepEqual(r.points, ref, kind);
    assert.equal(r.bars.length, r.points.length);
    r.bars.forEach((b, i) => assert.deepEqual([b.o, b.h, b.l, b.c], [r.points[i].open, r.points[i].high, r.points[i].low, r.points[i].close]));
    assert.ok(r.methodology.length > 20);
    assert.ok(r.provisional >= 0 && r.provisional <= r.points.length);
  }
  const pf = buildDerived("point-and-figure", bars, {});
  assert.ok(pf.ok && typeof pf.boxLevel === "function");
});

test("cleanSettings keeps valid editable fields, drops unknown keys and falls back on invalid values", () => {
  for (const kind of DERIVED_KINDS) assert.deepEqual(cleanSettings(kind, {}), resolveSettings(kind, TERMINAL_DEFAULTS[kind] as never));
  // Terminal defaults scale with the instrument: 1 × ATR(14) rather than the SDK's fixed 1-point size.
  assert.equal(cleanSettings("renko", {}).method, "atr");
  assert.equal(cleanSettings("line-break", {}).lines, resolveSettings("line-break", {}).lines);
  const r = cleanSettings("renko", { method: "fixed", size: 5, upColor: "#000", evil: "x" });
  assert.equal(r.method, "fixed");
  assert.equal(r.size, 5);
  assert.equal("evil" in r, false);
  assert.equal(r.upColor, resolveSettings("renko", {}).upColor);
  const bad = cleanSettings("renko", { method: "fixed", size: -3, reversal: 2 });
  assert.equal(bad.reversal, 2);
  assert.notEqual(bad.size, -3);
  assert.deepEqual(cleanSettings("kagi", "nonsense"), resolveSettings("kagi", { method: "atr" }));
  for (const kind of DERIVED_KINDS) for (const f of SETTINGS_FIELDS[kind]) assert.ok(f.key in resolveSettings(kind, {}), `${kind}.${f.key}`);
});

test("errors are reported, not hidden", () => {
  const r = buildDerived("renko", [], {});
  assert.ok(r.ok ? r.points.length === 0 : r.error.length > 0);
  const bars = daily(50);
  const huge = buildDerived("renko", bars, { method: "fixed", size: 1e7 });
  assert.ok(huge.ok && huge.points.length <= 1);
  // Too many points: the SDK's guard surfaces as an error message for the strip.
  const tiny = buildDerived("renko", daily(3000), { method: "fixed", size: 0.0001 });
  assert.equal(tiny.ok, false);
  assert.ok(!tiny.ok && /too many points/.test(tiny.error));
});

test("indicators needing volume or session time are excluded on price axes", () => {
  assert.equal(usableOnPriceAxis("sma"), true);
  assert.equal(usableOnPriceAxis("rsi"), true);
  assert.equal(usableOnPriceAxis("obv"), false);
  assert.equal(usableOnPriceAxis("vwap"), false);
  assert.equal(usableOnPriceAxis("cmf"), false);
  assert.match(PRICE_AXIS_HIDDEN, /drawings/);
});

test("compare rebasing matches exact times only and never fills gaps", () => {
  const main = [{ t: 1, c: 100 }, { t: 2, c: 110 }, { t: 3, c: 120 }, { t: 4, c: 130 }];
  const other = [{ t: 2, c: 50 }, { t: 4, c: 60 }, { t: 9, c: 99 }];
  const r = rebaseCompare(main, other);
  assert.equal(r.anchorIndex, 1);
  assert.equal(r.matched, 2);
  assert.ok(Number.isNaN(r.values[0]) && Number.isNaN(r.values[2]));
  assert.ok(Math.abs(r.values[1] - 110) < 1e-9);
  assert.ok(Math.abs(r.values[3] - 132) < 1e-9);
  const none = rebaseCompare(main, [{ t: 7, c: 1 }]);
  assert.equal(none.anchorIndex, null);
  assert.ok(none.values.every(Number.isNaN));
});

test("workspace: chart type and compare are active actions", () => {
  for (const a of ["chart-type", "compare"]) assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes(a));
  const items = TOP_MENUS.flatMap((m) => [m, ...m.items]);
  const cmp = items.find((x) => x.id === "compare");
  assert.ok(cmp && cmp.status === "active");
});

test("performance: every derived type on 20,000 bars", () => {
  // Bounded series (a multiplicative walk over 20,000 bars drifts by orders of magnitude, which the SDK refuses with
  // a "too many points" error for a fixed ATR brick: that guard is covered by the error test).
  let s = 9;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const bars = Array.from({ length: 20000 }, (_, i) => {
    const c = 1000 + 150 * Math.sin(i / 60) + (rnd() - 0.5) * 20, o = c + (rnd() - 0.5) * 10;
    return { t: T0 + i * 86400, o, h: Math.max(o, c) + rnd() * 5, l: Math.min(o, c) - rnd() * 5, c, v: 1 };
  });
  const t = performance.now();
  for (const kind of DERIVED_KINDS) assert.ok(buildDerived(kind, bars, {}).ok);
  const ms = performance.now() - t;
  assert.ok(ms < 5000, `${ms.toFixed(0)} ms`); // about 0.7 s locally; headroom for CI runners
});
