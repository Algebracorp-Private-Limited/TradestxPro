import test from "node:test";
import assert from "node:assert/strict";
import { DrawingManager, validateStyle } from "../lib/xchart-sdk/drawings/manager.ts";
import { FIB_EXTENSION_COMMON, FIB_RETRACEMENT_COMMON, fibExtensionLevels, fibRetracement, fibRetracementLevels } from "../lib/xchart-sdk/drawings/geometry.ts";
import { PRO_TOOLS, TOOL_REGISTRY, EXTENSION_TOOL_IDS } from "../lib/xchart-pro/registry.ts";
import { FIB_TOOLS, FIB_DEFAULT_LEVELS, FIB_PRESETS, PHI } from "../lib/xchart-pro/tools/fib.ts";
import * as F from "../lib/xchart-pro/analytics/fib.ts";
import { atrAt, type OBar } from "../lib/xchart-pro/analytics/core.ts";
import { validateOverlay } from "../lib/xchart-pro/contracts/overlay.ts";
import { validateSmartZone } from "../lib/xchart-pro/contracts/zones.ts";
import { AUTO_FIB_TOOLS } from "../lib/xchart-pro/auto-tools.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { VERIFIED_CAPABILITIES } from "../lib/xchart-pro/contracts/market-data.ts";
import { createDrawingHost } from "../lib/xchart-pro/drawing-host.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";

