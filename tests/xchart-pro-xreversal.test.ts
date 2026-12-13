// B.53 — XReversal Intelligence (original TradestXPro methodology).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { xreversal, flowEvidence, barIndexAt, COMPONENT_GROUP, XREVERSAL_DEFAULTS, type CandleInput } from "../lib/xchart-pro/studies/xreversal.ts";
import type { OBar } from "../lib/xchart-pro/analytics/core.ts";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function walk(n: number, seed = 7): OBar[] {
  const r = rng(seed), out: OBar[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p, c = o * (1 + (r() - 0.5) * 0.03), h = Math.max(o, c) * (1 + r() * 0.01), l = Math.min(o, c) * (1 - r() * 0.01);
    out.push({ t: 1_700_000_000 + i * 86400, o, h, l, c, v: Math.round(1000 + r() * 1000 + (r() < 0.05 ? 8000 : 0)) });
    p = c;
  }
  return out;
}

/** 40 flat bars, a rise to a high with a climax and a sweep, then a fall to the earlier swing low. */
function planted(): OBar[] {
  const b: OBar[] = [];
  const push = (o: number, h: number, l: number, c: number, v = 900 + (b.length % 5) * 60) => b.push({ t: 1_700_000_000 + b.length * 86400, o, h, l, c, v });
  for (let i = 0; i < 40; i++) { const m = 100 + Math.sin(i / 2) * 1.5; push(m, m + 1, m - 1, m + 0.2); }
  push(100, 101, 95, 96); push(96, 97, 94, 95); push(95, 98, 94.5, 97.5); push(97.5, 99, 97, 98.5);   // swing low at 94
  for (let i = 0; i < 8; i++) { const m = 99 + i; push(m, m + 1.2, m - 0.3, m + 1); }                  // rally to ~107
  push(107, 112, 106.8, 111.8, 9000);                                                                    // climax: wide, closes at high
  push(111.6, 113, 110.5, 111);                                                                          // sweeps 112 then closes inside
  push(111, 111.2, 105, 105.5); push(105.5, 106, 100, 100.5); push(100.5, 101, 96, 96.5); push(96.5, 97, 93, 93.5);
  for (let i = 0; i < 25; i++) push(93.5, 94.5, 92.5, 93.5);
  return b;
}

test("planted top: climax and failed breakout form, confirm and reach the prior swing low", () => {
  const bars = planted();
  const r = xreversal(bars);
  const top = r.formations.find((f) => f.side === "top" && f.extreme === 113);
  assert.ok(top, JSON.stringify(r.formations.map((f) => [f.side, f.index, f.extreme, f.groups])));
  assert.deepEqual(top.groups, ["price", "volume"]);
  assert.equal(top.score, 2);
  assert.equal(top.state, "confirmed");
  assert.ok(top.confirmedAt! > top.index);
  assert.equal(top.target, 94);
  assert.equal(top.outcome, "target");
  assert.ok(r.stats.formations.target >= 1);
  assert.ok(r.stats.baseline.n > 0, "baseline counted");
  const comp = Object.fromEntries(r.components.map((c) => [c.kind, c]));
  assert.equal(comp.candlestick.available, false);
  assert.equal(comp.absorption.available, false);
  assert.match(comp["liquidity-withdrawal"].reason, /depth recording/);
  assert.match(comp["oi-reversal"].reason, /daily F&O/);
});

test("a single group never forms: correlated evidence is counted once", () => {
  const bars = planted();
  const r = xreversal(bars, {}, { minGroups: 3 });
  assert.equal(r.formations.find((f) => f.extreme === 113), undefined);
  // Two price-group items (sweep + candlestick) still count as one group.
  const candles: CandleInput[] = [{ index: 53, direction: "bearish", name: "Shooting star" }];
  const r2 = xreversal(bars, { candles }, { minGroups: 3 });
  assert.equal(r2.formations.find((f) => f.extreme === 113), undefined);
  assert.equal(COMPONENT_GROUP.candlestick, COMPONENT_GROUP["failed-breakout"]);
});

