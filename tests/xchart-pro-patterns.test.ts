/**
 * B.08 manual pattern drawing tools: XABCD, Cypher, ABCD, three drives, head and shoulders, triangle pattern.
 * Ratios are checked against hand-computed values and against invariance properties (price translation and scaling,
 * mirroring, time shifts); rendering is inverted back to bar–price space on linear, zoomed and log geometries; alerts
 * are checked against the drawn neckline and boundaries.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { validateStyle } from "../lib/xchart-sdk/drawings/manager.ts";
import { TOOL_REGISTRY, EXTENSION_TOOL_IDS } from "../lib/xchart-pro/registry.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { ALERTABLE_TOOLS, evaluateAlert } from "../lib/xchart-pro/alerts.ts";
import {
  HARMONIC_DEFINITIONS, xabcdRatios, harmonicMatches, cypherRatios, cypherMatch, abcdRatios, abcdMatch, threeDrivesRatios, threeDrivesMatch,
  headShoulders, trianglePattern, patternLinesAt, lineAt, alternates, type BP,
} from "../lib/xchart-pro/tools/patterns.ts";
import { GEOS, LIN, LOG, close, harness, idxOf, path, polylines, pt, rng, texts, walk } from "./helpers/xchart-harness.ts";

const PATTERNS = ["xabcd", "cypher", "abcd", "three-drives", "head-shoulders", "triangle-pattern"];
const bp = (xs: [number, number][]): BP[] => xs.map(([i, p]) => ({ i, p }));

test("inventory: six manual pattern tools on the single engine, in the Patterns rail group, two of them alertable", () => {
  for (const id of PATTERNS) {
    assert.equal(TOOL_REGISTRY[id].category, "patterns", id);
    assert.equal(TOOL_REGISTRY[id].package, "B.08");
    assert.ok(EXTENSION_TOOL_IDS.includes(id), id);
  }
  const group = DRAWING_GROUPS.find((g) => g.id === "patterns")!;
  assert.deepEqual(group.tools.map((t) => t.tool), PATTERNS);
  assert.ok(ALERTABLE_TOOLS.has("head-shoulders") && ALERTABLE_TOOLS.has("triangle-pattern"));
  assert.deepEqual(TOOL_REGISTRY["head-shoulders"].alerts, ["cross"]);
  assert.deepEqual(TOOL_REGISTRY["triangle-pattern"].alerts, ["breakout", "breakdown"]);
  assert.equal(TOOL_REGISTRY.xabcd.anchors, 5);
  assert.equal(TOOL_REGISTRY["head-shoulders"].anchors, 7);
});

/** A bullish XABCD built from target ratios: AB/XA, BC/AB, AD/XA (CD/BC follows). */
function harmonic(ab: number, bc: number, ad: number, X = 100, XA = 100): BP[] {
  const A = X + XA, B = A - ab * XA, C = B + bc * (A - B), D = A - ad * XA;
  return bp([[0, X], [10, A], [18, B], [25, C], [40, D]]);
}

test("XABCD ratios match hand computation; every harmonic definition is internally consistent and recognised", () => {
  const g = harmonic(0.618, 0.618, 0.786);
  const r = xabcdRatios(g);
  close(r.ab!, 0.618, 1e-12);
  close(r.bc!, 0.618, 1e-12);
  close(r.ad!, 0.786, 1e-12);
  // CD = C − D = (138.2 + 0.618·61.8) − 121.4 ; BC = 0.618·61.8
  close(r.cd!, (138.2 + 0.618 * 61.8 - 121.4) / (0.618 * 61.8), 1e-12);
  assert.ok(r.alternating && r.bullish);
  assert.deepEqual(harmonicMatches(r), ["Gartley"]);
  // Every definition is internally consistent: a grid over its AB, BC and AD ranges contains constructions whose CD/BC
  // (which follows from the other three) is inside its CD range, and each such construction classifies as it.
  for (const [name, h] of Object.entries(HARMONIC_DEFINITIONS)) {
    const grid = (x: readonly [number, number]) => [0, 0.25, 0.5, 0.75, 1].map((f) => x[0] + f * (x[1] - x[0]));
    let found = 0;
    for (const ab of grid(h.ab)) for (const bc of grid(h.bc)) for (const ad of grid(h.ad)) {
      const r = xabcdRatios(harmonic(ab, bc, ad));
      if (r.cd! < h.cd[0] || r.cd! > h.cd[1]) continue;
      found++;
      assert.ok(harmonicMatches(r, 0).includes(name), `${name}: ab ${ab} bc ${bc} ad ${ad}`);
    }
    assert.ok(found > 0, `${name} has a consistent construction`);
  }
  // Non-alternating legs never match.
  assert.deepEqual(harmonicMatches(xabcdRatios(bp([[0, 100], [10, 200], [18, 250], [25, 230], [40, 120]]))), []);
});

