import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compositeProfile, compositeSpan, peaks, smoothRows, volumeNodes, COMPOSITE_PROFILE_VERSION, COMPOSITE_RANGES } from "../lib/xchart-pro/analytics/composite-profile.ts";
import { volumeProfile } from "../lib/xchart-pro/analytics/volume-profile.ts";
import { greekExposure, modelEvaluator, SIGN_SCENARIOS, type GammaChain } from "../lib/xchart-pro/gamma/exposure.ts";
import { cumulativeByStrike, exposureSurface, EXPOSURE_PROFILES_VERSION } from "../lib/xchart-pro/gamma/profiles.ts";
import { DRAWING_GROUPS, QUICK_TOOLBAR } from "../lib/xchart-pro/workspace.ts";

// Bars with h = l put all their volume in one row: an exact, hand-checkable histogram.
const flat = (price: number, v: number, t = 0) => ({ t, o: price, h: price, l: price, c: price, v });

test("smoothing and prominence: hand-checked series, plateaus once, edge peaks keep one side", () => {
  assert.deepEqual(smoothRows([0, 3, 0, 0], 1), [1.5, 1, 1, 0]);
  assert.deepEqual(smoothRows([1, 2, 3], 0), [1, 2, 3]);
  assert.deepEqual(peaks([1, 3, 2, 5, 5, 1, 4]), [{ i: 1, prominence: 1 }, { i: 3, prominence: 4 }, { i: 6, prominence: 3 }]);
  assert.deepEqual(peaks([5, 1, 2]), [{ i: 0, prominence: 4 }, { i: 2, prominence: 1 }]);
  assert.deepEqual(peaks([2, 2, 2]), [{ i: 0, prominence: 2 }]); // one plateau, no sides
  assert.deepEqual(peaks([1, 2, 3]), [{ i: 2, prominence: 2 }]);
});

test("volume nodes: two clusters give two HVNs and the gap between them one LVN; tails are not LVNs", () => {
  // Prices 100..109 (10 rows of width 1 when the range is 100–110 with 10 rows).
  const vols = [1, 1, 8, 9, 8, 1, 1, 6, 7, 1];
  const bars = vols.map((v, i) => flat(100 + i + 0.5, v)).concat([{ t: 0, o: 100, h: 110, l: 100, c: 100, v: 0 }]);
  const p = volumeProfile(bars, 10)!;
  assert.deepEqual(p.rows.map((r) => r.volume), vols);
  const n = volumeNodes(p, { window: 0, prominence: 0.2 });
  assert.deepEqual(n.hvn.map((x) => x.row), [3, 8]);
  assert.deepEqual(n.hvn.map((x) => x.prominence), [8, 6]); // 9 − max(1, 1); 7 − max(1, 1)
  assert.deepEqual(n.lvn.map((x) => x.row), [5]); // first of the 1,1 plateau; rows 0 and 9 are tails
  assert.equal(n.lvn[0].price, 105.5);
  // A higher prominence threshold drops the smaller node.
  assert.deepEqual(volumeNodes(p, { window: 0, prominence: 0.8 }).hvn.map((x) => x.row), [3]);
  // Smoothing over 3 rows: the second cluster becomes a 4.67 plateau (rows 7–8) next to a 4.00 tail, prominence
  // 4.67 − max(2.67, 4.00) = 0.67 < 20% of 8.33, so only the main node and the gap (row 6) remain.
  const sm = volumeNodes(p, { window: 1, prominence: 0.2 });
  assert.ok(Math.abs(sm.smoothed[3] - 25 / 3) < 1e-12);
  assert.deepEqual(sm.hvn.map((x) => x.row), [3]);
  assert.deepEqual(sm.lvn.map((x) => x.row), [6]);
});

test("composite profile: range selection, equality with the B.11 profile, unavailable without volume or bars", () => {
  const bars = Array.from({ length: 300 }, (_, i) => ({ t: i * 86400, o: 100 + Math.sin(i / 7) * 5, h: 103 + Math.sin(i / 7) * 5, l: 97 + Math.sin(i / 7) * 5, c: 100.5 + Math.sin(i / 7) * 5, v: 1000 + (i % 13) * 50 }));
  assert.deepEqual(compositeSpan(300, "100"), [200, 299]);
  assert.deepEqual(compositeSpan(30, "250"), [0, 29]);
  assert.deepEqual(compositeSpan(300, "all"), [0, 299]);
  assert.deepEqual(COMPOSITE_RANGES.map((r) => r.id), ["20", "50", "100", "250", "all"]);
  const r = compositeProfile(bars, "100");
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.value.version, COMPOSITE_PROFILE_VERSION);
  assert.deepEqual([r.value.from, r.value.to, r.value.bars], [200, 299, 100]);
  const ref = volumeProfile(bars.slice(200), 48, 0.7)!;
  assert.deepEqual(r.value.profile.rows, ref.rows);
  assert.equal(r.value.profile.pocPrice, ref.pocPrice);
  assert.ok(r.value.pocPosition >= 0 && r.value.pocPosition <= 1);
  for (const n of [...r.value.hvn, ...r.value.lvn]) assert.ok(n.prominence >= 0.1 * Math.max(...r.value.smoothed) - 1e-9);
  // Causality: bars outside the range do not change the profile.
  const altered = bars.map((b, i) => (i < 200 ? { ...b, v: b.v * 7, h: b.h + 50 } : b));
  const r2 = compositeProfile(altered, "100");
  assert.ok(r2.status === "ok" && JSON.stringify(r2.value.profile) === JSON.stringify(r.value.profile));
  assert.equal(compositeProfile(bars.slice(0, 5), "all").status, "unavailable");
  const r3 = compositeProfile(bars.map((b) => ({ ...b, v: 0 })), "50");
  assert.equal(r3.status, "unavailable");
  if (r3.status === "unavailable") assert.match(r3.reason, /no usable volume/);
});

