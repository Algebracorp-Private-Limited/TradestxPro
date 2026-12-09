import test from "node:test";
import assert from "node:assert/strict";
import { PRO_TOOLS, TOOL_REGISTRY, EXTENSION_TOOL_IDS, REGISTERED_TOOL_IDS, unsupportedScale } from "../lib/xchart-pro/registry.ts";
import { lineSlope, screenAngle, LINE_TOOLS } from "../lib/xchart-pro/tools/lines.ts";
import { DrawingManager, validateStyle } from "../lib/xchart-sdk/drawings/manager.ts";
import { atrAt, pivots, wls, lineAt, type OBar } from "../lib/xchart-pro/analytics/core.ts";
import * as T from "../lib/xchart-pro/analytics/trend.ts";
import { validateOverlay } from "../lib/xchart-pro/contracts/overlay.ts";
import { AUTO_TREND_TOOLS, AUTO_TOOL_BY_ID } from "../lib/xchart-pro/auto-tools.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { VERIFIED_CAPABILITIES } from "../lib/xchart-pro/contracts/market-data.ts";
import { evaluateAlert, linePriceAt } from "../lib/xchart-pro/alerts.ts";
import { sanitizeStyleTemplates } from "../lib/xchart-pro/style-templates.ts";
import { createDrawingHost } from "../lib/xchart-pro/drawing-host.ts";
import { DRAWING_TYPES, type DrawingData } from "../lib/xchart-sdk/drawings/types.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";

const DAY = 86400, T0 = 1_600_000_000 - (1_600_000_000 % DAY);
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Random-walk OHLCV with volume and OI. */
function walk(n: number, seed = 1, drift = 0.05): OBar[] {
  const r = rng(seed);
  const out: OBar[] = [];
  let c = 100, oi = 1e5;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = Math.max(1, o + drift + (r() - 0.5) * 3);
    const h = Math.max(o, c) + r() * 1.5, l = Math.min(o, c) - r() * 1.5;
    oi += (r() - 0.45) * 500;
    out.push({ t: T0 + i * DAY, o, h, l, c, v: 1000 + Math.round(r() * 5000), oi });
  }
  return out;
}
/** Bars built from a close path with fixed wicks. */
const fromCloses = (cs: number[], wick = 0.5): OBar[] => cs.map((c, i) => ({ t: T0 + i * DAY, o: i ? cs[i - 1] : c, h: Math.max(c, i ? cs[i - 1] : c) + wick, l: Math.min(c, i ? cs[i - 1] : c) - wick, c, v: 1000 }));
const ok = <V>(r: { status: string; value?: V }) => {
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.value as V;
};

// ------------------------------------------------------------ standard tools 1–10
test("standard trendline tools 1–10 are all real engine tools with metadata", () => {
  const standard = ["trendline", "ray", "info-line", "extended-line", "trend-angle", "horizontal-line", "horizontal-ray", "vertical-line", "cross-line", "arrow"];
  for (const id of standard) {
    assert.ok(PRO_TOOLS[id], id);
    assert.ok(REGISTERED_TOOL_IDS.has(id), id);
    assert.ok(TOOL_REGISTRY[id].styleKeys.includes("color"));
  }
  // Extension tools are exactly the PRO tools that are not SDK built-ins; every B.04 line tool is one of them.
  assert.deepEqual([...EXTENSION_TOOL_IDS].sort(), Object.keys(PRO_TOOLS).filter((id) => !(DRAWING_TYPES as readonly string[]).includes(id)).sort());
  for (const id of Object.keys(LINE_TOOLS)) assert.ok(EXTENSION_TOOL_IDS.includes(id), id);
  assert.equal(Object.keys(TOOL_REGISTRY).length, Object.keys(PRO_TOOLS).length);
  // Statistic labels are validated style keys; unknown keys are still rejected.
  validateStyle({ priceLabels: true, timeLabels: false, percentChange: true, barCount: true });
  assert.throws(() => validateStyle({ priceLabels: "yes" }));
  assert.throws(() => validateStyle({ script: "x" }));
});

