import test from "node:test";
import assert from "node:assert/strict";
import { DrawingManager, validateStyle } from "../lib/xchart-sdk/drawings/manager.ts";
import { PITCHFORK_VARIANTS, pitchforkModel } from "../lib/xchart-sdk/drawings/geometry.ts";
import { PRO_TOOLS, TOOL_REGISTRY, EXTENSION_TOOL_IDS, REGISTERED_TOOL_IDS } from "../lib/xchart-pro/registry.ts";
import { PITCHFORK_VARIANT_OF } from "../lib/xchart-pro/tools/pitchfork.ts";
import { gannAngleLabel, gannRatio, squareOfNine, squareOfNineAngle, squareOfNineTable } from "../lib/xchart-pro/tools/gann.ts";
import * as PF from "../lib/xchart-pro/analytics/pitchfork.ts";
import * as G from "../lib/xchart-pro/analytics/gann.ts";
import { zigzag } from "../lib/xchart-pro/analytics/fib.ts";
import { atrAt, atrSeries, type OBar } from "../lib/xchart-pro/analytics/core.ts";
import { validateOverlay } from "../lib/xchart-pro/contracts/overlay.ts";
import { ENGINE_INTERFACES, ENGINE_MODULES, runEngine, validateEngineOutput, type AnalyticalEngine } from "../lib/xchart-pro/contracts/engines.ts";
import { ok } from "../lib/xchart-pro/contracts/provenance.ts";
import { AUTO_GANN_TOOLS, AUTO_PITCHFORK_TOOLS, engineFromAutoTool } from "../lib/xchart-pro/auto-tools.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { VERIFIED_CAPABILITIES } from "../lib/xchart-pro/contracts/market-data.ts";
import { evaluateAlert, pitchforkAt } from "../lib/xchart-pro/alerts.ts";
import { createDrawingHost } from "../lib/xchart-pro/drawing-host.ts";
import type { DrawingData } from "../lib/xchart-sdk/drawings/types.ts";