const DAY = 86400, T0 = 1_600_000_000 - (1_600_000_000 % DAY);
const close = (a: number, b: number, eps = 1e-9, msg = "") => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${msg} ${a} vs ${b}`);
const ok = <V>(r: { status: string; value?: V }) => {
  assert.equal(r.status, "ok", JSON.stringify(r).slice(0, 400));
  return r.value as V;
};
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function walk(n: number, seed = 1, drift = 0.05): OBar[] {
  const r = rng(seed), out: OBar[] = [];
  let c = 100, oi = 1e5;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = Math.max(1, o + drift + (r() - 0.5) * 3);
    oi += (r() - 0.45) * 500;
    out.push({ t: T0 + i * DAY, o, h: Math.max(o, c) + r() * 1.5, l: Math.min(o, c) - r() * 1.5, c, v: 1000 + Math.round(r() * 5000), oi });
  }
  return out;
}
/** Bars along straight segments between waypoints [bar, price]; tiny wicks, so every waypoint is a strict pivot. */
function path(points: [number, number][], wick = 0.2): OBar[] {
  const cs: number[] = [];
  for (let k = 1; k < points.length; k++) {
    const [i0, p0] = points[k - 1], [i1, p1] = points[k];
    for (let i = i0; i < i1; i++) cs[i] = p0 + ((p1 - p0) * (i - i0)) / (i1 - i0);
  }
  cs[points[points.length - 1][0]] = points[points.length - 1][1];
  return cs.map((c, i) => ({ t: T0 + i * DAY, o: c, h: c + wick, l: c - wick, c, v: 1000 }));
}

// ------------------------------------------------------------ inventory
test("Fibonacci inventory: 11 standard drawing tools on the engine; 11 automatic tools (12–22) on the rail", () => {
  const standard = ["fib-retracement", "fib-extension", "fib-channel", "fib-timezones", "fib-fan", "fib-trend-time", "fib-circles", "fib-spiral", "fib-arcs", "fib-wedge", "fib-pitchfan"];
  for (const id of standard) {
    assert.ok(PRO_TOOLS[id] && TOOL_REGISTRY[id], id);
    assert.equal(TOOL_REGISTRY[id].category, "fibonacci");
  }
  for (const id of Object.keys(FIB_TOOLS)) assert.ok(EXTENSION_TOOL_IDS.includes(id));
  assert.deepEqual(AUTO_FIB_TOOLS.map((t) => t.number), Array.from({ length: 11 }, (_, i) => 12 + i));
  const g = DRAWING_GROUPS.find((x) => x.id === "fibonacci")!;
  const slots = g.tools.map((s) => s.tool);
  for (const id of [...standard, ...AUTO_FIB_TOOLS.map((t) => t.id)]) assert.ok(slots.includes(id), id);
  assert.equal(DRAWING_GROUPS.flatMap((x) => x.tools).filter((s) => /pitchfan/.test(s.tool)).length, 1, "pitchfan appears once");
  assert.deepEqual(AUTO_FIB_TOOLS.filter((t) => !t.requires.every((c) => VERIFIED_CAPABILITIES.has(c))).map((t) => t.number), [19, 20]);
});

test("ratios: the specified retracement/extension sets, presets, custom positive and negative ratios; validated settings", () => {
  assert.deepEqual(FIB_RETRACEMENT_COMMON, [0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.705, 0.786, 0.886, 1]);
  assert.deepEqual(FIB_EXTENSION_COMMON, [1.272, 1.414, 1.618, 2, 2.272, 2.618, 3.618, 4.236]);
  assert.ok(FIB_PRESETS.some((p) => p.levels.some((v) => v < 0)));
  for (const id of Object.keys(FIB_DEFAULT_LEVELS)) assert.ok(TOOL_REGISTRY[id].styleKeys.includes("levels"), id);
  validateStyle({ levels: [-0.618, 0, 0.5, 1, 4.236], levelColors: ["#f00", "#0f0", "#00f", "#fff", "#000"], hiddenLevels: [0.5], reverse: true, percentLabels: false, labelAlign: "right", logScale: true });
  assert.throws(() => validateStyle({ levels: Array(33).fill(0.5) }));
  assert.throws(() => validateStyle({ levelColors: ["javascript:alert(1)"] }));
  assert.throws(() => validateStyle({ labelAlign: "top" }));
  assert.throws(() => validateStyle({ hiddenLevels: [Infinity] }));
});

test("level maths: rising, falling, reversed, zero-length, linear and logarithmic", () => {
  const L = [0, 0.382, 0.5, 0.618, 1];
  const up = fibRetracementLevels(100, 200, L)!, down = fibRetracementLevels(200, 100, L)!;
  assert.deepEqual(up.map((l) => +l.price.toFixed(6)), [200, 161.8, 150, 138.2, 100]);
  assert.deepEqual(down.map((l) => +l.price.toFixed(6)), [100, 138.2, 150, 161.8, 200]);
  assert.deepEqual(fibRetracementLevels(100, 200, L, { reverse: true }), down, "reverse = measure from the other anchor");
  assert.deepEqual(fibRetracementLevels(100, 200, L), fibRetracement(100, 200, L), "same as the SDK's linear definition");
  assert.ok(fibRetracementLevels(150, 150, L)!.every((l) => l.price === 150), "zero-length anchors collapse to one price");
  // Logarithmic: equal ratios are equal percentage moves; 50% of 100→400 is the geometric mean 200.
  const lg = fibRetracementLevels(100, 400, [0, 0.5, 1], { log: true })!;
  close(lg[1].price, 200);
  close(lg[0].price, 400);
  close(lg[2].price, 100);
  assert.equal(fibRetracementLevels(-1, 400, [0.5], { log: true }), null);
  close(fibExtensionLevels(100, 200, 150, [1.618], { log: true })![0].price, 150 * 2 ** 1.618);
  close(fibExtensionLevels(100, 200, 150, [1.618])![0].price, 311.8);
  assert.equal(fibExtensionLevels(0, 200, 150, [1], { log: true }), null);
});

// ------------------------------------------------------------ rendering harness
type Geo = { sx: number; ox: number; py: (p: number) => number; ip: (y: number) => number };
function harness(bars: OBar[], g: Geo) {
  const geo = { xOfIndex: (i: number) => g.ox + i * g.sx, getPlotWidth: () => 800, getPanes: () => [{ id: "main", top: 0, height: 500 }], priceToY: g.py, yToPrice: g.ip, requestRedraw() {} };
  const m = new DrawingManager(createDrawingHost({ engine: () => geo, bars: () => bars, fmt: (p) => p.toFixed(2), timeLabel: String, emit() {} }));
  for (const id of EXTENSION_TOOL_IDS) m.registerTool(id, PRO_TOOLS[id]);
  const draw = () => {
    const calls: { k: string; a: unknown[]; stroke?: string }[] = [];
    let strokeStyle = "";
    const ctx = new Proxy({}, {
      get: (_t, k) => (k === "measureText" ? () => ({ width: 10 }) : (...a: unknown[]) => { calls.push({ k: String(k), a, stroke: strokeStyle }); }),
      set: (_t, k, v) => { if (k === "strokeStyle") strokeStyle = v; return true; },
    }) as unknown as CanvasRenderingContext2D;
    m.layer().draw({ ctx, theme: { draw: "#fff", text: "#fff", bg: "#000", select: "#f00" } as never, pane: { id: "main", top: 0, height: 500, width: 800 }, from: 0, to: bars.length - 1, spacing: g.sx, barCount: bars.length, xOfIndex: geo.xOfIndex, indexOfX: (x) => (x - g.ox) / g.sx, yOfPrice: g.py, priceOfY: g.ip, bar: (i) => bars[i] as never, axisLabel() {} });
    return calls;
  };
  return { m, draw };
}
const LIN: Geo = { sx: 6, ox: 0, py: (p) => 500 - 2 * (p - 50), ip: (y) => 50 + (500 - y) / 2 };
const ZOOM: Geo = { sx: 11, ox: -137, py: (p) => 640 - 3.7 * (p - 50), ip: (y) => 50 + (640 - y) / 3.7 };
const LOG: Geo = { sx: 6, ox: 0, py: (p) => 500 - 180 * Math.log(p / 50), ip: (y) => 50 * Math.exp((500 - y) / 180) };
const texts = (c: { k: string; a: unknown[] }[]) => c.filter((x) => x.k === "fillText").map((x) => String(x.a[0]));

test("all 11 standard tools render with level settings: colours, hidden levels, labels, alignment, fill, log", () => {
  const bars = walk(140, 3);
  const { m, draw } = harness(bars, LIN);
  const pt = (i: number, p: number) => ({ time: bars[i].t, price: p });
  const anchors: Record<string, ReturnType<typeof pt>[]> = {
    "fib-retracement": [pt(10, 100), pt(40, 200)], "fib-extension": [pt(10, 100), pt(30, 200), pt(40, 150)], "fib-channel": [pt(10, 100), pt(40, 120), pt(10, 90)],
    "fib-timezones": [pt(10, 100), pt(15, 100)], "fib-fan": [pt(10, 100), pt(40, 160)], "fib-trend-time": [pt(10, 100), pt(20, 150), pt(30, 120)],
    "fib-circles": [pt(60, 120), pt(70, 140)], "fib-spiral": [pt(60, 120), pt(70, 140)], "fib-arcs": [pt(60, 100), pt(70, 140)], "fib-wedge": [pt(60, 120), pt(80, 150), pt(80, 110)], "fib-pitchfan": [pt(60, 100), pt(70, 140), pt(75, 120)],
  };
  for (const [type, points] of Object.entries(anchors)) m.add({ type, points });
  const all = texts(draw());
  for (const s of ["61.8%  138.20", "161.8%  311.80", "38.2%", "13", "0.618 · 6 bars", "1.618", "50.0%"]) assert.ok(all.some((t) => t.includes(s)), s);
  // Settings on the retracement: per-level colour, hidden 50%, ratio-only labels, right alignment, background fill.
  const m2 = harness(bars, LIN);
  m2.m.add({ type: "fib-retracement", points: anchors["fib-retracement"], style: { levels: [0, 0.5, 0.618, 1], levelColors: ["#111111", "#222222", "#ff0000", "#444444"], hiddenLevels: [0.5], priceLabels: false, labelAlign: "right", fillOpacity: 0.1 } });
  const c2 = m2.draw(), t2 = texts(c2);
  assert.deepEqual(t2, ["0.0%", "61.8%", "100.0%"]);
  const y618 = LIN.py(138.2);
  assert.ok(c2.some((x) => x.k === "lineTo" && Math.abs((x.a[1] as number) - y618) < 1e-9 && x.stroke === "#ff0000"), "61.8% drawn in its own colour");
  assert.ok(c2.some((x) => x.k === "fillText" && x.a[0] === "61.8%" && (x.a[1] as number) > 200), "right-aligned label near the right anchor");
  assert.ok(c2.filter((x) => x.k === "rect").length >= 2, "background fill between visible levels");
  // Log scale and log calculation: the 50% level of 100→400 is drawn at 200.
  const m3 = harness(bars, LOG);
  m3.m.add({ type: "fib-retracement", points: [pt(10, 100), pt(40, 400)], style: { levels: [0.5], logScale: true } });
  const c3 = m3.draw();
  assert.ok(texts(c3).includes("50.0%  200.00"));
  assert.ok(c3.some((x) => x.k === "lineTo" && Math.abs((x.a[1] as number) - LOG.py(200)) < 1e-9));
  const m4 = harness(bars, LIN);
  m4.m.add({ type: "fib-retracement", points: [pt(10, -5), pt(40, 400)], style: { logScale: true } });
  assert.ok(texts(m4.draw()).includes("Log levels need positive prices"));
  const m5 = harness(bars, LIN);
  m5.m.add({ type: "fib-circles", points: [pt(10, 100), pt(10, 100)] });
  assert.ok(texts(m5.draw()).includes("Zero-length anchors: no levels"));
});

/** Polyline points of the drawing, mapped back to (bar, price) through the geometry's inverse. */
function inverted(c: { k: string; a: unknown[] }[], g: Geo) {
  return c.filter((x) => x.k === "lineTo" || x.k === "moveTo").map((x) => [((x.a[0] as number) - g.ox) / g.sx, g.ip(x.a[1] as number)]);
}
test("circles, arcs, spiral, wedge and pitchfan keep their bar–price meaning under zoom, pan, resize and log scale", () => {
  const bars = walk(140, 5);
  const pt = (i: number, p: number) => ({ time: bars[i].t, price: p });
  const specs = [
    { type: "fib-circles", points: [pt(60, 120), pt(70, 140)] }, { type: "fib-arcs", points: [pt(60, 100), pt(70, 140)] },
    { type: "fib-spiral", points: [pt(60, 120), pt(70, 140)] }, { type: "fib-wedge", points: [pt(60, 120), pt(80, 150), pt(80, 110)] },
    { type: "fib-pitchfan", points: [pt(60, 100), pt(70, 140), pt(75, 120)] },
  ];
  for (const s of specs) {
    const runs = [LIN, ZOOM, LOG].map((g) => {
      const h = harness(bars, g);
      h.m.add({ ...s, style: { showLabels: false } });
      return inverted(h.draw(), g);
    });
    // Pitchfan rays run to the plot's right edge, so their extent depends on the view; compare the common prefix.
    const n = s.type === "fib-pitchfan" ? 2 : runs[0].length;
    for (const r of runs.slice(1)) {
      if (s.type !== "fib-pitchfan") assert.equal(r.length, runs[0].length, s.type);
      for (let j = 0; j < n; j++) {
        close(r[j][0], runs[0][j][0], 1e-6, `${s.type} bar`);
        close(r[j][1], runs[0][j][1], 1e-6, `${s.type} price`);
      }
    }
  }
  // Level 1 of the circles and the spiral pass exactly through anchor 2 (bar 70, price 140).
  for (const type of ["fib-circles", "fib-spiral"]) {
    const h = harness(bars, ZOOM);
    h.m.add({ type, points: specs[0].points, style: { showLabels: false, levels: [1] } });
    const pts = inverted(h.draw(), ZOOM);
    assert.ok(pts.some(([i, p]) => Math.abs(i - 70) < 1e-6 && Math.abs(p - 140) < 1e-6), type);
  }
  // Spiral: radius grows by φ per quarter turn.
  close(PHI ** 4, 6.854101966249685);
  // Pitchfan 50% ray passes through the midpoint of B and C in bar–price space (72.5, 130).
  const h = harness(bars, LIN);
  h.m.add({ type: "fib-pitchfan", points: specs[4].points, style: { showLabels: false, levels: [0.5] } });
  const ray = inverted(h.draw(), LIN).slice(-33);
  const k = ray.findIndex(([i]) => i >= 72.5);
  const [i0, p0] = ray[k - 1], [i1, p1] = ray[k];
  close(p0 + ((p1 - p0) * (72.5 - i0)) / (i1 - i0), 130, 1e-9, "median ray");
});

test("time projections count trading bars across session gaps (bar-index convention)", () => {
  // Weekday bars: Friday → Monday skips two calendar days but is one bar.
  const bars: OBar[] = [];
  let t = T0;
  for (let i = 0; i < 80; i++) {
    bars.push({ t, o: 100, h: 101, l: 99, c: 100, v: 1 });
    t += DAY * (((i + 1) % 5) === 0 ? 3 : 1);
  }
  const { m, draw } = harness(bars, LIN);
  m.add({ type: "fib-trend-time", points: [{ time: bars[0].t, price: 100 }, { time: bars[10].t, price: 100 }, { time: bars[20].t, price: 100 }], style: { levels: [1, 1.618] } });
  const xs = draw().filter((c) => c.k === "moveTo").map((c) => c.a[0] as number);
  assert.ok(xs.includes(30 * LIN.sx), "C + 1×10 bars = bar 30");
  assert.ok(xs.some((x) => Math.abs(x - 36.18 * LIN.sx) < 1e-6), "C + 1.618×10 bars");
});

test("serialisation and reload keep every Fibonacci setting and redraw identically", () => {
  const bars = walk(100, 9);
  const a = harness(bars, LIN);
  const pt = (i: number, p: number) => ({ time: bars[i].t, price: p });
  a.m.add({ type: "fib-retracement", points: [pt(10, 100), pt(40, 200)], style: { levels: [-0.272, 0, 0.618, 1, 1.618], levelColors: ["#aa0000", "#00aa00", "#0000aa", "#aaaa00", "#00aaaa"], hiddenLevels: [1.618], reverse: true, labelAlign: "center", logScale: true, fillOpacity: 0.05 } });
  a.m.add({ type: "fib-wedge", points: [pt(50, 120), pt(70, 150), pt(70, 110)], style: { levels: [0.5, 1], hiddenLevels: [0.5] } });
  const saved = JSON.parse(JSON.stringify(a.m.serialize()));
  const b = harness(bars, LIN);
  for (const d of saved) b.m.add({ type: d.type, points: d.points, style: d.style, text: d.text });
  assert.deepEqual(b.m.serialize().map((d) => d.style), saved.map((d: { style: unknown }) => d.style));
  assert.deepEqual(JSON.stringify(b.draw()), JSON.stringify(a.draw()));
});

// ------------------------------------------------------------ automatic tools
// Up-swing 20→50 (pivots confirmed at 23 and 53); the pullback low at 98 is not yet confirmed at bar 100.
const SWING: [number, number][] = [[0, 150], [20, 100], [50, 200], [98, 150], [100, 151]];
// A, B, C = bars 20, 50, 70 (C confirmed at 73).
const ABC: [number, number][] = [[0, 150], [20, 100], [50, 200], [70, 150], [100, 175]];
test("zigzag: alternating confirmed swings ≥ minAtr·ATR; never earlier than confirmation", () => {
  const bars = walk(400, 11);
  const zz = F.zigzag(bars, 399);
  for (let j = 1; j < zz.length; j++) {
    assert.notEqual(zz[j].kind, zz[j - 1].kind);
    assert.ok(Math.abs(zz[j].price - zz[j - 1].price) >= 2 * atrAt(bars, zz[j].confirmedAt) - 1e-9);
  }
  for (const p of F.zigzag(bars, 200)) assert.ok(p.confirmedAt <= 200);
});

test("automatic retracement: last swing, confirmed k bars after its end, lifecycle tested → invalidated / expired", () => {
  const bars = path(SWING);
  const r = ok(F.autoFibRetracement(bars, 100));
  assert.equal(r.drawings[0].type, "fib-retracement");
  assert.deepEqual(r.drawings[0].points.map((p) => p.price), [99.8, 200.2]);
  assert.equal(r.overlay.confirmationTime, bars[53].t, "swing high at bar 50 confirmed at 53");
  assert.equal(r.stats.state, "tested");
  close(r.stats.deepestRetracement as number, (200.2 - 149.8) / 100.4, 1e-3);
  assert.deepEqual(validateOverlay(r.overlay), []);
  const broken = path([[0, 150], [20, 100], [50, 200], [90, 95]]);
  assert.equal(ok(F.autoFibRetracement(broken, 90)).stats.state, "invalidated");
  // New high beyond the swing end before any pullback pivot is confirmed: the zone expires.
  const ext = ok(F.autoFibRetracement(path([[0, 150], [20, 100], [50, 200], [60, 185], [62, 205]]), 62));
  assert.equal(ext.stats.state, "expired");
  assert.equal(ext.overlay.lifecycle.at(-1)!.state, "EXPIRED");
});

test("automatic extension: A, B, C from the last three swings; 100% projection = C + (B − A)", () => {
  const bars = path(ABC);
  const r = ok(F.autoFibExtension(bars, 100));
  assert.deepEqual(r.drawings[0].points.map((p) => p.price), [99.8, 200.2, 149.8]);
  const [A, B, C] = r.drawings[0].points.map((p) => p.price);
  close(r.stats.target100 as number, C + (B - A), 1e-3);
  assert.deepEqual(validateOverlay(r.overlay), []);
});

test("cluster zones: ≥ 3 levels from ≥ 2 swings; members inside the zone; volume-at-price approximation", () => {
  const bars = walk(500, 23);
  const zs = F.fibClusters(bars, 499);
  const tol = 0.3 * atrAt(bars, 499);
  for (const z of zs) {
    assert.ok(z.members.length >= 3 && new Set(z.members.map((m) => m.leg)).size >= 2);
    for (const m of z.members) assert.ok(m.price >= z.lo - tol && m.price <= z.hi + tol);
  }
  assert.ok(zs.length <= 5);
  close(F.volumeInRange([{ t: 0, o: 0, h: 10, l: 0, c: 5, v: 100 }], 0, 0, 2, 4), 20);
  close(F.volumeInRange([{ t: 0, o: 3, h: 3, l: 3, c: 3, v: 50 }], 0, 0, 2, 4), 50);
  assert.equal(F.volumeConfirmedFibZones(bars.map((b) => ({ ...b, v: undefined })), 499).status, "unavailable");
});

test("OI-confirmed zones: unavailable without OI; build-up swing with unwinding pullback is confirmed", () => {
  const bars = path(SWING);
  assert.equal(F.oiConfirmedFib(bars, 100).status, "unavailable");
  const withOi = bars.map((b, i) => ({ ...b, oi: i <= 50 ? 1e5 + i * 2000 : 2e5 - (i - 50) * 1500 }));
  const r = ok(F.oiConfirmedFib(withOi, 64));
  assert.equal(r.stats.swingReading, "long build-up");
  assert.equal(r.stats.pullbackReading, "long unwinding");
  assert.equal(r.stats.oiConfirmed, true);
  assert.ok(!/dealer position/i.test(JSON.stringify(r.drawings)));
});

test("VWAP-Fibonacci confluence: anchored VWAP from the swing start (brute force)", () => {
  const bars = path(SWING).map((b, i) => ({ ...b, v: 1000 + (i % 5) * 300 }));
  const r = ok(F.vwapFibConfluence(bars, 100));
  let pv = 0, vv = 0;
  for (let i = 20; i <= 100; i++) { pv += ((bars[i].h + bars[i].l + bars[i].c) / 3) * bars[i].v!; vv += bars[i].v!; }
  close(r.stats.avwap as number, pv / vv, 1e-4);
  assert.equal(F.vwapFibConfluence(bars.map((b) => ({ ...b, v: 0 })), 100).status, "unavailable");
});

test("liquidity unavailable; gamma needs a valid chain and stays unsigned", () => {
  assert.equal(F.liquidityFib().status, "unavailable");
  const bars = path(SWING);
  assert.equal(F.gammaFib(bars, 100).status, "unavailable");
  const prov: Provenance = { provider: "test", instrument: "X", exchange: "NSE", exchangeTime: bars[100].t, receiptTime: bars[100].t, quality: "verified", freshness: "eod", entitlement: "public-eod", nature: "observed", missing: [] };
  const chain = { provenance: prov, spot: 175, multiplier: 50, strikes: [{ strike: 150, callGamma: 0.02, putGamma: 0.02, callOI: 1e5, putOI: 1e5 }, { strike: 400, callGamma: 1e-4, putGamma: 1e-4, callOI: 1, putOI: 1 }] };
  const g = ok(F.gammaFib(bars, 100, chain));
  assert.equal(g.stats.confluence, true);
  assert.ok(!/bullish|bearish|dealer position/i.test(JSON.stringify(g.drawings)));
});

test("outcome statistics: empirical depth frequencies vs control ratios with Wilson intervals; needs ≥ 20 swings", () => {
  const swings = (d: number) => {
    const pts: [number, number][] = [[0, 100]];
    let p = 100;
    for (let k = 0; k < 30; k++) {
      p += 40; pts.push([pts[pts.length - 1][0] + 10, p]);
      p -= 40 * d; pts.push([pts[pts.length - 1][0] + 10, p]);
    }
    return path(pts);
  };
  const fib = F.fibOutcomeStats(swings(0.618), 600);
  assert.ok(fib.n >= 50);
  assert.ok(fib.fibNear >= Math.floor(fib.n / 2) && fib.controlNear === 0, JSON.stringify({ n: fib.n, f: fib.fibNear, c: fib.controlNear }));
  const ctl = F.fibOutcomeStats(swings(0.45), 600);
  assert.ok(ctl.controlNear >= Math.floor(ctl.n / 2) && ctl.fibNear === 0);
  const [lo, hi] = F.wilson(5, 10);
  close(lo, 0.2365896, 1e-6);
  close(hi, 0.7634104, 1e-6);
  const r = ok(F.fibOutcomeAnalysis(swings(0.618), 600));
  assert.equal(r.stats.detectableDifference, true);
  assert.match(r.overlay.methodology, /not a forecast/);
  assert.equal(F.fibOutcomeAnalysis(path(SWING), 100).status, "unavailable");
});

test("every automatic Fibonacci tool is causal and contract-valid; zone providers satisfy the integration contracts", () => {
  const bars = walk(520, 41);
  const asOf = 450, trunc = bars.slice(0, asOf + 1);
  const altered = [...trunc, ...walk(60, 5, -4).map((b, i) => ({ ...b, t: bars[asOf].t + (i + 1) * DAY }))];
  for (const t of AUTO_FIB_TOOLS) {
    const a = JSON.stringify(t.run(bars, asOf));
    assert.equal(a, JSON.stringify(t.run(trunc, asOf)), `${t.id} reads bars after asOf`);
    assert.equal(a, JSON.stringify(t.run(altered, asOf)), `${t.id} depends on future bars`);
    for (const o of t.run(bars, asOf).overlays) {
      assert.deepEqual(validateOverlay(o), [], t.id);
      assert.ok(!/probab|guarantee/i.test(o.methodology.replace(/not a (forecast|probability)/gi, "")), t.id);
    }
  }
  const zones = F.FIB_ZONE_PROVIDER.zones(bars, asOf);
  assert.ok(zones.length > 0);
  for (const z of zones) assert.deepEqual(validateSmartZone(z), [], z.id);
  assert.deepEqual(F.FIB_ZONE_PROVIDER.zones(trunc, asOf), zones);
  const lv = F.FIB_FRAME_SOURCE.levels(bars, asOf);
  assert.equal(lv.length, 7);
  assert.ok(lv.every((l) => l.time <= bars[asOf].t));
  assert.ok(validateSmartZone({ ...zones[0], score: 140 }).length > 0);
});