test("trend angle semantics: slope per bar and compounded %/bar are scale-invariant; the screen angle is not", () => {
  const a = { time: 0, price: 100 }, b = { time: 10, price: 121 };
  const s = lineSlope(a, b, 2);
  assert.equal(s.perBar, 10.5);
  assert.ok(Math.abs(s.pctPerBar - 10) < 1e-9); // 1.1² = 1.21
  // Doubling every price (a different instrument scale) keeps %/bar.
  assert.ok(Math.abs(lineSlope({ time: 0, price: 200 }, { time: 10, price: 242 }, 2).pctPerBar - 10) < 1e-9);
  // Screen angle depends on pixel geometry (zoom): same anchors, different px → different angle.
  assert.equal(screenAngle({ x: 0, y: 100 }, { x: 100, y: 0 }), 45);
  assert.ok(Math.abs(screenAngle({ x: 0, y: 100 }, { x: 200, y: 0 }) - 26.565) < 1e-3);
  assert.match(unsupportedScale(TOOL_REGISTRY["trend-angle"], "log") ?? "", /visual only/);
  assert.equal(lineSlope(a, b, 0).perBar, NaN);
});

test("tool pack registers on the single engine and renders/hit-tests", () => {
  const bars = walk(30);
  const geo = { xOfIndex: (i: number) => i * 10, getPlotWidth: () => 400, getPanes: () => [{ id: "main", top: 0, height: 300 }], priceToY: (p: number) => 300 - p, yToPrice: (y: number) => 300 - y, requestRedraw() {} };
  const m = new DrawingManager(createDrawingHost({ engine: () => geo, bars: () => bars, fmt: String, timeLabel: String, emit() {} }));
  for (const id of EXTENSION_TOOL_IDS) m.registerTool(id, PRO_TOOLS[id]);
  const pt = (i: number, p: number) => ({ time: bars[i].t, price: p });
  m.add({ type: "info-line", points: [pt(2, 100), pt(8, 120)] });
  m.add({ type: "trend-angle", points: [pt(2, 100), pt(8, 120)] });
  m.add({ type: "cross-line", points: [pt(5, 150)] });
  m.add({ type: "price-zone", points: [pt(10, 210), pt(11, 200)], text: "Demand zone" });
  m.add({ type: "trendline", points: [pt(2, 100), pt(8, 120)], style: { priceLabels: true, timeLabels: true, percentChange: true, barCount: true } });
  const calls: string[] = [];
  const ctx = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 10 }) : ["fillText", "stroke", "fill", "arc", "lineTo", "moveTo", "rect"].includes(String(k)) ? (...a: unknown[]) => calls.push(`${String(k)}:${a.join(",")}`) : () => {}), set: () => true }) as unknown as CanvasRenderingContext2D;
  m.layer().draw({ ctx, theme: { draw: "#fff", text: "#fff", bg: "#000", select: "#f00" } as never, pane: { id: "main", top: 0, height: 300, width: 400 }, from: 0, to: 29, spacing: 10, barCount: 30, xOfIndex: geo.xOfIndex, indexOfX: (x) => x / 10, yOfPrice: (p) => 300 - p, priceOfY: (y) => 300 - y, bar: (i) => bars[i] as never, axisLabel() {} });
  const texts = calls.filter((c) => c.startsWith("fillText")).join("|");
  assert.match(texts, /bars/);
  assert.match(texts, /° \(screen\)/);
  assert.match(texts, /Demand zone 200–210/);
  assert.match(texts, /20 \(\+20\.00%\) · 6 bars/);
  // Hit tests: cross-line vertical arm, zone body extended to the right edge.
  assert.equal(m.hitTest(50, 10)?.id, "cross-line-3");
  assert.equal(m.hitTest(390, 95)?.id, "price-zone-4");
  const saved = m.serialize();
  assert.ok(saved.every((d) => d.points.every((p) => !("x" in p))));
});