const VAL = Date.parse("2026-12-10T05:00:00Z") / 1000;
const leg = (oi: number, iv = 0.25) => ({ oi, gamma: 0.04, iv, greeksSource: "model" as const });
const C: GammaChain = {
  underlying: "TEST", expiry: "2026-12-31", spot: 100, lotSize: 50, source: "eod", provider: "test", exchange: "NSE_FNO", exchangeTime: VAL - 3600, receiptTime: VAL, valuationTime: VAL,
  rows: [90, 95, 100, 105, 110].map((K) => ({ strike: K, ce: leg(K >= 100 ? 4000 + (K - 100) * 200 : 500), pe: leg(K <= 100 ? 4000 + (100 - K) * 300 : 500) })),
};
const sc = (id: string) => SIGN_SCENARIOS.find((s) => s.id === id)!.sign;

test("spot × IV surface: every cell equals the model evaluator; the IV ×1 row's zeros are the B.44 flip crossings", () => {
  const sign = sc("short-calls-long-puts");
  const r = exposureSurface(C, "gamma", sign, { rangePct: 10, spotSteps: 11 });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const s = r.value, ev = modelEvaluator(C, "gamma", sign);
  if (ev.status !== "ok") throw new Error(ev.reason);
  assert.equal(s.version, EXPOSURE_PROFILES_VERSION);
  assert.equal(s.spots.length, 11);
  assert.ok(Math.abs(s.spots[0] - 90) < 1e-9 && Math.abs(s.spots[10] - 110) < 1e-9);
  s.ivScales.forEach((m, i) => s.spots.forEach((S, k) => assert.equal(s.values[i][k], ev.value.at(S, m))));
  const one = s.ivScales.indexOf(1);
  assert.ok(s.zeros[one].length >= 1, "the opposite-sign scenario has a flip in range");
  for (const z of s.zeros[one]) assert.ok(Math.abs(ev.value.at(z)) < 1e-6 * Math.max(Math.abs(s.min), Math.abs(s.max)));
  // Unsigned gamma is positive everywhere: no zeros.
  const u = exposureSurface(C, "gamma");
  assert.ok(u.status === "ok" && u.value.zeros.every((z) => z.length === 0) && u.value.min > 0);
  assert.equal(exposureSurface(C, "gamma", sign, { ivScales: [-1, 0] }).status, "unavailable");
});

test("cumulative by strike: running sums match greekExposure, median strike and sign changes are exact; wiring and doc present", () => {
  const sign = sc("short-calls-long-puts");
  const r = cumulativeByStrike(C, "gamma", sign), g = greekExposure(C, "gamma", sign);
  if (r.status !== "ok" || g.status !== "ok") throw new Error("unavailable");
  const by = [...g.value.result.byStrike].sort((a, b) => a.strike - b.strike);
  let cum = 0, abs = 0;
  r.value.points.forEach((p, i) => { cum += by[i].value; abs += Math.abs(by[i].value); assert.equal(p.cumulative, cum); assert.equal(p.cumulativeAbs, abs); });
  assert.ok(Math.abs(r.value.total - g.value.result.total) < 1e-6 * Math.abs(g.value.result.total || 1));
  const med = r.value.points.find((p) => p.cumulativeAbs >= abs / 2)!.strike;
  assert.equal(r.value.medianStrike, med);
  for (const k of r.value.signChanges) {
    const i = r.value.points.findIndex((p) => p.strike > k);
    assert.ok(Math.sign(r.value.points[i - 1].cumulative) !== Math.sign(r.value.points[i].cumulative));
  }
  // Wiring.
  assert.ok(QUICK_TOOLBAR.some((q) => q.id === "vp-composite" && q.package === "B.46"));
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(readFileSync("lib/xchart-pro/rail-tools.ts", "utf8"), /"vp-daily", "vp-weekly", "vp-monthly", "vp-session", "vp-composite"/);
  assert.match(term, /id === "vp-composite"/);
  assert.match(term, /xvolume\.compositeLayer/);
  const gexUi = readFileSync("components/chart/pro/use-chart-gex.tsx", "utf8");
  for (const s of ['aria-label="Exposure profile"', 'data-testid="gex-surface"', 'data-testid="gex-cumulative"', "A model sensitivity, not a forecast"]) assert.ok(gexUi.includes(s), s);
  const xvUi = readFileSync("components/chart/pro/xvolume-panel.tsx", "utf8");
  assert.ok(xvUi.includes('aria-label="Composite profile range"') && xvUi.includes("no study of price reaction at them has been run"));
  // The anchored OI profile stays planned (no per-contract OI history).
  const oi = DRAWING_GROUPS.find((g2) => g2.id === "oi-tools") as { reason?: string } | undefined;
  assert.ok(oi && /per-contract OI history/.test(oi.reason ?? ""));
  const doc = readFileSync("docs/project/XCHART_ADVANCED_PROFILES.md", "utf8");
  assert.ok(doc.includes(COMPOSITE_PROFILE_VERSION) && doc.includes(EXPOSURE_PROFILES_VERSION));
});
