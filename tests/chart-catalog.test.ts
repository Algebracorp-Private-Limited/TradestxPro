import test from "node:test";
import assert from "node:assert/strict";
import { INDICATORS, defaultParams, type Bar } from "../lib/ta/catalog.ts";
import { CHART_INDICATORS, CHART_INDICATOR_BY_ID, NEEDS_BENCHMARK } from "../lib/ta/chart-catalog.ts";
import { NATIVE_INDICATORS } from "../lib/xchart-sdk/indicators/native/index.ts";
import { resolveParams } from "../lib/xchart-sdk/indicators/validation.ts";
import type { IndicatorDefinition } from "../lib/xchart-sdk/indicators/types.ts";

function bars(n: number, volume = true): Bar[] {
  let p = 100, seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    const o = p;
    p = Math.max(1, p * (1 + (rnd() - 0.5) * 0.03));
    const h = Math.max(o, p) * (1 + rnd() * 0.01), l = Math.min(o, p) * (1 - rnd() * 0.01);
    return { t: 1_700_000_000 + i * 86_400, o, h, l, c: p, v: volume ? Math.round(1e5 + rnd() * 1e5) : 0 };
  });
}

test("the chart terminal lists every XChart native indicator except those needing a benchmark", () => {
  assert.equal(CHART_INDICATORS.length, INDICATORS.length + NATIVE_INDICATORS.length - NEEDS_BENCHMARK.length);
  assert.ok(CHART_INDICATORS.length >= 190);
  assert.equal(new Set(CHART_INDICATORS.map((d) => d.id)).size, CHART_INDICATORS.length, "ids are unique");
  for (const id of NEEDS_BENCHMARK) assert.equal(CHART_INDICATOR_BY_ID[id], undefined);
});

test("every terminal indicator computes on daily bars with at least one value per bar", () => {
  const b = bars(400);
  for (const d of CHART_INDICATORS) {
    const outs = d.compute(b, defaultParams(d), { intraday: false });
    assert.ok(outs.length > 0, d.id);
    for (const o of outs) assert.ok(o.values.length >= b.length, `${d.id}.${o.key}`); // longer = forward projection
    assert.ok(outs.some((o) => o.values.some(Number.isFinite)), `${d.id} draws something`);
  }
});

test("adapted native indicators return exactly the XChart definition's own values", () => {
  const b = bars(300);
  const input = { time: b.map((x) => x.t), open: b.map((x) => x.o), high: b.map((x) => x.h), low: b.map((x) => x.l), close: b.map((x) => x.c), volume: b.map((x) => x.v), intraday: false };
  for (const def of NATIVE_INDICATORS as IndicatorDefinition[]) {
    if (NEEDS_BENCHMARK.includes(def.id)) continue;
    const ours = CHART_INDICATOR_BY_ID[def.id].compute(b, defaultParams(CHART_INDICATOR_BY_ID[def.id]), { intraday: false });
    const ref = def.calculate(input, resolveParams(def, {}));
    for (const o of ours) assert.deepEqual(o.values, ref[o.key], `${def.id}.${o.key}`);
  }
});

test("on index data without volume, volume indicators draw nothing and price indicators still draw", () => {
  const b = bars(200, false);
  const needsVolume = new Set(NATIVE_INDICATORS.filter((n) => (n.requires ?? []).includes("volume")).map((n) => n.id));
  assert.ok(needsVolume.size > 0);
  for (const d of CHART_INDICATORS.filter((x) => NATIVE_INDICATORS.some((n) => n.id === x.id))) {
    const outs = d.compute(b, defaultParams(d), { intraday: false });
    if (needsVolume.has(d.id)) for (const o of outs) assert.ok(o.values.every((v) => !Number.isFinite(v)), d.id);
  }
  for (const id of ["frama", "ultsmoother", "laguerrersi"]) {
    const d = CHART_INDICATOR_BY_ID[id];
    assert.ok(d.compute(b, defaultParams(d), { intraday: false }).some((o) => o.values.some(Number.isFinite)), `${id} draws on index data`);
  }
});