// ------------------------------------------------------------ core maths
test("pivots are confirmed k bars later and never earlier (no future leakage)", () => {
  const bars = walk(200, 7);
  const all = pivots(bars, 199, 3);
  for (const p of all) {
    assert.equal(p.confirmedAt, p.i + 3);
    const w = bars.slice(p.i - 3, p.i + 4);
    if (p.kind === "high") assert.equal(Math.max(...w.map((b) => b.h)), p.price);
    else assert.equal(Math.min(...w.map((b) => b.l)), p.price);
  }
  for (const asOf of [50, 100, 150]) {
    const sub = pivots(bars, asOf, 3);
    assert.deepEqual(sub, all.filter((p) => p.confirmedAt <= asOf));
  }
});

test("WLS equals the closed form; exact lines give R² = 1", () => {
  const xs = [0, 1, 2, 3, 4], ys = [1, 3, 2, 5, 4], ws = [1, 2, 1, 3, 1];
  const f = wls(xs, ys, ws)!;
  let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  xs.forEach((x, i) => { sw += ws[i]; sx += ws[i] * x; sy += ws[i] * ys[i]; sxx += ws[i] * x * x; sxy += ws[i] * x * ys[i]; });
  const b = (sw * sxy - sx * sy) / (sw * sxx - sx * sx);
  assert.ok(Math.abs(f.slope - b) < 1e-12);
  assert.ok(Math.abs(f.intercept - (sy - b * sx) / sw) < 1e-12);
  const exact = wls([0, 1, 2, 3], [5, 7, 9, 11])!;
  assert.equal(exact.slope, 2);
  assert.equal(exact.r2, 1);
  assert.equal(wls([1], [1]), null);
  assert.equal(wls([2, 2, 2], [1, 2, 3]), null);
});

test("quantile line is the exact minimiser (matches brute force over all interpolating lines)", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const r = rng(seed), n = 6 + Math.floor(r() * 14);
    const xs = Array.from({ length: n }, (_, i) => i), ys = xs.map((x) => 0.3 * x + (r() - 0.5) * 6);
    for (const tau of [0.1, 0.5, 0.9]) {
      const q = T.quantileLine(xs, ys, tau)!;
      const loss = (a: number, b: number) => ys.reduce((s, y, j) => { const e = y - a - b * xs[j]; return s + (e >= 0 ? tau * e : (tau - 1) * e); }, 0);
      let best = Infinity;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const b = (ys[j] - ys[i]) / (xs[j] - xs[i]); best = Math.min(best, loss(ys[i] - b * xs[i], b)); }
      assert.ok(Math.abs(q.loss - best) < 1e-9, `seed ${seed} τ ${tau}: ${q.loss} vs ${best}`);
      assert.ok(Math.abs(loss(q.intercept, q.slope) - q.loss) < 1e-9);
    }
  }
  assert.equal(T.quantileLine([0, 1], [0, 1], 1), null);
});

// ------------------------------------------------------------ no-lookahead property for every generator
test("every automatic tool is causal: identical result with future bars removed or altered", () => {
  const bars = walk(400, 11);
  const asOf = 300;
  const truncated = bars.slice(0, asOf + 1);
  const altered = [...truncated, ...walk(99, 99, -2).map((b, i) => ({ ...b, t: bars[asOf].t + (i + 1) * DAY, o: b.o * 3, h: b.h * 3, l: b.l * 3, c: b.c * 3 }))];
  for (const tool of AUTO_TREND_TOOLS) {
    const a = JSON.stringify(tool.run(bars, asOf)), b = JSON.stringify(tool.run(truncated, asOf)), c = JSON.stringify(tool.run(altered, asOf));
    assert.equal(a, b, `${tool.id} reads bars after asOf`);
    assert.equal(a, c, `${tool.id} depends on future bars`);
  }
});