test("XABCD classification is invariant under price translation/scaling, mirroring and time shifts", () => {
  const r = rng(7);
  for (let k = 0; k < 300; k++) {
    const pts = bp([[0, 50 + r() * 100], [5 + r() * 10, 0], [20 + r() * 10, 0], [35 + r() * 10, 0], [50 + r() * 10, 0]].map(([i], j) => [i, j === 0 ? 0 : 0]) as [number, number][]);
    // Random alternating path.
    let p = 100;
    pts.forEach((q, j) => { p += (j % 2 ? -1 : 1) * (5 + r() * 40); q.p = j === 0 ? 100 : p; });
    const base = xabcdRatios(pts), m = harmonicMatches(base, 0.08);
    const a = 0.5 + r() * 3, b = -50 + r() * 100, s = r() * 30;
    const moved = pts.map((q) => ({ i: q.i + s, p: a * q.p + b }));
    const mirrored = pts.map((q) => ({ i: q.i, p: 1000 - q.p }));
    for (const v of [moved, mirrored]) {
      const rv = xabcdRatios(v);
      for (const key of ["ab", "bc", "cd", "ad"] as const) close(rv[key]!, base[key]!, 1e-9, key);
      assert.deepEqual(harmonicMatches(rv, 0.08), m);
    }
    assert.equal(xabcdRatios(mirrored).bullish, !base.bullish);
  }
});

test("Cypher, ABCD and three drives against hand-computed constructions", () => {
  // Cypher: X 100, A 150 (XA 50), B = A − 0.5·XA = 125, C = X + 1.3·XA = 165, D = C − 0.786·(C − X) = 165 − 51.09.
  const cy = bp([[0, 100], [10, 150], [16, 125], [24, 165], [40, 165 - 0.786 * 65]]);
  const rc = cypherRatios(cy);
  close(rc.ab!, 0.5, 1e-12);
  close(rc.xc!, 1.3, 1e-12);
  close(rc.dxc!, 0.786, 1e-12);
  assert.ok(rc.beyond && rc.alternating && cypherMatch(rc));
  assert.ok(!cypherMatch(cypherRatios(bp([[0, 100], [10, 150], [16, 125], [24, 140], [40, 120]]))), "C not beyond A");

  // ABCD with AB = CD in price and time: A 100, B 150, C 125 (BC 0.5), D 75.
  const ab = abcdRatios(bp([[0, 150], [10, 100], [15, 125], [25, 75]]));
  close(ab.bc!, 0.5, 1e-12);
  close(ab.cdAb!, 1, 1e-12);
  close(ab.timeCdAb!, 1, 1e-12);
  assert.deepEqual(abcdMatch(ab), { match: true, equality: 1 });
  assert.equal(abcdMatch(abcdRatios(bp([[0, 150], [10, 100], [15, 125], [25, 61.4]]))).equality, 1.272);

  // Three drives (bullish down-drives): X 200, D1 150, A = D1 + 0.618·50, D2 = A − 1.272·(A − D1), B, D3.
  const X = 200, D1 = 150, A = D1 + 0.618 * 50, D2 = A - 1.272 * (A - D1), B = D2 + 0.618 * (A - D2), D3 = B - 1.272 * (B - D2);
  const td = threeDrivesRatios(bp([[0, X], [10, D1], [15, A], [25, D2], [30, B], [40, D3]]));
  close(td.corrA!, 0.618, 1e-12);
  close(td.drive2!, 1.272, 1e-12);
  assert.ok(td.progressive && td.alternating && threeDrivesMatch(td));
  close(td.timeSymmetry!, 1, 1e-12);
});