const DAY = 86400, T0 = 1_600_000_000 - (1_600_000_000 % DAY);
const close = (a: number, b: number, eps = 1e-9, msg = "") => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${msg} ${a} vs ${b}`);
const okv = <V>(r: { status: string; value?: V }) => {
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
function path(points: [number, number][], wick = 0.2): OBar[] {
  const cs: number[] = [];
  for (let k = 1; k < points.length; k++) {
    const [i0, p0] = points[k - 1], [i1, p1] = points[k];
    for (let i = i0; i < i1; i++) cs[i] = p0 + ((p1 - p0) * (i - i0)) / (i1 - i0);
  }
  cs[points[points.length - 1][0]] = points[points.length - 1][1];
  return cs.map((c, i) => ({ t: T0 + i * DAY, o: c, h: c + wick, l: c - wick, c, v: 1000 }));
}

// ------------------------------------------------------------ rendering harness (as in the Fibonacci tests)
type Geo = { sx: number; ox: number; py: (p: number) => number; ip: (y: number) => number };
type Call = { k: string; a: unknown[]; stroke?: string };
function harness(bars: OBar[], g: Geo) {
  const geo = { xOfIndex: (i: number) => g.ox + i * g.sx, getPlotWidth: () => 800, getPanes: () => [{ id: "main", top: 0, height: 500 }], priceToY: g.py, yToPrice: g.ip, requestRedraw() {} };
  const m = new DrawingManager(createDrawingHost({ engine: () => geo, bars: () => bars, fmt: (p) => p.toFixed(2), timeLabel: String, emit() {} }));
  for (const id of EXTENSION_TOOL_IDS) m.registerTool(id, PRO_TOOLS[id]);
  const draw = () => {
    const calls: Call[] = [];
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
const GEOS = [LIN, ZOOM, LOG];
const texts = (c: Call[]) => c.filter((x) => x.k === "fillText").map((x) => String(x.a[0]));
const inverted = (c: Call[], g: Geo) => c.filter((x) => x.k === "lineTo" || x.k === "moveTo").map((x) => [((x.a[0] as number) - g.ox) / g.sx, g.ip(x.a[1] as number)]);

// ------------------------------------------------------------ inventory
test("inventory: 4 pitchforks and 8 Gann drawing tools on the single engine; automatic pitchfork 5–12 and Gann 8, 9, 11, 12", () => {
  const forks = ["pitchfork", "schiff-pitchfork", "modified-schiff-pitchfork", "inside-pitchfork"];
  const gann = ["gann-box", "gann-square-fixed", "gann-square", "gann-fan", "gann-grid", "gann-time-projection", "gann-price-projection", "gann-square-of-nine"];
  for (const id of forks) assert.equal(TOOL_REGISTRY[id].category, "pitchfork", id);
  for (const id of gann) {
    assert.equal(TOOL_REGISTRY[id].category, "gann", id);
    assert.ok(EXTENSION_TOOL_IDS.includes(id));
  }
  assert.deepEqual(Object.keys(PITCHFORK_VARIANT_OF).sort(), [...forks].sort());
  assert.deepEqual(AUTO_PITCHFORK_TOOLS.map((t) => t.number), [5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(AUTO_GANN_TOOLS.map((t) => t.number), [8, 9, 11, 12]);
  const gated = [...AUTO_PITCHFORK_TOOLS, ...AUTO_GANN_TOOLS].filter((t) => !t.requires.every((c) => VERIFIED_CAPABILITIES.has(c))).map((t) => t.id);
  assert.deepEqual(gated, ["auto-pitchfork-liquidity"]);
  const slots = DRAWING_GROUPS.flatMap((g) => g.tools.map((s) => s.tool));
  for (const id of [...forks, ...gann, ...AUTO_PITCHFORK_TOOLS.map((t) => t.id), ...AUTO_GANN_TOOLS.map((t) => t.id)]) assert.ok(slots.includes(id), id);
  for (const id of gann.filter((g) => g !== "gann-box" && g !== "gann-square" && g !== "gann-square-of-nine")) assert.ok(TOOL_REGISTRY[id].styleKeys.includes("pricePerBar"), id);
});

// ------------------------------------------------------------ pitchfork geometry
test("pitchfork variants: origin, median through the handle midpoint, tines through B and C; inside = translated Andrews fork", () => {
  const A = { i: 0, p: 100 }, B = { i: 10, p: 120 }, C = { i: 20, p: 80 };
  const a = pitchforkModel("andrews", A, B, C)!, s = pitchforkModel("schiff", A, B, C)!, ms = pitchforkModel("modified-schiff", A, B, C)!, ins = pitchforkModel("inside", A, B, C)!;
  assert.deepEqual(a.origin, A);
  assert.deepEqual(s.origin, { i: 0, p: 110 });
  assert.deepEqual(ms.origin, { i: 5, p: 110 });
  close(a.slope, 0);
  close(s.slope, (100 - 110) / 15);
  close(ms.slope, (100 - 110) / 10);
  for (const m of [a, s, ms]) {
    close(m.priceAt(0, 15), 100, 1e-12, m.variant + " median through M");
    close(m.priceAt(1, C.i), C.p, 1e-12, m.variant + " tine through C");
    close(m.priceAt(-1, B.i), B.p, 1e-12, m.variant + " tine through B");
  }
  close(ins.slope, a.slope);
  close(ins.width, a.width);
  close(ins.priceAt(0, 5), 110);
  assert.equal(pitchforkModel("andrews", { i: 15, p: 1 }, B, C), null, "vertical median");
  // Random anchors: B and C always lie on the ∓1 tines of every non-inside variant; levels are evenly spaced.
  const r = rng(4);
  for (let k = 0; k < 200; k++) {
    const P = () => ({ i: Math.round(r() * 100), p: 50 + r() * 100 });
    const [x, y, z] = [P(), P(), P()];
    for (const v of PITCHFORK_VARIANTS) {
      const m = pitchforkModel(v, x, y, z);
      if (!m) continue;
      if (v !== "inside") { close(m.priceAt(-1, y.i), y.p, 1e-9); close(m.priceAt(1, z.i), z.p, 1e-9); }
      close(m.priceAt(0.5, 7) - m.priceAt(0, 7), m.priceAt(2, 7) - m.priceAt(1.5, 7), 1e-9);
    }
  }
});

test("pitchfork rendering: every drawn point lies on its bar–price level on linear, zoomed and log scales; levels, colours, labels, fill", () => {
  const bars = walk(160, 3);
  const pt = (i: number, p: number) => ({ time: bars[i].t, price: p });
  const pts = [pt(20, 100), pt(40, 130), pt(60, 110)];
  const levels = [-2, -1, -0.5, 0, 0.5, 1, 2];
  for (const [type, v] of Object.entries(PITCHFORK_VARIANT_OF)) {
    const m = pitchforkModel(v, { i: 20, p: 100 }, { i: 40, p: 130 }, { i: 60, p: 110 })!;
    const fixedRuns: number[][][] = [];
    for (const g of GEOS) {
      for (const extendRight of [undefined, false]) {
        const h = harness(bars, g);
        h.m.add({ type, points: pts, style: { levels, showLabels: false, ...(extendRight === false ? { extendRight } : {}) } });
        const c = h.draw(), inv = inverted(c, g);
        // Each polyline of a level (25 points after its moveTo) satisfies price = model level price at its bar.
        const moves = c.map((x, j) => (x.k === "moveTo" ? j : -1)).filter((j) => j >= 0);
        let lines = 0;
        for (const j of moves) {
          const seq = inverted(c.slice(j, j + 25), g);
          if (seq.length < 25 || !c.slice(j + 1, j + 25).every((x) => x.k === "lineTo")) continue;
          const r = levels.find((rr) => seq.every(([i, p]) => Math.abs(p - m.priceAt(rr, i)) < 1e-6 * Math.max(1, Math.abs(p))));
          assert.ok(r !== undefined, `${type}: polyline off every level`);
          lines++;
        }
        // Without right extension a level exists only from its start bar to the fork's end, M + (M − origin).
        const end = m.mid.i + (m.mid.i - m.origin.i), expected = extendRight === false ? levels.filter((r) => m.startBar(r) < end - 1e-9).length : levels.length;
        assert.equal(lines, expected, `${type} draws ${expected} levels`);
        if (extendRight === false) fixedRuns.push(inv);
      }
    }
    for (const r of fixedRuns.slice(1)) {
      assert.equal(r.length, fixedRuns[0].length, type);
      r.forEach(([i, p], j) => { close(i, fixedRuns[0][j][0], 1e-6); close(p, fixedRuns[0][j][1], 1e-6); });
    }
  }
  // Settings: hidden level, per-level colour, ratio and price labels, fill between levels.
  const h = harness(bars, LIN);
  h.m.add({ type: "schiff-pitchfork", points: pts, style: { levels: [-1, 0, 0.5, 1], hiddenLevels: [0.5], levelColors: ["#111111", "#ff0000", "#222222", "#333333"], showLabels: true, priceLabels: true, fillOpacity: 0.1 } });
  const c = h.draw();
  assert.ok(c.some((x) => x.k === "lineTo" && x.stroke === "#ff0000"), "median in its own colour");
  assert.ok(!c.some((x) => x.k === "lineTo" && x.stroke === "#222222"), "hidden level not drawn");
  const t = texts(c);
  assert.ok(t.some((s) => s.startsWith("-1  ")) && t.some((s) => s.startsWith("1  ")), JSON.stringify(t));
  assert.ok(c.filter((x) => x.k === "fill").length >= 2, "fill between visible levels");
  const z = harness(bars, LIN);
  z.m.add({ type: "pitchfork", points: [pt(50, 100), pt(40, 130), pt(60, 110)] });
  assert.ok(texts(z.draw()).some((s) => /Median line undefined/.test(s)));
});

test("pitchfork alerts: median crossings and tine breakouts use exactly the drawn geometry", () => {
  const bars = walk(120, 6);
  const idx = (t: number) => (t - T0) / DAY;
  const d = { id: "x", type: "modified-schiff-pitchfork", points: [{ time: bars[20].t, price: 100 }, { time: bars[40].t, price: 130 }, { time: bars[60].t, price: 110 }], style: {}, visible: true, locked: false } as unknown as DrawingData;
  const m = pitchforkModel("modified-schiff", { i: 20, p: 100 }, { i: 40, p: 130 }, { i: 60, p: 110 })!;
  const f = pitchforkAt(d, 80, idx)!;
  close(f.median, m.priceAt(0, 80));
  close(f.upper, Math.max(m.priceAt(1, 80), m.priceAt(-1, 80)));
  assert.equal(pitchforkAt(d, 20, idx), null, "before the origin (bar 30)");
  const bar = (i: number, c: number) => ({ t: bars[i].t, h: c + 1, l: c - 1, c });
  const med = (i: number) => m.priceAt(0, i), up = (i: number) => Math.max(m.priceAt(1, i), m.priceAt(-1, i)), lo = (i: number) => Math.min(m.priceAt(1, i), m.priceAt(-1, i));
  assert.deepEqual(evaluateAlert(d, bar(79, med(79) - 0.5), bar(80, med(80) + 0.5), idx).map((e) => e.kind), ["cross-up"]);
  assert.deepEqual(evaluateAlert(d, bar(79, med(79) + 0.5), bar(80, med(80) - 0.5), idx).map((e) => e.kind), ["cross-down"]);
  assert.deepEqual(evaluateAlert(d, bar(79, up(79) - 0.5), bar(80, up(80) + 0.5), idx).map((e) => e.kind), ["breakout"]);
  assert.deepEqual(evaluateAlert(d, bar(79, lo(79) + 0.5), bar(80, lo(80) - 0.5), idx).map((e) => e.kind), ["breakdown"]);
  const ended = { ...d, style: { extendRight: false } } as DrawingData; // ends at M + (M − origin) = bar 70
  assert.deepEqual(evaluateAlert(ended, bar(79, med(79) - 0.5), bar(80, med(80) + 0.5), idx), []);
});

// ------------------------------------------------------------ Gann maths and tools
test("Gann maths: Square of Nine, angle names, stored versus anchor ratio; style validation", () => {
  close(squareOfNine(100, 180)!, 121);
  close(squareOfNine(100, 360)!, 144);
  close(squareOfNine(100, -90)!, 90.25);
  close(squareOfNine(100, -180)!, 81);
  assert.equal(squareOfNine(100, -1800), null);
  assert.equal(squareOfNine(-4, 90), null);
  close(squareOfNineAngle(121)!, 180);
  close(squareOfNineAngle(144)!, 0);
  assert.deepEqual(squareOfNineTable(100, [360]), [{ deg: 360, up: 144, down: 64 }]);
  assert.deepEqual([8, 2, 1, 0.5, 1 / 3, 1 / 8].map(gannAngleLabel), ["8×1", "2×1", "1×1", "1×2", "1×3", "1×8"]);
  const d = (s: object) => ({ points: [{ time: 0, price: 100 }, { time: 1, price: 130 }], style: s }) as unknown as DrawingData;
  assert.deepEqual(gannRatio(d({ pricePerBar: 2 }), 10), { ppb: 2, stored: true });
  assert.deepEqual(gannRatio(d({}), 10), { ppb: 3, stored: false });
  assert.equal(gannRatio(d({}), 0), null);
  validateStyle({ pricePerBar: 0.25, levels: [0.125, 1, 8] });
  for (const bad of [0, -1, Infinity, "2"]) assert.throws(() => validateStyle({ pricePerBar: bad }));
});

test("Gann tools keep their meaning under zoom, pan and log scale: the stored ratio, not the view, defines every angle", () => {
  const bars = walk(140, 8);
  const pt = (i: number, p: number) => ({ time: bars[i].t, price: p });
  // Fan: every drawn point lies on 100 + a·2·(i − 10) for one of its angles, on every geometry.
  for (const g of GEOS) {
    const h = harness(bars, g);
    h.m.add({ type: "gann-fan", points: [pt(10, 100), pt(20, 999)], style: { pricePerBar: 2, levels: [0.5, 1, 2], extendRight: false, showLabels: false } });
    const inv = inverted(h.draw(), g);
    assert.ok(inv.length >= 3 * 25);
    for (const [i, p] of inv) assert.ok([0.5, 1, 2].some((a) => Math.abs(p - (100 + a * 2 * (i - 10))) < 1e-6), `fan point (${i}, ${p})`);
  }
  // Square fixed: 10 bars × 10·2 price regardless of anchor 2's price; identical on all geometries.
  const runs = GEOS.map((g) => {
    const h = harness(bars, g);
    h.m.add({ type: "gann-square-fixed", points: [pt(10, 100), pt(20, 500)], style: { pricePerBar: 2, showLabels: false } });
    return inverted(h.draw(), g);
  });
  for (const r of runs) {
    close(Math.max(...r.map(([, p]) => p)), 120, 1e-9);
    close(Math.max(...r.map(([i]) => i)), 20, 1e-9);
  }
  runs.slice(1).forEach((r) => r.forEach(([i, p], j) => { close(i, runs[0][j][0], 1e-6); close(p, runs[0][j][1], 1e-6); }));
  // Box and square between their anchors: identical bar–price points on all geometries.
  for (const type of ["gann-box", "gann-square"]) {
    const rs = GEOS.map((g) => {
      const h = harness(bars, g);
      h.m.add({ type, points: [pt(10, 100), pt(30, 140)], style: { showLabels: false } });
      return inverted(h.draw(), g);
    });
    rs.slice(1).forEach((r) => { assert.equal(r.length, rs[0].length); r.forEach(([i, p], j) => { close(i, rs[0][j][0], 1e-6); close(p, rs[0][j][1], 1e-6); }); });
  }
});

test("Gann projections, Square of Nine overlay, grid and box labels", () => {
  const bars = walk(140, 9);
  const pt = (i: number, p: number) => ({ time: bars[i].t, price: p });
  const h = harness(bars, LIN);
  h.m.add({ type: "gann-time-projection", points: [pt(10, 100), pt(20, 150)], style: { levels: [1, 2], pricePerBar: 5 } });
  const xs = new Set(h.draw().filter((c) => c.k === "moveTo").map((c) => Math.round(((c.a[0] as number) / LIN.sx) * 1e6) / 1e6));
  for (const b of [30, 40, 20]) assert.ok(xs.has(b), `time line at bar ${b}`); // 20 = 10 + 50/5 (price range squared in time)
  const p = harness(bars, LIN);
  p.m.add({ type: "gann-price-projection", points: [pt(10, 100), pt(20, 140)], style: { levels: [0.5, 2], pricePerBar: 3 } });
  const t = texts(p.draw());
  for (const s of ["50%  120.00", "200%  180.00", "time squared in price  130.00"]) assert.ok(t.includes(s), `${s} in ${JSON.stringify(t)}`);
  const q = harness(bars, LIN);
  q.m.add({ type: "gann-square-of-nine", points: [pt(10, 100)], style: { levels: [180, 360] } });
  const t9 = texts(q.draw());
  for (const s of ["+180°  121.00", "−180°  81.00", "+360°  144.00", "−360°  64.00"]) assert.ok(t9.includes(s), s);
  const b = harness(bars, LIN);
  b.m.add({ type: "gann-box", points: [pt(10, 100), pt(50, 140)], style: { levels: [0, 0.5, 1] } });
  const bc = b.draw(), tb = texts(bc), wideStrokes = bc.filter((x) => x.k === "stroke").length;
  assert.ok(tb.includes("0.5  120.00") && tb.includes("0.5 · 20 bars"));
  // Narrow box (60 px between time divisions, ~62 px labels): lines are all drawn, overprinting labels are skipped.
  const nb = harness(bars, LIN);
  nb.m.add({ type: "gann-box", points: [pt(10, 100), pt(30, 140)], style: { levels: [0, 0.5, 1] } });
  const nc = nb.draw(), nt = texts(nc);
  assert.equal(nc.filter((x) => x.k === "stroke").length, wideStrokes, "same number of strokes as the wide box");
  assert.ok(nt.includes("0.5  120.00"), "price labels do not collide");
  assert.ok(nt.filter((x) => / bars$/.test(x)).length < 3, "a colliding time label is skipped");
  const gr = harness(bars, LIN);
  gr.m.add({ type: "gann-grid", points: [pt(10, 100), pt(20, 120)], style: { pricePerBar: 2 } });
  const gi = inverted(gr.draw(), LIN);
  // Every grid point is on a ±1×1 line through (10 + 10j, 100).
  for (const [i, pr] of gi) {
    const ok1 = [1, -1].some((s) => { const j = (i - 10 - (pr - 100) / (s * 2)) / 10; return Math.abs(j - Math.round(j)) < 1e-6; });
    assert.ok(ok1, `grid point (${i}, ${pr})`);
  }
  const z = harness(bars, LIN);
  z.m.add({ type: "gann-box", points: [pt(10, 100), pt(10, 100)] });
  assert.ok(texts(z.draw()).some((s) => /Zero-length/.test(s)));
});

test("serialisation keeps pitchfork levels and the stored Gann ratio; reload redraws identically", () => {
  const bars = walk(100, 2);
  const pt = (i: number, p: number) => ({ time: bars[i].t, price: p });
  const a = harness(bars, LIN);
  a.m.add({ type: "inside-pitchfork", points: [pt(10, 100), pt(20, 120), pt(30, 105)], style: { levels: [-2, -1, 0, 1, 2], hiddenLevels: [2], levelColors: ["#aa0000", "#00aa00", "#0000aa", "#aaaa00", "#00aaaa"], extendRight: false, fillOpacity: 0.05 } });
  a.m.add({ type: "gann-fan", points: [pt(40, 110), pt(45, 120)], style: { pricePerBar: 1.5, levels: [0.5, 1, 2] } });
  const saved = JSON.parse(JSON.stringify(a.m.serialize()));
  const b = harness(bars, LIN);
  for (const d of saved) b.m.add({ type: d.type, points: d.points, style: d.style, text: d.text });
  assert.deepEqual(b.m.serialize().map((d) => d.style), saved.map((d: { style: unknown }) => d.style));
  assert.equal(JSON.stringify(b.draw()), JSON.stringify(a.draw()));
});

// ------------------------------------------------------------ automatic pitchforks
// Low 100 (bar 20), high 160 (40), low 120 (60): rising fork confirmed at bar 63.
const FORK: [number, number][] = [[0, 150], [20, 100], [40, 160], [60, 120]];
test("automatic pitchfork: anchors are the last three confirmed pivots; tested on a median touch, invalidated through the far tine", () => {
  const bars = path([...FORK, [80, 200]]);
  const r = okv(PF.autoPitchfork(bars, 80));
  assert.deepEqual(r.drawings[0].points.map((p) => p.price), [99.8, 160.2, 119.8]);
  assert.equal(r.overlay.confirmationTime, bars[63].t);
  assert.equal(r.stats.direction, "rising");
  assert.equal(r.stats.state, "tested");
  assert.deepEqual(validateOverlay(r.overlay), []);
  // A small bounce (below the 2×ATR leg minimum, so C stays the last pivot), then a fall through the lower tine.
  const bad = okv(PF.autoPitchfork(path([...FORK, [64, 123], [80, 90]]), 80));
  assert.equal(bad.stats.state, "invalidated");
  assert.equal(PF.autoPitchfork(path([[0, 150], [20, 100], [40, 160]]), 40).status, "unavailable");
});

test("multi-level, volume, OI, MTF and volatility-adjusted pitchforks", () => {
  const bars = walk(600, 12);
  const ml = okv(PF.multiLevelPitchfork(bars, 599));
  assert.deepEqual(ml.drawings[0].style?.levels, PF.MULTI_LEVELS);
  const major = PF.lastFork(bars, 599, { minAtr: 4 })!;
  close(ml.stats.position as number, +(((bars[599].c - major.m.priceAt(0, 599)) / Math.abs(major.m.width)).toFixed(4)), 1e-9);
  assert.equal(PF.volumeConfirmedPitchfork(bars.map((b) => ({ ...b, v: 0 })), 599).status, "unavailable");
  const vol = okv(PF.volumeConfirmedPitchfork(bars, 599));
  assert.equal(typeof vol.stats.confirmed, "boolean");
  assert.equal(PF.oiConfirmedPitchfork(bars.map((b) => ({ ...b, oi: undefined })), 599).status, "unavailable");
  const up = path([...FORK, [80, 200]]).map((b, i) => ({ ...b, oi: 1e5 + i * 1500 }));
  const oi = okv(PF.oiConfirmedPitchfork(up, 80));
  assert.equal(oi.stats.reading, "long build-up");
  assert.equal(oi.stats.confirmed, true);
  assert.ok(!/dealer position/i.test(JSON.stringify(oi.drawings)));
  const mtf = PF.mtfPitchfork(bars, 599);
  if (mtf.status === "ok") {
    assert.ok(mtf.value.overlay.confirmationTime! <= bars[599].t);
    assert.equal((mtf.value.overlay.confirmationTime! - T0) / DAY % 5, 4, "confirmed at a completed group's last bar");
  }
  const va = okv(PF.volatilityAdjustedPitchfork(bars, 599));
  const f = PF.lastFork(bars, 599)!;
  const res: number[] = [];
  for (let i = f.C.i; i <= 599; i++) res.push(bars[i].c - f.m.priceAt(0, i));
  const mean = res.reduce((s, x) => s + x, 0) / res.length, sd = res.length >= 10 ? Math.sqrt(res.reduce((s, x) => s + (x - mean) ** 2, 0) / res.length) : atrAt(bars, 599);
  close(va.stats.sigma as number, +sd.toFixed(4), 1e-9);
  const lv = va.drawings[0].style!.levels!;
  assert.equal(lv[0], -lv[2]);
  assert.equal(PF.liquidityPitchfork().status, "unavailable");
});

test("median-line statistics: every resolved outcome re-verified bar by bar; Wilson intervals; needs ≥ 20 forks", () => {
  const bars = walk(1500, 31), asOf = 1499;
  const rows = PF.medianLineOutcomes(bars, asOf);
  assert.ok(rows.length >= 20, String(rows.length));
  const zz = zigzag(bars, asOf);
  const forks = zz.slice(0, -2).map((_, j) => PF.forkOf(zz[j], zz[j + 1], zz[j + 2])).filter((f) => f) as PF.Fork[];
  for (const r of rows) {
    const f = forks.find((x) => x.from === r.from && 2 * Math.max(1, x.C.i - x.A.i) === r.horizon)!;
    const dir = f.up ? 1 : -1, tol = 0.1 * atrAt(bars, f.from);
    let got: string = "neither";
    for (let i = f.from + 1; i <= f.from + r.horizon; i++) {
      const b = bars[i], med = f.m.priceAt(0, i), far = med - dir * Math.abs(f.m.width);
      const pm = f.m.priceAt(0, i - 1);
      if ((b.l <= med + tol && b.h >= med - tol) || (bars[i - 1].c - pm) * (b.c - med) < 0) { got = "reached"; break; }
      if ((b.c - far) * dir < -tol) { got = "failed"; break; }
    }
    assert.equal(r.outcome, got);
  }
  const a = okv(PF.medianLineAnalysis(bars, asOf));
  assert.equal(a.stats.forks, rows.length);
  assert.match(a.overlay.methodology, /not a forecast/);
  assert.equal(PF.medianLineAnalysis(bars.slice(0, 120), 119).status, "unavailable");
});

// ------------------------------------------------------------ automatic Gann
test("automatic Gann: swing ratio, angle confluence, time–price matrix hits, multi-timeframe, Gann–Fibonacci", () => {
  const bars = walk(700, 17), asOf = 699, zz = zigzag(bars, asOf);
  const last7 = zz.slice(-7), rs = last7.slice(1).map((p, j) => Math.abs(p.price - last7[j].price) / Math.abs(p.i - last7[j].i)).sort((x, y) => x - y);
  close(G.swingRatio(zz)!, rs.length % 2 ? rs[rs.length >> 1] : (rs[rs.length / 2 - 1] + rs[rs.length / 2]) / 2);
  const c = okv(G.gannAngleConfluence(bars, asOf));
  const ppb = c.stats.pricePerBar as number, tol = 0.25 * atrAt(bars, asOf);
  for (const d of c.drawings.filter((x) => x.type === "gann-fan")) close(d.style!.pricePerBar!, ppb, 1e-9);
  for (const d of c.drawings.filter((x) => x.type === "price-zone")) assert.ok(Math.abs(d.points[0].price - d.points[1].price) >= tol - 1e-9);
  const m = okv(G.gannTimePriceMatrix(bars, asOf));
  const [s, e] = zz.slice(-2), n = e.i - s.i;
  const tbars = G.MATRIX_TIME.map((k) => Math.round(e.i + k * n));
  let hits = 0;
  for (const tb of [...tbars, Math.round(s.i + Math.abs(e.price - s.price) / G.swingRatio(zz)!)]) if (tb > Math.max(s.confirmedAt, e.confirmedAt) && tb <= asOf) for (let q = 0; q <= 8; q++) { const p = s.price + (q / 8) * (e.price - s.price); if (bars[tb].l <= p && bars[tb].h >= p) hits++; }
  assert.equal(m.stats.hits, hits);
  assert.deepEqual(m.drawings.map((d) => d.type), ["gann-time-projection", "gann-price-projection"]);
  const mt = G.mtfGann(bars, asOf);
  if (mt.status === "ok") assert.equal(mt.value.stats.confluence, Math.abs((mt.value.stats.chartAngle as number) - (mt.value.stats.htfAngle as number)) <= 0.5 * atrAt(bars, asOf) + 1e-4);
  // Angle price from a low rises, from a high falls.
  close(G.anglePrice({ i: 10, price: 100, kind: "low", confirmedAt: 13 }, 2, 1, 15), 110);
  close(G.anglePrice({ i: 10, price: 100, kind: "high", confirmedAt: 13 }, 2, 0.5, 15), 95);
  const gf = G.gannFibConfluence(bars, asOf);
  if (gf.status === "ok") for (const d of gf.value.drawings) assert.ok(Math.abs(d.points[0].price - d.points[1].price) <= 2 * tol + 1e-9);
});

// ------------------------------------------------------------ causality and the engine interface
test("every automatic pitchfork and Gann tool is causal and passes the engine interface for all eight modules", () => {
  const bars = walk(620, 41), asOf = 540, trunc = bars.slice(0, asOf + 1);
  const altered = [...trunc, ...walk(79, 5, -4).map((b, i) => ({ ...b, t: bars[asOf].t + (i + 1) * DAY }))];
  const tools = [...AUTO_PITCHFORK_TOOLS, ...AUTO_GANN_TOOLS];
  let produced = 0;
  for (const t of tools) {
    const a = JSON.stringify(t.run(bars, asOf));
    assert.equal(a, JSON.stringify(t.run(trunc, asOf)), `${t.id} reads bars after asOf`);
    assert.equal(a, JSON.stringify(t.run(altered, asOf)), `${t.id} depends on future bars`);
    const r = t.run(bars, asOf);
    produced += r.overlays.length;
    for (const o of r.overlays) {
      assert.deepEqual(validateOverlay(o), [], t.id);
      assert.ok(!/probab|guarantee/i.test(o.methodology.replace(/not a (forecast|probability)/gi, "")), t.id);
    }
    assert.deepEqual(validateEngineOutput({ overlays: r.overlays }, REGISTERED_TOOL_IDS, bars[asOf].t), [], t.id);
  }
  assert.ok(produced >= 8, String(produced));
  assert.equal(ENGINE_MODULES.length, 8);
  for (const mod of ENGINE_MODULES) for (const d of ENGINE_INTERFACES[mod].drawings) assert.ok(REGISTERED_TOOL_IDS.has(d), `${mod}: ${d}`);
  // Adapters: the same tools published as engines, refused when their data is not verified.
  const rev = runEngine(engineFromAutoTool(AUTO_PITCHFORK_TOOLS[0], "XReversal"), bars, asOf, { instrument: "X", timeframe: "1d" }, REGISTERED_TOOL_IDS);
  assert.equal(rev.status, "ok");
  const liq = runEngine(engineFromAutoTool(AUTO_PITCHFORK_TOOLS[6], "XVolume Tracker"), bars, asOf, { instrument: "X", timeframe: "1d" }, REGISTERED_TOOL_IDS);
  assert.equal(liq.status, "unavailable");
  const fake = (drawings: object[]): AnalyticalEngine => ({
    id: "fake", module: "XForecast", version: "1", requires: ["ohlcv"],
    run: (b, i) => ok({ overlays: [{ ...okv(PF.autoPitchfork(b as OBar[], i)).overlay, drawings: drawings as never }] }),
  });
  const ctx = { instrument: "X", timeframe: "1d" };
  const proprietary = runEngine(fake([{ type: "my-own-renderer", points: [{ time: bars[0].t, price: 1 }], style: {} }]), bars, asOf, ctx, REGISTERED_TOOL_IDS);
  assert.equal(proprietary.status, "unavailable");
  assert.match(JSON.stringify(proprietary), /not registered/);
  const future = runEngine(fake([{ type: "horizontal-line", points: [{ time: bars[asOf].t + DAY, price: 1 }], style: {} }]), bars, asOf, ctx, REGISTERED_TOOL_IDS);
  assert.match(JSON.stringify(future), /future data/);
  const badStyle = runEngine(fake([{ type: "gann-fan", points: [{ time: bars[0].t, price: 1 }, { time: bars[1].t, price: 2 }], style: { pricePerBar: -1 } }]), bars, asOf, ctx, REGISTERED_TOOL_IDS);
  assert.equal(badStyle.status, "unavailable");
  const gamma = runEngine({ ...fake([]), module: "XGamma", requires: ["option-chain", "greeks"] }, bars, asOf, ctx, REGISTERED_TOOL_IDS);
  assert.equal(gamma.status, "unavailable");
});

test("cached ATR equals the series truncated at each bar, is invalidated on append, and keeps the zigzag linear", () => {
  let seed = 5;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const mk = (n: number): OBar[] => Array.from({ length: n }, (_, i) => { const c = 100 + Math.sin(i / 7) * 10 + rnd() * 5; return { t: i, o: c - 1, h: c + rnd() * 3, l: c - 1 - rnd() * 3, c }; });
  const bars = mk(400);
  for (let i = 0; i < bars.length; i++) {
    const ref = atrSeries(bars, i)[i];
    if (Number.isFinite(ref) && ref > 0) assert.equal(atrAt(bars, i), ref, `bar ${i}`);
  }
  // Same array extended in place: the cache must not serve the old series.
  const grow = mk(100);
  const before = atrAt(grow, 99);
  grow.push(...mk(50).map((b, j) => ({ ...b, t: 100 + j, h: b.h + 40 })));
  assert.equal(atrAt(grow, 149), atrSeries(grow, 149)[149]);
  assert.equal(atrAt(grow, 99), before, "earlier values are unchanged (causal)");
  // Linear-time guard: 20× the bars must not cost anywhere near 400× (the quadratic behaviour this replaces).
  const time = (n: number) => { const b = mk(n); const t0 = performance.now(); zigzag(b, n - 1); return performance.now() - t0; };
  time(2000);
  const small = Math.max(1, time(2000)), big = time(40000);
  assert.ok(big < small * 100, `zigzag 2k ${small.toFixed(1)} ms vs 40k ${big.toFixed(1)} ms`);
});