test("every successful overlay satisfies the overlay contract and never confirms before its data", () => {
  for (const seed of [3, 5, 8]) {
    const bars = walk(350, seed, seed === 5 ? -0.08 : 0.06);
    for (const tool of AUTO_TREND_TOOLS) {
      const r = tool.run(bars, 349);
      for (const o of r.overlays) {
        assert.deepEqual(validateOverlay(o), [], `${tool.id}: ${validateOverlay(o).join("; ")}`);
        assert.ok(o.formationTime <= bars[349].t);
        if (o.confirmationTime !== null) assert.ok(o.confirmationTime >= o.formationTime && o.confirmationTime <= bars[349].t);
        assert.ok(!/probab|chance of|likelihood/i.test(o.methodology.replace(/not a probability/gi, "")), `${tool.id} methodology must not claim probability`);
        for (const d of o.drawings) for (const p of d.points) assert.ok(p.time <= bars[349].t + 2 * DAY, `${tool.id} anchor after asOf`);
      }
      for (const u of r.unavailable) assert.ok(u.reason.length > 10 && u.missing.length > 0);
    }
  }
});

// ------------------------------------------------------------ individual tools (constructed data)
/** Rising support through lows at known bars: zig-zag around 100 + 0.5·i with troughs every 10 bars. */
function risingZigzag(n = 120): OBar[] {
  const cs = Array.from({ length: n }, (_, i) => 100 + 0.5 * i + 4 * Math.abs(((i % 10) - 5) / 5) - 0);
  return fromCloses(cs, 0.2);
}

test("auto swing trendline: connects the last two valid swing lows; confirmed k bars after the second", () => {
  const bars = risingZigzag();
  const r = ok(T.autoSwingTrendline(bars, 119, "support", { k: 3 }));
  const [a, b] = r.drawings[0].points;
  const ia = (a.time - T0) / DAY, ib = (b.time - T0) / DAY;
  assert.equal(ia % 10, 5); // troughs at i ≡ 5 (mod 10)
  assert.equal(ib % 10, 5);
  assert.ok(ib <= 119 - 3);
  assert.equal(r.overlay.confirmationTime, bars[ib + 3].t);
  assert.equal(r.stats.broken, false);
  // Slope recovered from the constructed trend (0.5 per bar).
  assert.ok(Math.abs((r.stats.slopePerBar as number) - 0.5) < 1e-9);
});

test("multi-touch trendline finds a line touched by ≥3 pivots", () => {
  const bars = risingZigzag(150);
  const r = ok(T.multiTouchTrendline(bars, 149, "support", { k: 3 }));
  assert.ok((r.stats.touches as number) >= 3);
  assert.equal(r.overlay.evidence.filter((e) => e.label === "pivot low").length >= 3, true);
});