test("head and shoulders: top, inverse and invalid; height, measured move and symmetry by hand", () => {
  const top = headShoulders(bp([[0, 100], [10, 120], [20, 110], [30, 140], [40, 110], [50, 120], [60, 100]]));
  assert.equal(top.kind, "top");
  close(top.height, 30);
  close(top.neckAtEnd, 110);
  close(top.measuredMove!, 80);
  close(top.shoulderAsymmetry!, 0);
  close(top.timeSymmetry!, 1);
  const inv = headShoulders(bp([[0, 100], [10, 80], [20, 90], [30, 60], [40, 92], [50, 82], [60, 100]]));
  assert.equal(inv.kind, "inverse");
  const neckHead = lineAt({ i: 20, p: 90 }, { i: 40, p: 92 }, 30);
  close(inv.height, neckHead - 60);
  close(inv.measuredMove!, lineAt({ i: 20, p: 90 }, { i: 40, p: 92 }, 60) + inv.height);
  assert.equal(headShoulders(bp([[0, 100], [10, 150], [20, 110], [30, 140], [40, 110], [50, 120], [60, 100]])).kind, "invalid");
});

test("triangle pattern: classification and apex (checked by bisection)", () => {
  const cases: [string, [number, number][]][] = [
    ["ascending", [[0, 120], [10, 100], [20, 120], [30, 110]]],
    ["descending", [[0, 120], [10, 100], [20, 110], [30, 100]]],
    ["symmetrical", [[0, 130], [10, 90], [20, 120], [30, 100]]],
    ["rising wedge", [[0, 110], [10, 100], [20, 120], [30, 115]]],
    ["falling wedge", [[0, 130], [10, 100], [20, 115], [30, 95]]],
    ["expanding", [[0, 110], [10, 100], [20, 125], [30, 85]]],
  ];
  for (const [kind, xs] of cases) {
    const t = trianglePattern(bp(xs));
    assert.equal(t.kind, kind, `${kind}: ${t.kind}`);
    assert.ok(t.alternating);
    if (t.apex === null) { assert.equal(kind, "expanding"); continue; }
    // Bisection on gap(i) = upper − lower from the first anchor to far right.
    const gap = (i: number) => lineAt(t.upper[0], t.upper[1], i) - lineAt(t.lower[0], t.lower[1], i);
    let lo = 0, hi = 10_000;
    for (let k = 0; k < 200; k++) { const m = (lo + hi) / 2; if (gap(m) > 0) lo = m; else hi = m; }
    close(t.apex, lo, 1e-6, kind);
  }
});

test("rendering: every pattern draws on linear, zoomed and log panes; the neckline and boundaries keep bar–price meaning", () => {
  const bars = walk(140, 3);
  const SPEC: Record<string, [number, number][]> = {
    xabcd: [[10, 100], [20, 130], [30, 111.5], [40, 123], [60, 106.4]],
    cypher: [[10, 100], [20, 150], [26, 125], [34, 165], [50, 113.9]],
    abcd: [[10, 150], [20, 100], [25, 125], [35, 75]],
    "three-drives": [[10, 200], [20, 150], [25, 180.9], [35, 141.6], [40, 165.9], [50, 135]],
    "head-shoulders": [[10, 100], [20, 120], [30, 110], [40, 140], [50, 112], [60, 120], [70, 100]],
    "triangle-pattern": [[10, 130], [20, 90], [30, 120], [40, 100]],
  };
  for (const g of GEOS) {
    const h = harness(bars, g);
    for (const [type, xs] of Object.entries(SPEC)) h.m.add({ id: type, type, points: xs.map(([i, p]) => pt(i, p)), style: type === "head-shoulders" || type === "triangle-pattern" ? { extendRight: true } : {} });
    const calls = h.draw(), tx = texts(calls).join(" | ");
    for (const s of ["Gartley", "Cypher", "ABCD", "Three drives", "Head and shoulders top", "Triangle · symmetrical", "Measured move (convention)"]) assert.ok(tx.includes(s), `${s} missing on geometry: ${tx}`);
    // Neckline through (30, 110) and (50, 112), extended right: every sampled vertex of some polyline lies on it.
    const neck = polylines(calls, g).find((pl) => pl.length >= 16 && pl.every(([i, p]) => Math.abs(p - lineAt({ i: 30, p: 110 }, { i: 50, p: 112 }, i)) < 1e-6));
    assert.ok(neck, "neckline polyline");
    assert.ok(Math.abs(neck[0][0] - 10) < 1e-6, "neckline starts at the first anchor");
  }
  // Labels follow showLabels.
  const h = harness(bars, LIN);
  h.m.add({ type: "xabcd", points: SPEC.xabcd.map(([i, p]) => pt(i, p)), style: { showLabels: false } });
  assert.ok(!texts(h.draw()).includes("X"));
});

