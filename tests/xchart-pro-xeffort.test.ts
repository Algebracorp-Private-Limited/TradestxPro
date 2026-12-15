import { test } from "node:test";
import assert from "node:assert/strict";
import { STUDY_READINESS } from "../lib/xchart-pro/study-readiness.ts";
import { PROXY_LABEL, XEFFORT_VERSION, xeffort } from "../lib/xchart-pro/studies/xeffort.ts";
import { ADVANCED_STUDIES, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

type B = { t: number; o: number; h: number; l: number; c: number; v: number };

/** Deterministic uniform in [0, 1). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 2 ** 32; };
}

function series(n = 200, seed = 58) {
  const r = rng(seed), out: B[] = [];
  let c = 1000;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = o + (r() - 0.5) * 10;
    out.push({ t: 1_700_000_000 + i * 86_400, o, h: Math.max(o, c) + 1 + r() * 2, l: Math.min(o, c) - 1 - r() * 2, c, v: 10_000 + Math.round(r() * 5_000) });
  }
  return out;
}

test("synthetic bars with known volume and movement give the expected ratios", () => {
  // Constant 2-point moves on 1,000 volume, then one bar moving 8 points on 1,000 volume (4× typical).
  const bars: B[] = [];
  let c = 100;
  for (let i = 0; i < 80; i++) {
    const o = c;
    c = o + (i === 79 ? 8 : i % 2 ? 2 : -2);
    bars.push({ t: i * 86_400, o, h: Math.max(o, c) + 0.5, l: Math.min(o, c) - 0.5, c, v: 1_000 });
  }
  const r = xeffort(bars, {}, { lookback: 50, minSamples: 20 });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.version, XEFFORT_VERSION);
  const typical = r.bars[60], spike = r.bars[79];
  assert.equal(typical.move, 2);
  assert.equal(typical.raw, 0.002);
  assert.equal(typical.efficiency, 1);
  assert.equal(spike.raw, 0.008);
  assert.equal(spike.efficiency, 4);
  assert.equal(spike.percentile, 100);
  assert.equal(spike.cls, "efficient");
  // OI-adjusted movement: |Δclose| / |ΔOI|.
  const oi = bars.map((_, i) => 50_000 + i * 100);
  const withOi = xeffort(bars, { oi });
  assert.equal(withOi.status === "ok" && withOi.bars[79].oiMove, 0.08);
  // Delta and depth ratios, when supplied from files.
  const delta = bars.map((_, i) => (i % 2 ? 400 : -400));
  const depth = bars.map(() => 200);
  const f = xeffort(bars, { delta, depth, oi });
  assert.ok(f.status === "ok");
  if (f.status !== "ok") return;
  assert.equal(f.bars[79].deltaEff, 0.02);
  assert.equal(f.bars[79].resistance, 0.04);
  assert.ok(f.components.every((x) => x.available), "every component is available with all inputs");
});

test("percentiles use past bars only (prefix equality)", () => {
  const bars = series(220);
  const oi = bars.map((_, i) => 80_000 + Math.round(Math.sin(i / 5) * 3_000));
  const full = xeffort(bars, { oi });
  assert.ok(full.status === "ok");
  if (full.status !== "ok") return;
  for (const k of [60, 120, 180]) {
    const part = xeffort(bars.slice(0, k), { oi: oi.slice(0, k) });
    assert.ok(part.status === "ok");
    if (part.status !== "ok") continue;
    assert.deepEqual(part.bars, full.bars.slice(0, k), `bars before ${k} unchanged by later data`);
    assert.deepEqual(part.proxies, full.proxies.filter((p) => p.index < k));
  }
  // Changing a future bar never changes an earlier value.
  const edited = bars.map((b, i) => (i === 150 ? { ...b, c: b.c + 50, h: b.h + 50, v: b.v * 9 } : b));
  const e = xeffort(edited, { oi });
  assert.ok(e.status === "ok");
  if (e.status === "ok") assert.deepEqual(e.bars.slice(0, 150), full.bars.slice(0, 150));
});

test("zero-volume and low-volume bars return unavailable; series without volume are unavailable", () => {
  const bars = series(120);
  bars[90] = { ...bars[90], v: 0 };
  bars[95] = { ...bars[95], v: 50 }; // far below 0.1× the median
  const r = xeffort(bars);
  assert.ok(r.status === "ok");
  if (r.status !== "ok") return;
  for (const i of [90, 95]) {
    assert.equal(r.bars[i].raw, null);
    assert.equal(r.bars[i].percentile, null);
    assert.equal(r.bars[i].cls, null);
    assert.ok(r.bars[i].reason && /volume/i.test(r.bars[i].reason!));
  }
  assert.equal(r.bars[0].reason, "No previous close.");
  assert.ok(r.summary.unavailable >= 2);
  const none = xeffort(series(120).map((b) => ({ ...b, v: 0 })));
  assert.equal(none.status, "unavailable");
  assert.equal(xeffort(series(10)).status, "unavailable");
  assert.throws(() => xeffort(series(120), { oi: [1, 2, 3] }), /one value per bar/);
  assert.throws(() => xeffort(series(120), {}, { lookback: 5 }), /lookback/);
});

test("absorption proxies carry the proxy label; aggression needs file delta", () => {
  const bars = series(160);
  // Plant heavy volume on a narrow bar.
  const b = bars[140];
  bars[140] = { ...b, h: Math.max(b.o, b.c) + 0.1, l: Math.min(b.o, b.c) - 0.1, c: b.o + 0.05, v: 200_000 };
  const r = xeffort(bars);
  assert.ok(r.status === "ok");
  if (r.status !== "ok") return;
  const p = r.proxies.find((x) => x.index === 140);
  assert.ok(p, "planted bar is a proxy event");
  assert.ok(r.proxies.every((x) => x.label === PROXY_LABEL && /proxy/.test(x.label)));
  assert.equal(r.components.find((c) => c.id === "aggression-vs-movement")!.available, false);
  assert.match(r.components.find((c) => c.id === "delta-efficiency")!.reason, /trade-level/);
  assert.match(r.components.find((c) => c.id === "liquidity-resistance")!.reason, /depth/);
  // Large delta with a quiet close-to-close move: effort without result.
  const delta = bars.map((_, i) => (i === 140 ? 90_000 : 1_000 + (i % 13) * 50));
  const f = xeffort(bars, { delta });
  assert.ok(f.status === "ok" && f.bars[140].aggression);
  assert.ok(f.status === "ok" && f.summary.aggression >= 1);
});

test("components match the readiness entry and the menu entry is active", () => {
  const entry = STUDY_READINESS.find((s) => s.study === "xeffort")!;
  const r = xeffort(series(120));
  assert.ok(r.status === "ok");
  if (r.status !== "ok") return;
  assert.deepEqual(r.components.map((c) => c.id), entry.components.map((c) => c.id));
  assert.deepEqual(r.components.map((c) => c.label), entry.components.map((c) => c.name));
  const menu = ADVANCED_STUDIES.find((s) => s.id === "xeffort")!;
  assert.equal(menu.status, "active");
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("xeffort"));
  assert.ok(r.components.filter((c) => !c.available).every((c) => c.reason.length > 0));
});