test("breakout trendline: break confirmed only after N closes beyond; retest and failure states", () => {
  // Resistance at 110: peaks at bars 10, 20, 30, 40; then a breakout from bar 46 onward.
  const cs: number[] = [];
  for (let i = 0; i < 46; i++) cs.push(102 + 8 * (1 - Math.abs(((i % 10) - 5) / 5)) ** 2 - (i % 10 === 0 ? 0 : 0));
  for (let i = 46; i < 70; i++) cs.push(115 + (i - 46) * 0.3);
  const bars = cs.map((c, i) => ({ t: T0 + i * DAY, o: i ? cs[i - 1] : c, h: Math.max(c, i ? cs[i - 1] : c) + (i % 10 === 0 && i < 46 ? 0.5 : 0.1), l: Math.min(c, i ? cs[i - 1] : c) - 0.1, c, v: 1000 }));
  const r = ok(T.breakoutTrendline(bars, 69, "resistance", { k: 3, confirmBars: 2 }));
  const conf = r.overlay.lifecycle.find((e) => e.state === "CONFIRMED");
  assert.ok(conf, "breakout confirmed");
  const breakIdx = (conf!.time - T0) / DAY;
  assert.ok(breakIdx >= 47, "two consecutive closes needed → not before bar 47");
  // At an asOf before the second close, the same line is still only being watched.
  const early = ok(T.breakoutTrendline(bars, breakIdx - 1, "resistance", { k: 3, confirmBars: 2 }));
  assert.equal(early.stats.state, "watching");
  // Failure: closes drop back under the line afterwards.
  const failBars = [...bars.slice(0, 50), ...Array.from({ length: 6 }, (_, j) => ({ ...bars[49], t: bars[49].t + (j + 1) * DAY, o: 100, h: 101, l: 99, c: 100 }))];
  const f = ok(T.breakoutTrendline(failBars, failBars.length - 1, "resistance", { k: 3, confirmBars: 2 }));
  assert.equal(f.stats.state, "failed");
  assert.equal(f.overlay.lifecycle[f.overlay.lifecycle.length - 1].state, "INVALIDATED");
});

test("ATR-adjusted trendline: band = ±m·ATR(14) at asOf", () => {
  const bars = risingZigzag(120);
  const r = ok(T.atrAdjustedTrendline(bars, 119, "support", { k: 3, bandAtr: 1.5 }));
  const atr = atrAt(bars, 119);
  assert.ok(Math.abs((r.stats.band as number) - 1.5 * atr) < 1e-5);
  const [mid, up] = r.drawings;
  assert.ok(Math.abs(up.points[0].price - mid.points[0].price - 1.5 * atr) < 1e-9);
});

test("multi-timeframe trendline: completed higher-timeframe groups only; confirmation at the group close", () => {
  const bars = walk(400, 21, 0.1);
  const { bars: htf, map } = T.resample(bars, 402 - 3, 5);
  assert.equal(htf.length, Math.floor(400 / 5));
  assert.equal(htf[3].h, Math.max(...bars.slice(15, 20).map((b) => b.h)));
  assert.equal(htf[3].c, bars[19].c);
  assert.equal(T.resample(bars, 17, 5).bars.length, 3, "the forming 4th group is excluded");
  assert.equal(map[2].end, 14);
  const r = T.mtfTrendline(bars, 399, "support");
  if (r.status === "ok") {
    const ct = (r.value.overlay.confirmationTime! - T0) / DAY;
    assert.equal((ct + 1) % 5, 0, "confirmed on the last bar of a 5-bar group");
  }
  assert.throws(() => T.mtfTrendline(bars, 399, "support", { factor: 1 }));
});

test("volume-weighted and regression trendlines match WLS/OLS; missing volume is unavailable", () => {
  const bars = walk(120, 4);
  const r = ok(T.volumeWeightedTrendline(bars, 119, { window: 50 }));
  const xs = Array.from({ length: 50 }, (_, j) => 70 + j);
  const f = wls(xs, xs.map((i) => (bars[i].h + bars[i].l + bars[i].c) / 3), xs.map((i) => bars[i].v!))!;
  assert.ok(Math.abs((r.stats.slopePerBar as number) - f.slope) < 1e-6);
  const noVol = bars.map((b) => ({ ...b, v: 0 }));
  const u = T.volumeWeightedTrendline(noVol, 119);
  assert.equal(u.status, "unavailable");
  const g = ok(T.regressionTrendline(fromCloses(Array.from({ length: 60 }, (_, i) => 50 + 2 * i)), 59, { window: 30 }));
  assert.equal(g.stats.slopePerBar, 2);
  assert.equal(g.stats.r2, 1);
});

test("quantile trendline: about τ of the lows lie below the support line", () => {
  const bars = walk(300, 9);
  const r = ok(T.quantileTrendline(bars, 299, "support", { window: 200, tau: 0.1 }));
  assert.ok(Math.abs((r.stats.shareBelow as number) - 0.1) <= 0.02, String(r.stats.shareBelow));
});