test("OI, flow and gamma evidence add groups; gamma is snapshot-only and never chooses a side", () => {
  const bars = planted();
  const oi = bars.map((_, i) => 1e6 - (i >= 52 ? 5e4 : 0));
  const flow = flowEvidence({
    basis: "classified-trades",
    events: [{ kind: "absorption", context: "bearish", t0: bars[53].t + 3600, note: "Buying absorbed near the high" }],
    deltaBars: [{ t0: bars[52].t, divergences: [{ side: "bearish", note: "Bar closed up with net selling" }], final: true }],
  });
  assert.equal(barIndexAt(bars.map((b) => b.t), bars[53].t + 3600), 53);
  const gamma = { levels: [{ price: 112.6, label: "call wall" }], fromIndex: bars.length - 1 };
  const r = xreversal(bars, { oi, flow, gamma });
  // With OI and delta evidence the top is known one bar earlier, at the climax bar.
  const top = r.formations.find((f) => f.side === "top" && f.index === 52)!;
  assert.deepEqual(top.groups, ["flow", "oi", "volume"]);
  assert.equal(top.extreme, 112);
  assert.ok(!top.evidence.some((e) => e.kind === "gamma-concentration"), "a snapshot chain is not applied to past formations");
  const g2 = xreversal(bars, { gamma: { levels: [{ price: 112.6, label: "call wall" }], fromIndex: 0 } });
  const t2 = g2.formations.find((f) => f.side === "top" && f.index === 52)!;
  const ge = t2.evidence.find((e) => e.kind === "gamma-concentration");
  assert.ok(ge && /not dealer positioning/.test(ge.note));
  assert.equal(t2.side, "top", "the side comes from price evidence, not from gamma");
});

test("prefix causality: formations and their evidence never change when later bars arrive", () => {
  for (const seed of [3, 11, 29]) {
    const bars = walk(400, seed);
    const candles: CandleInput[] = bars.map((_, i) => i).filter((i) => i % 37 === 5).map((i) => ({ index: i, direction: i % 2 ? "bearish" : "bullish", name: "test" }));
    const full = xreversal(bars, { candles });
    for (const n of [120, 200, 333]) {
      const pre = xreversal(bars.slice(0, n), { candles: candles.filter((c) => c.index < n) });
      const key = (f: (typeof full.formations)[number]) => JSON.stringify([f.side, f.index, f.from, f.extreme, f.trigger, f.groups, f.target, f.evidence.map((e) => [e.kind, e.index])]);
      assert.deepEqual(pre.formations.map(key), full.formations.filter((f) => f.index < n).map(key), `seed ${seed} n ${n}`);
      for (const f of pre.formations) {
        const g = full.formations.find((x) => x.side === f.side && x.index === f.index)!;
        if (f.confirmedAt !== null) assert.equal(g.confirmedAt, f.confirmedAt);
        if (f.state === "expired" || f.state === "invalidated") assert.equal(g.endedAt, f.endedAt);
        if (f.outcome && f.outcome !== "pending") assert.equal(g.outcome, f.outcome);
      }
    }
  }
});

test("statistics are frequencies with intervals; no probability language", () => {
  const r = xreversal(walk(800, 5));
  for (const s of [r.stats.formations, r.stats.baseline, ...Object.values(r.stats.byScore)]) {
    const decided = s.target + s.invalidated + s.ambiguous + s.neither;
    assert.equal(s.n, decided + s.pending + s.noTarget);
    if (decided) { assert.ok(s.ci![0] <= s.targetShare! && s.targetShare! <= s.ci![1]); }
  }
  const src = readFileSync("lib/xchart-pro/studies/xreversal.ts", "utf8");
  assert.doesNotMatch(src, /probability of|win rate|smart money|institutional (buy|sell)/i);
  assert.match(r.label, /not probabilities/);
  assert.throws(() => xreversal(walk(50), {}, { window: 0 }));
  assert.equal(XREVERSAL_DEFAULTS.minGroups, 2);
});