test("tolerance setting: validated, serialised, and widens or narrows the match", () => {
  validateStyle({ tolerance: 0.2 });
  assert.throws(() => validateStyle({ tolerance: 0.6 }), /tolerance/);
  assert.throws(() => validateStyle({ tolerance: -0.1 }), /tolerance/);
  const near = harmonic(0.66, 0.618, 0.786); // AB/XA 0.66 is 6.8% above Gartley's 0.618
  assert.deepEqual(harmonicMatches(xabcdRatios(near), 0.05), []);
  assert.deepEqual(harmonicMatches(xabcdRatios(near), 0.08), ["Gartley"]);
  const h = harness(walk(80), LIN);
  const pts = near.map((q) => pt(q.i + 5, q.p));
  h.m.add({ id: "a", type: "xabcd", points: pts, style: { tolerance: 0.08 } });
  assert.ok(texts(h.draw()).some((t) => t.includes("Gartley")));
  const saved = h.m.serialize();
  const h2 = harness(walk(80), LIN);
  h2.m.load(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(h2.m.serialize(), saved);
  h2.m.get("a")!.applyOptions({ tolerance: 0.05 });
  assert.ok(!texts(h2.draw()).some((t) => t.includes("Gartley")));
});

test("alerts: neckline crosses and triangle breakouts fire at the drawn line, never outside its span", () => {
  // Head and shoulders top with a flat neckline at 110 from bar 0 to bar 60 (not extended).
  const hs = { id: "hs", type: "head-shoulders", points: [[0, 100], [10, 120], [20, 110], [30, 140], [40, 110], [50, 120], [60, 100]].map(([i, p]) => pt(i, p)), style: {}, locked: false, visible: true };
  const bar = (i: number, c: number) => ({ t: pt(i, 0).time, h: c + 1, l: c - 1, c });
  assert.deepEqual(evaluateAlert(hs, bar(54, 111), bar(55, 109), idxOf), [{ kind: "cross-down", time: bar(55, 0).t, level: 110 }]);
  assert.deepEqual(evaluateAlert(hs, bar(70, 111), bar(71, 109), idxOf), [], "past the end anchor without extension");
  assert.equal(evaluateAlert({ ...hs, style: { extendRight: true } }, bar(70, 111), bar(71, 109), idxOf).length, 1);
  // Symmetrical triangle, extended to the apex: breakout level equals the rendered upper boundary at that bar.
  const tri = { id: "t", type: "triangle-pattern", points: [[0, 130], [10, 90], [20, 120], [30, 100]].map(([i, p]) => pt(i, p)), style: { extendRight: true }, locked: false, visible: true };
  const lines = patternLinesAt(tri, 32, idxOf)!;
  const up = evaluateAlert(tri, bar(31, lines.upper! - 1), bar(32, lines.upper! + 1), idxOf);
  assert.equal(up.length, 1);
  assert.equal(up[0].kind, "breakout");
  close(up[0].level, lineAt({ i: 0, p: 130 }, { i: 20, p: 120 }, 32));
  const down = evaluateAlert(tri, bar(31, lines.lower! + 1), bar(32, lines.lower! - 1), idxOf);
  assert.equal(down[0].kind, "breakdown");
  const apex = trianglePattern(bp([[0, 130], [10, 90], [20, 120], [30, 100]])).apex!;
  assert.equal(patternLinesAt(tri, apex + 1, idxOf), null, "boundaries end at the apex");
  // Rendered upper boundary on a log pane agrees with the alert geometry.
  const h = harness(path([[0, 100], [80, 110]]), LOG);
  h.m.add(tri);
  const upper = polylines(h.draw(), LOG).find((pl) => pl.length >= 16 && pl.every(([i, p]) => Math.abs(p - lineAt({ i: 0, p: 130 }, { i: 20, p: 120 }, i)) < 1e-6));
  assert.ok(upper && Math.abs(upper[upper.length - 1][0] - apex) < 1e-6, "upper boundary drawn to the apex");
  assert.ok(alternates(bp([[0, 1], [1, 2], [2, 1]])) && !alternates(bp([[0, 1], [1, 2], [2, 3]])));
});