test("adaptive trendline: efficiency ratio 1 on a straight path gives the minimum half-life", () => {
  const r = ok(T.adaptiveTrendline(fromCloses(Array.from({ length: 80 }, (_, i) => 100 + i)), 79, { minHalfLife: 5, maxHalfLife: 50 }));
  assert.equal(r.stats.efficiencyRatio, 1);
  assert.equal(r.stats.halfLife, 5);
  assert.ok(Math.abs((r.stats.slopePerBar as number) - 1) < 1e-9);
});

test("trend strength: exponential trend scores 100 with exact %/bar; the score is R², documented as not a probability", () => {
  const r = ok(T.trendStrength(fromCloses(Array.from({ length: 60 }, (_, i) => 100 * 1.01 ** i)), 59));
  assert.equal(r.stats.score, 100);
  assert.equal(r.stats.direction, "uptrend");
  assert.ok(Math.abs((r.stats.pctPerBar as number) - 1) < 1e-3);
  assert.equal(r.overlay.strength, 100);
  assert.match(r.overlay.methodology, /R²/);
  const flat = ok(T.trendStrength(fromCloses(Array.from({ length: 60 }, (_, i) => 100 + (i % 2 ? 1 : -1))), 59));
  assert.equal(flat.stats.direction, "no significant trend");
});

test("trend exhaustion: stretch and run signals counted with evidence", () => {
  const cs = Array.from({ length: 60 }, (_, i) => 100 + (i % 2 ? 0.5 : -0.5));
  for (let i = 50; i < 60; i++) cs[i] = 100 + (i - 49) * 3; // vertical run-up
  const r = ok(T.trendExhaustion(fromCloses(cs), 59));
  assert.ok((r.stats.signals as number) >= 2);
  assert.ok((r.stats.zScore as number) >= 2);
  assert.ok((r.stats.upRun as number) >= 9);
  assert.equal(r.overlay.strength, null);
  const quiet = ok(T.trendExhaustion(fromCloses(Array.from({ length: 60 }, (_, i) => 100 + (i % 2 ? 0.5 : -0.5))), 59));
  assert.equal(quiet.stats.signals, 0);
  assert.equal(quiet.drawings.length, 0);
});

test("support/resistance zones cluster confirmed pivots; supply/demand zones mark the base before an impulse", () => {
  // Oscillation between 95 and 105 → resistance near 105, support near 95; last close in the middle.
  const cs = Array.from({ length: 120 }, (_, i) => 100 + 5 * Math.sin((i / 10) * Math.PI));
  cs[119] = 100;
  const bars = fromCloses(cs, 0.3);
  const sup = ok(T.supportZones(bars, 119)), res = ok(T.resistanceZones(bars, 119));
  const zs = (r: typeof sup) => r.drawings.map((d) => [Math.min(d.points[0].price, d.points[1].price), Math.max(d.points[0].price, d.points[1].price)]);
  assert.ok(zs(sup).some(([lo, hi]) => lo <= 95 && hi >= 94.5));
  assert.ok(zs(res).some(([lo, hi]) => hi >= 105 && lo <= 105.5));
  // Demand: 4 tight bars at 100±0.2, then an impulse +6.
  const base: OBar[] = [];
  const pre = walk(40, 2).map((b) => ({ ...b }));
  for (let i = 0; i < 4; i++) base.push({ t: 0, o: 100, h: 100.2, l: 99.8, c: 100.1, v: 1000 });
  const imp = { t: 0, o: 100, h: 107, l: 99.9, c: 106.5, v: 5000 };
  const after = Array.from({ length: 5 }, () => ({ t: 0, o: 106, h: 107, l: 105.5, c: 106.2, v: 1000 }));
  const seq = [...pre.map((b) => ({ ...b, o: 100 + (b.o - 100) * 0.1 + 0.0, h: 100 + (b.h - 100) * 0.1 + 1.5, l: 100 + (b.l - 100) * 0.1 - 1.5, c: 100 + (b.c - 100) * 0.1 })), ...base, imp, ...after].map((b, i) => ({ ...b, t: T0 + i * DAY }));
  const dz = T.supplyDemandZones(seq, seq.length - 1).filter((z) => z.kind === "demand");
  const z = dz.find((x) => x.impulse === 44);
  assert.ok(z, JSON.stringify(dz));
  assert.equal(z!.lo, 99.8);
  assert.equal(z!.hi, 100.2);
  assert.equal(z!.state, "fresh");
  // A later close below the base invalidates it.
  const broken = [...seq, { t: seq[seq.length - 1].t + DAY, o: 101, h: 101, l: 98, c: 99, v: 1000 }];
  assert.equal(T.supplyDemandZones(broken, broken.length - 1).find((x) => x.impulse === 44)?.state, "invalidated");
});

