/**
 * B.09 tests: Elliott wave tools (impulse, correction, triangle, double and triple combinations), cycle tools
 * (cyclic lines, time cycles, sine line), and the automatic dominant cycle.
 * - Elliott rules are checked rule by rule against hand-built counts, and for invariance (scaling, mirroring).
 * - Cycle geometry is inverted back to bars and prices on linear, zoomed and log panes.
 * - The dominant-cycle test is checked for power on known cycles, for the false-positive rate on red noise, and for
 *   causality.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { validateStyle } from "../lib/xchart-sdk/drawings/manager.ts";
import { TOOL_REGISTRY, EXTENSION_TOOL_IDS } from "../lib/xchart-pro/registry.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { AUTO_CYCLE_TOOLS, AUTO_TOOL_BY_ID } from "../lib/xchart-pro/auto-tools.ts";
import {
  ELLIOTT_DEGREES, degreeLabel, impulseCheck, correctionCheck, elliottTriangleCheck, comboCheck, cycleOffsets, cyclePeriod, sineAt,
} from "../lib/xchart-pro/tools/elliott.ts";
import { autoDominantCycle, dominantCycle, detrend, lag1, mulberry32, periodogram } from "../lib/xchart-pro/analytics/cycle.ts";
import type { OBar } from "../lib/xchart-pro/analytics/core.ts";
import type { BP } from "../lib/xchart-pro/tools/patterns.ts";
import { DAY, GEOS, LIN, T0, close, harness, polylines, pt, rng, texts, walk } from "./helpers/xchart-harness.ts";

const ELLIOTT = ["elliott-impulse", "elliott-correction", "elliott-triangle", "elliott-double-combo", "elliott-triple-combo"];
const CYCLES = ["cyclic-lines", "time-cycles", "sine-line"];
const bp = (xs: [number, number][]): BP[] => xs.map(([i, p]) => ({ i, p }));
const mirror = (a: BP[]) => a.map((q) => ({ i: q.i, p: 1000 - q.p }));
const scale = (a: BP[], k: number, c: number) => a.map((q) => ({ i: q.i, p: k * q.p + c }));

test("inventory: five Elliott and three cycle tools on the single engine, plus one automatic cycle tool", () => {
  for (const id of ELLIOTT) assert.equal(TOOL_REGISTRY[id].category, "elliott", id);
  for (const id of CYCLES) assert.equal(TOOL_REGISTRY[id].category, "cycles", id);
  for (const id of [...ELLIOTT, ...CYCLES]) {
    assert.equal(TOOL_REGISTRY[id].package, "B.09");
    assert.ok(EXTENSION_TOOL_IDS.includes(id), id);
  }
  assert.deepEqual(DRAWING_GROUPS.find((g) => g.id === "elliott")!.tools.map((t) => t.tool), ELLIOTT);
  assert.deepEqual(DRAWING_GROUPS.find((g) => g.id === "cycles")!.tools.map((t) => t.tool), [...CYCLES, "auto-dominant-cycle"]);
  assert.deepEqual(AUTO_CYCLE_TOOLS.map((t) => t.id), ["auto-dominant-cycle"]);
  assert.ok(AUTO_TOOL_BY_ID["auto-dominant-cycle"]);
  assert.deepEqual([6, 4, 6, 4, 6], ELLIOTT.map((id) => TOOL_REGISTRY[id].anchors));
  assert.equal(TOOL_REGISTRY["time-cycles"].scale, "screen-geometry");
});

test("impulse: each rule fails exactly when its hand-built violation is present", () => {
  const ok = bp([[0, 100], [10, 150], [16, 125], [30, 210], [36, 180], [46, 230]]);
  const c = impulseCheck(ok);
  assert.ok(c.valid && c.alternating && c.direction === "up");
  close(c.wave2Retrace!, 25 / 50);
  close(c.wave3to1!, 85 / 50);
  close(c.wave4Retrace!, 30 / 85);
  close(c.wave5to1!, 50 / 50);
  assert.equal(c.extended, 3); // 85 ≥ 1.618 × 50
  assert.equal(impulseCheck(bp([[0, 100], [10, 150], [16, 125], [30, 195], [36, 170], [46, 220]])).extended, null); // 70 < 80.9
  const failing = (pts: BP[]) => impulseCheck(pts).rules.filter((r) => !r.pass).map((r) => r.id);
  // Wave 2 below the start of wave 1.
  assert.deepEqual(failing(bp([[0, 100], [10, 150], [16, 95], [30, 210], [36, 180], [46, 230]])), ["wave2"]);
  // Wave 3 the shortest: 1 = 50, 3 = 40, 5 = 60.
  assert.deepEqual(failing(bp([[0, 100], [10, 150], [16, 130], [30, 170], [36, 160], [46, 220]])), ["wave3-shortest"]);
  // Wave 4 below the top of wave 1 (overlap).
  assert.deepEqual(failing(bp([[0, 100], [10, 150], [16, 125], [30, 210], [36, 145], [46, 230]])), ["wave4-overlap"]);
  // Wave 3 does not pass wave 1's end.
  assert.ok(failing(bp([[0, 100], [10, 150], [16, 110], [30, 148], [36, 140], [46, 230]])).includes("wave3-beyond"));
  // Extended third wave.
  assert.equal(impulseCheck(bp([[0, 100], [10, 130], [16, 115], [30, 215], [36, 190], [46, 220]])).extended, 3);
  // Invariance: scaling, translation, mirroring and time shift leave every rule and ratio unchanged.
  for (const t of [scale(ok, 3, 40), mirror(ok), ok.map((q) => ({ i: q.i + 17, p: q.p }))]) {
    const d = impulseCheck(t);
    assert.deepEqual(d.rules.map((r) => r.pass), c.rules.map((r) => r.pass));
    close(d.wave3to1!, c.wave3to1!);
  }
  assert.equal(impulseCheck(mirror(ok)).direction, "down");
  assert.ok(!impulseCheck(bp([[0, 100], [10, 150], [16, 160], [30, 210], [36, 180], [46, 230]])).alternating);
});

test("correction: zigzag, regular / expanded / running flats and the threshold gap, by hand", () => {
  const kind = (b: number, c: number) => correctionCheck(bp([[0, 200], [10, 100], [15, 100 + 100 * b], [25, 100 + 100 * b - c]])).kind;
  assert.equal(kind(0.5, 100), "zigzag"); // C at 50, beyond A (100)
  assert.equal(kind(0.5, 40), "C does not pass A"); // C at 110
  assert.equal(kind(0.85, 100), "between zigzag and flat");
  assert.equal(kind(0.95, 100), "regular flat");
  assert.equal(kind(1.2, 150), "expanded flat"); // B 220, C 70 < A
  assert.equal(kind(1.2, 100), "running flat"); // C 120 > A
  const r = correctionCheck(bp([[0, 200], [10, 100], [15, 150], [25, 40]]));
  close(r.bRetrace!, 0.5);
  close(r.cToA!, 1.1);
  assert.deepEqual(correctionCheck(mirror(bp([[0, 200], [10, 100], [15, 150], [25, 40]]))).kind, "zigzag");
});

test("Elliott triangle: contracting, expanding and barrier; progression and E inside A–C", () => {
  const contracting = elliottTriangleCheck(bp([[0, 100], [10, 160], [20, 110], [30, 152], [40, 116], [50, 140]]));
  assert.equal(contracting.kind, "contracting");
  assert.ok(contracting.progression && contracting.eInside && contracting.alternating);
  const expanding = elliottTriangleCheck(bp([[0, 140], [10, 150], [20, 120], [30, 170], [40, 100], [50, 190]]));
  assert.equal(expanding.kind, "expanding");
  assert.ok(expanding.progression);
  const barrier = elliottTriangleCheck(bp([[0, 100], [10, 160], [20, 110], [30, 160], [40, 125], [50, 155]]));
  assert.equal(barrier.kind, "barrier");
  // E beyond the A–C line.
  assert.ok(!elliottTriangleCheck(bp([[0, 100], [10, 160], [20, 110], [30, 152], [40, 116], [50, 175]])).eInside);
});

test("combinations: X retracements, leg ratios and net progress", () => {
  const dbl = comboCheck(bp([[0, 200], [10, 150], [15, 180], [25, 120]]));
  assert.deepEqual(dbl.marks, ["W", "X", "Y"]);
  close(dbl.xRetrace[0]!, 30 / 50);
  close(dbl.legRatios[0]!, 60 / 50);
  assert.ok(dbl.netProgress && dbl.alternating);
  const tri = comboCheck(bp([[0, 200], [10, 150], [15, 180], [25, 140], [30, 170], [40, 130]]));
  assert.deepEqual(tri.marks, ["W", "X", "Y", "X", "Z"]);
  assert.equal(tri.xRetrace.length, 2);
  close(tri.xRetrace[1]!, 30 / 40);
  close(tri.legRatios[1]!, 40 / 50);
});

test("degree notation: every degree labels waves 1–5 and letters distinctly", () => {
  const seen = new Set<string>();
  for (const g of ELLIOTT_DEGREES) {
    const marks = ["1", "2", "3", "4", "5", "A", "B", "C", "D", "E", "W", "X", "Y", "Z"].map((m) => degreeLabel(m, g));
    assert.equal(new Set(marks).size, marks.length, g);
    seen.add(marks.join(" "));
  }
  assert.equal(seen.size, ELLIOTT_DEGREES.length);
  assert.equal(degreeLabel("3", "primary"), "③");
  assert.equal(degreeLabel("4", "minuette"), "(iv)");
  validateStyle({ degree: "cycle" });
  assert.throws(() => validateStyle({ degree: "grand" as never }), /degree/);
});

test("Elliott rendering: status reflects the rules; labels follow the degree setting; all panes", () => {
  const bars = walk(140, 4);
  const impulse = [[10, 100], [20, 150], [26, 125], [40, 210], [46, 180], [56, 230]];
  for (const g of GEOS) {
    const h = harness(bars, g);
    h.m.add({ type: "elliott-impulse", points: impulse.map(([i, p]) => pt(i, p)), style: { degree: "primary" } });
    h.m.add({ type: "elliott-impulse", points: [[60, 100], [70, 150], [76, 125], [90, 210], [96, 145], [106, 230]].map(([i, p]) => pt(i, p)) });
    h.m.add({ type: "elliott-correction", points: [[10, 200], [20, 100], [25, 150], [35, 40]].map(([i, p]) => pt(i, p)) });
    h.m.add({ type: "elliott-triangle", points: [[10, 100], [20, 160], [30, 110], [40, 152], [50, 116], [60, 140]].map(([i, p]) => pt(i, p)) });
    h.m.add({ type: "elliott-double-combo", points: [[10, 200], [20, 150], [25, 180], [35, 120]].map(([i, p]) => pt(i, p)) });
    h.m.add({ type: "elliott-triple-combo", points: [[10, 200], [20, 150], [25, 180], [35, 140], [40, 170], [50, 130]].map(([i, p]) => pt(i, p)) });
    const calls = h.draw(), tx = texts(calls).join(" | ");
    for (const s of ["Impulse (up) · all impulse rules hold", "rule broken: wave 4 does not enter wave 1's price territory (overlap is allowed only in a diagonal)", "Correction · zigzag", "Contracting triangle", "Double combination", "Triple combination", "③", "⑤"]) assert.ok(tx.includes(s), `${s} missing: ${tx}`);
    // The impulse polyline passes through the anchors in bar–price space.
    const pl = polylines(calls, g).find((p) => p.length === 6 && Math.abs(p[0][0] - 10) < 1e-6);
    assert.ok(pl);
    pl.forEach(([i, p], k) => { close(i, impulse[k][0], 1e-6); close(p, impulse[k][1], 1e-6); });
  }
  const h = harness(bars, LIN);
  h.m.add({ type: "elliott-impulse", points: impulse.map(([i, p]) => pt(i, p)), style: { showLabels: false } });
  assert.ok(!texts(h.draw()).includes("3"));
});

test("cycle maths: period, offsets and the sine through both extremes", () => {
  assert.equal(cyclePeriod(-9.6), 10);
  assert.equal(cyclePeriod(0.2), 1);
  assert.deepEqual(cycleOffsets(10, -25, 31), [-20, -10, 0, 10, 20, 30]);
  assert.equal(cycleOffsets(1, 0, 1e6).length, 400);
  const a = { i: 10, p: 150 }, b = { i: 30, p: 110 };
  close(sineAt(a, b, 10), 150);
  close(sineAt(a, b, 30), 110);
  close(sineAt(a, b, 20), 130);
  close(sineAt(a, b, 50), 150); // full period 40
  for (let i = 0; i < 100; i++) assert.ok(sineAt(a, b, i) >= 110 - 1e-9 && sineAt(a, b, i) <= 150 + 1e-9);
});

test("cycle rendering: lines every period, arcs between cycle times, sine sampled in bar–price on every pane", () => {
  const bars = walk(140, 5);
  for (const g of GEOS) {
    const h = harness(bars, g);
    h.m.add({ id: "c", type: "cyclic-lines", points: [pt(10, 100), pt(22, 100)] });
    const xs = polylines(h.draw(), g).filter((p) => p.length === 2 && Math.abs(p[0][0] - p[1][0]) < 1e-9).map((p) => Math.round(p[0][0]));
    const visibleRight = Math.floor((800 - g.ox) / g.sx);
    assert.deepEqual(xs, cycleOffsets(12, 0, visibleRight - 10).map((k) => 10 + k));
    h.m.remove("c");
    h.m.add({ id: "s", type: "sine-line", points: [pt(10, 150), pt(30, 110)] });
    const calls = h.draw();
    const sine = polylines(calls, g).sort((p, q) => q.length - p.length)[0];
    assert.ok(sine.length > 50);
    for (const [i, p] of sine) close(p, sineAt({ i: 10, p: 150 }, { i: 30, p: 110 }, i), 1e-6);
    assert.ok(texts(calls).some((t) => t.includes("period 40.00 bars")));
  }
  // extendRight: false limits cyclic lines to one period; extendLeft adds earlier cycles.
  const h = harness(bars, LIN);
  h.m.add({ type: "cyclic-lines", points: [pt(40, 100), pt(50, 100)], style: { extendRight: false, extendLeft: true } });
  const xs = polylines(h.draw(), LIN).filter((p) => p.length === 2).map((p) => Math.round(p[0][0]));
  assert.deepEqual(xs, [0, 10, 20, 30, 40, 50]);
  // Time cycles: one arc per period, starting and ending on the cycle times.
  const h2 = harness(bars, LIN);
  h2.m.add({ type: "time-cycles", points: [pt(10, 100), pt(30, 120)], style: { extendRight: false } });
  const arcs = h2.draw().filter((c) => c.k === "ellipse");
  assert.equal(arcs.length, 2); // k = 0 and k = 20 (one period beyond is the "one period" span end)
  close(((arcs[0].a[0] as number) - LIN.ox) / LIN.sx, 20, 1e-9);
});

// ---------------------------------------------------------------- dominant cycle
const gauss = (u: () => number) => Math.sqrt(-2 * Math.log(Math.max(u(), 1e-12))) * Math.cos(2 * Math.PI * u());
function cycleSeries(seed: number, n: number, amp: number, P: number, vol: number, phi = 1): OBar[] {
  const u = mulberry32(seed);
  let x = 0;
  return Array.from({ length: n }, (_, i) => {
    x = phi * x + vol * gauss(u);
    const c = 100 * Math.exp(x + amp * Math.sin((2 * Math.PI * i) / P));
    return { t: T0 + i * DAY, o: c, h: c, l: c, c, v: 1000 };
  });
}

test("dominant cycle building blocks: detrend, lag-1 and periodogram by hand", () => {
  const y = Array.from({ length: 50 }, (_, t) => 3 + 0.5 * t);
  for (const r of detrend(y)) close(r, 0, 1e-9);
  close(lag1([1, -1, 1, -1, 1, -1]), -5 / 6);
  close(lag1(Array.from({ length: 9 }, (_, t) => (t % 2 ? -1 : 1)).map((x) => x * 1e3)), -8 / 9);
  assert.equal(lag1([1, 1, 1, 1]), 0.75);
});

test("dominant cycle: finds known periods and places troughs at the true minima", () => {
  for (const [P, amp] of [[20, 0.06], [35, 0.06], [50, 0.08]] as const) {
    const bars = cycleSeries(11 + P, 400, amp, P, 0.004);
    const c = dominantCycle(bars, 399)!;
    assert.equal(c.period, P, `period ${P}`);
    assert.ok(c.pValue <= 0.05, `p ${c.pValue} for P = ${P}`);
    const [a, b] = c.troughs!;
    assert.equal(b - a, P);
    assert.ok(b <= 399 && 399 - b < P);
    // The true minima of sin(2πi/P) are at i ≡ 3P/4 (mod P).
    const phase = ((b % P) + P) % P, want = (3 * P) / 4;
    assert.ok(Math.min(Math.abs(phase - want), P - Math.abs(phase - want)) <= Math.max(1.5, P * 0.06), `trough phase ${phase} vs ${want}`);
  }
  const r = autoDominantCycle(cycleSeries(31, 400, 0.06, 20, 0.004), 399);
  assert.equal(r.status, "ok");
  if (r.status === "ok") {
    assert.equal(r.value.drawings[0].type, "cyclic-lines");
    assert.ok(r.value.drawings[0].points.every((p) => p.time <= T0 + 399 * DAY), "no anchor after asOf");
    assert.ok(r.value.overlay.methodology.includes("in-sample"));
  }
  const s = periodogram(cycleSeries(5, 300, 0.06, 25, 0.002).map((b) => Math.log(b.c)));
  assert.equal(s.periods[s.power.indexOf(Math.max(...s.power))], 25);
});

test("dominant cycle: false-positive rate on random walks and AR(1) noise stays near alpha; otherwise unavailable", () => {
  let hits = 0, runs = 0;
  for (const phi of [0, 0.5, 0.9, 1]) {
    for (let s = 1; s <= 30; s++, runs++) {
      const bars = cycleSeries(1000 * (phi + 1) + s, 300, 0, 10, 0.01, phi);
      const r = autoDominantCycle(bars, 299, { surrogates: 99 });
      if (r.status === "ok") hits++;
      else assert.match(r.reason, /No cycle is significant|no complete period/);
    }
  }
  // Expected ≤ 5% (6 of 120); allow sampling error (binomial upper 99.9% ≈ 14 of 120).
  assert.ok(hits <= 14, `${hits} false positives in ${runs}`);
  const short = autoDominantCycle(walk(60, 2) as OBar[], 59);
  assert.equal(short.status, "unavailable");
});

test("dominant cycle is causal and reproducible: appended bars do not change the result at asOf", () => {
  const bars = cycleSeries(77, 460, 0.06, 30, 0.004);
  const a = dominantCycle(bars.slice(0, 401), 400)!, b = dominantCycle(bars, 400)!;
  assert.deepEqual(a, b);
  const rnd = rng(3);
  const mutated = bars.map((x, i) => (i > 400 ? { ...x, c: x.c * (1 + rnd()) } : x));
  assert.deepEqual(dominantCycle(mutated, 400), a);
});
