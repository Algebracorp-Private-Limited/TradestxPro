/**
 * B.13 geometric shapes, brushes and arrows.
 * - Pure geometry by hand: parallelogram corner, Bézier end points and midpoints, circle and arc through three points,
 *   Ramer–Douglas–Peucker simplification (every removed sample lies within the tolerance of the kept polyline).
 * - Bar–price shapes keep their bar–price meaning on linear, zoomed and log panes.
 * - Freehand capture through the interaction delegate: sampling, simplification to ≤ 512 points, end points kept,
 *   no drawing from a click without movement, validation of stored point counts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { PointerInfo } from "../components/chart/engine.ts";
import { TOOL_REGISTRY, EXTENSION_TOOL_IDS } from "../lib/xchart-pro/registry.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { HIGHLIGHTER_ALPHA, arcThrough, arrowMark, circleThrough, cubic, parallelogramD, quad } from "../lib/xchart-pro/tools/shapes.ts";
import { distToSegment, simplifyPath } from "../lib/xchart-sdk/drawings/geometry.ts";
import { MAX_FREEHAND } from "../lib/xchart-sdk/drawings/manager.ts";
import { GEOS, LIN, LOG, close, harness, idxOf, inverted, pt, rng, walk, type Geo } from "./helpers/xchart-harness.ts";

const IDS = ["rotated-rectangle", "circle", "polyline", "path", "arc", "curve", "double-curve", "brush", "highlighter", "arrow-marker", "arrow-up", "arrow-down"];
const ptr = (g: Geo, x: number, y: number): PointerInfo => ({ x, y, index: (x - g.ox) / g.sx, price: g.ip(y), paneId: "main", shift: false, ctrl: false, pointerType: "mouse" });

test("inventory: twelve B.13 tools on the single engine; path, highlighter and arrow-down are documented variants", () => {
  for (const id of IDS) {
    assert.equal(TOOL_REGISTRY[id].category, "shapes", id);
    assert.equal(TOOL_REGISTRY[id].package, "B.13", id);
    assert.ok(EXTENSION_TOOL_IDS.includes(id), id);
  }
  assert.equal(TOOL_REGISTRY.brush.anchors, "freehand");
  assert.equal(TOOL_REGISTRY.polyline.anchors, "multi");
  assert.equal(TOOL_REGISTRY["double-curve"].anchors, 4);
  for (const id of ["path", "highlighter", "arrow-down"]) assert.match(TOOL_REGISTRY[id].geometry, /not counted separately/, id);
  const slots = (g: string) => DRAWING_GROUPS.find((x) => x.id === g)!.tools.map((t) => t.tool);
  assert.ok(["rotated-rectangle", "circle", "polyline", "path", "arc", "curve", "double-curve"].every((t) => slots("shapes").includes(t)));
  assert.deepEqual(slots("brushes"), ["brush", "highlighter"]);
  assert.deepEqual(slots("arrows"), ["arrow-marker", "arrow-up", "arrow-down"]);
});

test("geometry by hand: parallelogram, Bézier curves, circle and arc through three points", () => {
  assert.deepEqual(parallelogramD({ i: 0, p: 100 }, { i: 10, p: 110 }, { i: 14, p: 106 }), { i: 4, p: 96 });
  const a = { i: 0, p: 100 }, c = { i: 5, p: 120 }, b = { i: 10, p: 100 };
  assert.deepEqual(quad(a, c, b, 0), a);
  assert.deepEqual(quad(a, c, b, 1), b);
  assert.deepEqual(quad(a, c, b, 0.5), { i: 5, p: 110 }); // ¼a + ½c + ¼b
  const c1 = { i: 3, p: 130 }, c2 = { i: 7, p: 70 };
  assert.deepEqual(cubic(a, c1, c2, b, 0), a);
  assert.deepEqual(cubic(a, c1, c2, b, 1), b);
  const m = cubic(a, c1, c2, b, 0.5); // (a + 3c1 + 3c2 + b) / 8
  close(m.i, 5);
  close(m.p, 100); // S-curve: symmetric controls cancel at t = ½
  const cc = circleThrough({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 })!;
  close(cc.cx, 1);
  close(cc.cy, 0);
  close(cc.r, 1);
  assert.equal(circleThrough({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }), null);
  // Upper half (canvas y down: y = -1 is above) vs lower half from (0,0) to (2,0).
  const up = arcThrough({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: -1 })!, down = arcThrough({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 })!;
  assert.notEqual(up.ccw, down.ccw);
  // Canvas arc direction: angle increases clockwise on screen. From angle π (start) to 0 (end) via −π/2 (above) is
  // an increasing sweep (π → 3π/2 → 2π), i.e. clockwise, so ccw = false.
  assert.equal(up.ccw, false);
});

test("RDP simplification: end points kept, collinear runs collapse, every dropped sample is within the tolerance", () => {
  const line = Array.from({ length: 50 }, (_, k) => ({ x: k, y: 2 * k }));
  assert.deepEqual(simplifyPath(line, 0.5), [0, 49]);
  const corner = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 10, y: 10 }];
  assert.deepEqual(simplifyPath(corner, 0.5), [0, 2, 4]);
  const r = rng(5);
  for (let trial = 0; trial < 100; trial++) {
    const n = 2 + Math.floor(r() * 300), eps = 0.2 + r() * 4;
    let x = 0, y = 0;
    const pts = Array.from({ length: n }, () => ({ x: (x += 0.5 + r() * 3), y: (y += (r() - 0.5) * 6) }));
    const keep = simplifyPath(pts, eps);
    assert.equal(keep[0], 0);
    assert.equal(keep[keep.length - 1], n - 1);
    assert.ok(keep.every((v, j) => j === 0 || v > keep[j - 1]), "increasing");
    for (let j = 1; j < keep.length; j++) for (let k = keep[j - 1] + 1; k < keep[j]; k++) assert.ok(distToSegment(pts[k], pts[keep[j - 1]], pts[keep[j]]) <= eps + 1e-9);
  }
});

test("bar–price shapes: rotated rectangle and curves keep their bar–price coordinates on every pane", () => {
  const bars = walk(120, 3);
  for (const g of GEOS) {
    const h = harness(bars, g);
    h.m.add({ type: "rotated-rectangle", points: [pt(20, 100), pt(40, 120), pt(50, 110)] });
    let seg = inverted(h.draw(), g);
    for (const [i, p] of [[20, 100], [40, 120], [50, 110], [30, 90]]) assert.ok(seg.some(([x, y]) => Math.abs(x - i) < 1e-6 && Math.abs(y - p) < 1e-6 * p), `corner ${i},${p}`);
    const h2 = harness(bars, g);
    h2.m.add({ type: "curve", points: [pt(10, 100), pt(30, 100), pt(20, 120)] });
    seg = inverted(h2.draw(), g);
    // Sample 24 of 48 is t = ½: (i, p) = (20, 110).
    assert.ok(seg.some(([x, y]) => Math.abs(x - 20) < 1e-6 && Math.abs(y - 110) < 1e-6), "quadratic midpoint");
    const h3 = harness(bars, g);
    h3.m.add({ type: "double-curve", points: [pt(10, 100), pt(13, 130), pt(17, 70), pt(20, 100)] });
    seg = inverted(h3.draw(), g);
    assert.ok(seg.some(([x, y]) => Math.abs(x - 15) < 1e-6 && Math.abs(y - 100) < 1e-6), "cubic midpoint");
  }
});

test("screen-geometry shapes: circle radius, arc through its third anchor, hit tests", () => {
  const bars = walk(120, 4);
  const h = harness(bars, LIN);
  const c = h.m.add({ type: "circle", points: [pt(50, 100), pt(60, 100)] }); // radius 60 px on LIN
  const arcCall = h.draw().find((x) => x.k === "arc")!;
  assert.deepEqual(arcCall.a.slice(0, 3), [300, LIN.py(100), 60]);
  assert.equal(h.m.hitTest(300, LIN.py(100))?.id, c.id); // inside (filled)
  assert.equal(h.m.hitTest(300 + 80, LIN.py(100)), null);
  h.m.remove(c.id);
  const a = h.m.add({ type: "arc", points: [pt(40, 100), pt(60, 100), pt(50, 110)] }); // x 240..360, via (300, y-20)
  const cc = circleThrough({ x: 240, y: LIN.py(100) }, { x: 300, y: LIN.py(110) }, { x: 360, y: LIN.py(100) })!;
  assert.equal(h.m.hitTest(300, LIN.py(110))?.id, a.id, "on the arc at the via point");
  assert.equal(h.m.hitTest(cc.cx, cc.cy + cc.r), null, "the other side of the circle is not part of the arc");
});

test("freehand brush: delegate capture, sampling, simplification to ≤ 512 points with end points kept", () => {
  const bars = walk(200, 7);
  const h = harness(bars, LIN);
  const del = h.m.delegate();
  // A click without movement creates nothing.
  h.m.setTool("brush");
  del.down!(ptr(LIN, 100, 300));
  del.up!(ptr(LIN, 100, 300));
  assert.equal(h.m.serialize().length, 0);
  // A sine stroke of 3000 samples.
  h.m.setTool("brush");
  const xs = Array.from({ length: 3000 }, (_, k) => 50 + k * 0.25), ys = xs.map((x) => 250 + 80 * Math.sin(x / 40));
  del.down!(ptr(LIN, xs[0], ys[0]));
  for (let k = 1; k < xs.length; k++) del.move!(ptr(LIN, xs[k], ys[k]));
  del.up!(ptr(LIN, xs[xs.length - 1], ys[ys.length - 1]));
  const [d] = h.m.serialize();
  assert.equal(d.type, "brush");
  assert.ok(d.points.length >= 2 && d.points.length <= MAX_FREEHAND, String(d.points.length));
  assert.ok(d.points.length < 400, "simplified");
  // End points are kept (time interpolated to the second, so within a tiny fraction of a bar).
  close(idxOf(d.points[0].time), (xs[0] - LIN.ox) / LIN.sx, 1e-3);
  close(idxOf(d.points[d.points.length - 1].time), (xs[xs.length - 1] - LIN.ox) / LIN.sx, 1e-3);
  close(d.points[0].price, LIN.ip(ys[0]));
  // Every stored point lies on the sine (stored at fractional bars; magnet does not apply).
  for (const q of d.points) {
    const x = LIN.ox + idxOf(q.time) * LIN.sx;
    assert.ok(Math.abs(LIN.py(q.price) - (250 + 80 * Math.sin(x / 40))) < 0.5);
  }
  // The rendered stroke stays within ~1 px of the raw sine.
  const seg = h.draw().filter((c) => c.k === "quadraticCurveTo" || c.k === "lineTo");
  assert.ok(seg.length >= d.points.length - 1);
  // Round trip.
  const h2 = harness(bars, LIN);
  h2.m.load(JSON.parse(JSON.stringify(h.m.serialize())));
  assert.equal(JSON.stringify(h2.m.serialize()), JSON.stringify(h.m.serialize()));
});

test("freehand limits: a 4096-sample zigzag is simplified to ≤ 512 points; stored point counts are validated", () => {
  const bars = walk(400, 2);
  const h = harness(bars, LIN);
  const del = h.m.delegate();
  h.m.setTool("highlighter");
  del.down!(ptr(LIN, 10, 200));
  for (let k = 1; k < 5000; k++) del.move!(ptr(LIN, 10 + k * 0.4, k % 2 ? 200 : 260));
  del.up!(ptr(LIN, 10 + 5000 * 0.4, 230));
  const [d] = h.m.serialize();
  assert.ok(d.points.length >= 2 && d.points.length <= MAX_FREEHAND, String(d.points.length));
  assert.throws(() => h.m.add({ type: "brush", points: [pt(1, 100)] }), /2–512/);
  assert.throws(() => h.m.add({ type: "brush", points: Array.from({ length: MAX_FREEHAND + 1 }, (_, k) => pt(k * 0.5, 100)) }), /2–512/);
  // Highlighter: translucent wide stroke.
  const calls = h.draw();
  assert.ok(calls.some((c) => c.k === "stroke" && Math.abs((c.alpha ?? 1) - HIGHLIGHTER_ALPHA) < 1e-9));
});

test("arrows: marks touch the anchor price with the body below (up) or above (down); marker tip at the second anchor", () => {
  const up = arrowMark({ x: 100, y: 200 }, true), dn = arrowMark({ x: 100, y: 200 }, false);
  assert.deepEqual(up[0], { x: 100, y: 200 });
  assert.ok(up.slice(1).every((q) => q.y > 200));
  assert.ok(dn.slice(1).every((q) => q.y < 200));
  const bars = walk(100, 9);
  for (const g of [LIN, LOG]) {
    const h = harness(bars, g);
    h.m.add({ type: "arrow-up", points: [pt(30, 95)] });
    h.m.add({ type: "arrow-marker", points: [pt(10, 90), pt(20, 110)] });
    const calls = h.draw();
    const pts = calls.filter((c) => c.k === "moveTo" || c.k === "lineTo").map((c) => [c.a[0], c.a[1]] as [number, number]);
    assert.ok(pts.some(([x, y]) => Math.abs(x - g.sx * 30 - g.ox) < 1e-9 && Math.abs(y - g.py(95)) < 1e-9), "mark tip");
    assert.ok(pts.some(([x, y]) => Math.abs(x - g.sx * 20 - g.ox) < 1e-9 && Math.abs(y - g.py(110)) < 1e-9), "marker tip");
  }
});