test("OI-confirmed trendline: unavailable without OI; conventional build-up reading, never dealer positioning", () => {
  const bars = risingZigzag(120);
  const u = T.oiConfirmedTrendline(bars, 119, "support", { k: 3 });
  assert.equal(u.status, "unavailable");
  const withOi = bars.map((b, i) => ({ ...b, oi: 1e5 + i * 1000 }));
  const r = ok(T.oiConfirmedTrendline(withOi, 119, "support", { k: 3 }));
  assert.equal(r.stats.reading, "long build-up");
  assert.equal(r.stats.oiConfirmed, true);
  assert.ok(!/dealer|market maker/i.test(JSON.stringify(r)));
  const falling = bars.map((b, i) => ({ ...b, oi: 2e5 - i * 1000 }));
  assert.equal(ok(T.oiConfirmedTrendline(falling, 119, "support", { k: 3 })).stats.oiConfirmed, false);
});

test("VWAP-aligned trendline: anchored VWAP computed from the first pivot", () => {
  const bars = risingZigzag(120).map((b, i) => ({ ...b, v: 1000 + (i % 7) * 100 }));
  const r = ok(T.vwapAlignedTrendline(bars, 119, "support", { k: 3 }));
  const ia = (r.drawings[0].points[0].time - T0) / DAY;
  let pv = 0, vv = 0;
  for (let i = ia; i <= 119; i++) { pv += ((bars[i].h + bars[i].l + bars[i].c) / 3) * bars[i].v!; vv += bars[i].v!; }
  assert.ok(Math.abs((r.stats.avwapAtAsOf as number) - pv / vv) < 1e-3);
  assert.equal(typeof r.stats.aligned, "boolean");
  assert.equal(T.vwapAlignedTrendline(bars.map((b) => ({ ...b, v: 0 })), 119, "support", { k: 3 }).status, "unavailable");
});

test("liquidity, order-flow and gamma confirmation return explicit unavailable states; gamma uses an unsigned estimate", () => {
  const l = T.liquidityConfirmedTrendline(), f = T.orderFlowConfirmedTrendline();
  assert.equal(l.status, "unavailable");
  assert.equal(f.status, "unavailable");
  if (f.status === "unavailable") assert.match(f.reason, /not trade events/);
  const bars = risingZigzag(120);
  assert.equal(T.gammaConfluenceTrendline(bars, 119, "support").status, "unavailable");
  const prov: Provenance = { provider: "test", instrument: "X", exchange: "NSE", exchangeTime: bars[119].t, receiptTime: bars[119].t, quality: "verified", freshness: "eod", entitlement: "public-eod", nature: "observed", missing: [] };
  const line = ok(T.autoSwingTrendline(bars, 119, "support", { k: 3 })).stats.priceAtAsOf as number;
  const chain = { provenance: prov, spot: 160, multiplier: 50, strikes: [{ strike: Math.round(line), callGamma: 0.01, putGamma: 0.01, callOI: 1e5, putOI: 1e5 }, { strike: 300, callGamma: 0.001, putGamma: 0.001, callOI: 10, putOI: 10 }] };
  const g = ok(T.gammaConfluenceTrendline(bars, 119, "support", chain, { k: 3, nearAtr: 5 }));
  assert.equal(g.stats.confluence, true);
  assert.ok(!/dealer position|bullish|bearish/i.test(JSON.stringify(g.drawings)));
  assert.equal(T.gammaConfluenceTrendline(bars, 119, "support", { ...chain, provenance: { ...prov, exchangeTime: bars[119].t + 10 * DAY } }).status, "unavailable", "chain later than the chart");
});

// ------------------------------------------------------------ catalogue, rail, alerts, templates
test("auto tool catalogue: tools 11–30, each on the rail; data-gated tools are not offered as active", () => {
  assert.deepEqual(AUTO_TREND_TOOLS.map((t) => t.number), Array.from({ length: 20 }, (_, i) => 11 + i));
  const slots = new Set(DRAWING_GROUPS.flatMap((g) => g.tools.map((s) => s.tool)));
  for (const t of AUTO_TREND_TOOLS) assert.ok(slots.has(t.id), t.id);
  const gated = AUTO_TREND_TOOLS.filter((t) => !t.requires.every((c) => VERIFIED_CAPABILITIES.has(c))).map((t) => t.number).sort();
  assert.deepEqual(gated, [28, 29, 30]);
  assert.ok(AUTO_TOOL_BY_ID["auto-swing-trendline"]);
});

test("alerts: close crossings, zone entry/exit, ray/segment extent", () => {
  const idx = (t: number) => t;
  const d = (type: string, pts: [number, number][], style = {}): DrawingData => ({ id: "a", type, points: pts.map(([time, price]) => ({ time, price })), style, locked: false, visible: true });
  const b = (t: number, c: number) => ({ t, h: c + 1, l: c - 1, c });
  const tl = d("trendline", [[0, 100], [10, 110]], { extendRight: true });
  assert.equal(linePriceAt(tl, 20, idx), 120);
  assert.deepEqual(evaluateAlert(tl, b(19, 118), b(20, 121), idx), [{ kind: "cross-up", time: 20, level: 120 }]);
  assert.deepEqual(evaluateAlert(tl, b(19, 120), b(20, 119), idx).map((e) => e.kind), ["cross-down"]);
  assert.deepEqual(evaluateAlert(d("trendline", [[0, 100], [10, 110]]), b(19, 118), b(20, 121), idx), [], "segment does not extend");
  assert.deepEqual(evaluateAlert(d("horizontal-ray", [[50, 100]]), b(19, 99), b(20, 101), idx), [], "ray starts later");
  const z = d("price-zone", [[0, 110], [1, 100]]);
  assert.deepEqual(evaluateAlert(z, b(5, 95), b(6, 105), idx).map((e) => e.kind), ["enter-zone"]);
  assert.deepEqual(evaluateAlert(z, b(5, 105), b(6, 112), idx).map((e) => e.kind), ["exit-zone"]);
  assert.deepEqual(evaluateAlert({ ...tl, visible: false }, b(19, 118), b(20, 121), idx), []);
});

test("style templates are validated before use", () => {
  const t = sanitizeStyleTemplates({ trendline: { color: "#ff0000", lineWidth: 3 }, ray: { lineWidth: 99 }, bogus: { color: "#fff" }, "info-line": { onload: "x" } }, REGISTERED_TOOL_IDS);
  assert.deepEqual(Object.keys(t), ["trendline"]);
  assert.deepEqual(sanitizeStyleTemplates("x", REGISTERED_TOOL_IDS), {});
});

test("line helper matches the drawn geometry", () => {
  assert.equal(lineAt({ i1: 2, p1: 10, i2: 6, p2: 30 }, 4), 20);
});
