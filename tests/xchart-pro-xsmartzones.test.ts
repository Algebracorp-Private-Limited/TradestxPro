import { test } from "node:test";
import assert from "node:assert/strict";
import { atrSeries } from "../lib/xchart-pro/analytics/core.ts";
import { validateSmartZone } from "../lib/xchart-pro/contracts/zones.ts";
import { STUDY_READINESS } from "../lib/xchart-pro/study-readiness.ts";
import { collectFactors, strengthAt, toSmartZones, xsmartzones, XSZ_DEFAULTS, zonePeriod, type Factor, type SnapshotFactor } from "../lib/xchart-pro/studies/xsmartzones.ts";
import { ADVANCED_STUDIES, QUICK_TOOLBAR } from "../lib/xchart-pro/workspace.ts";

// Planted daily series: a 100–110 range for 160 bars (swing highs near 110 and lows near 100 every 20 bars), then a
// breakout trend. 2025-01-01 09:15 IST.
const T0 = Date.UTC(2025, 0, 1) / 1000 - 19_800 + 9.25 * 3600;
function planted(volume = true) {
  const bars: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
  let prev = 105;
  for (let i = 0; i < 200; i++) {
    const c = i < 160 ? 105 + 5 * Math.sin((2 * Math.PI * i) / 20) : 105 + (i - 159);
    const o = prev;
    bars.push({ t: T0 + i * 86_400, o, h: Math.max(o, c) + 0.6, l: Math.min(o, c) - 0.6, c, v: volume ? 1000 + (i % 7) * 50 : NaN });
    prev = c;
  }
  return bars;
}
const ok = (r: ReturnType<typeof xsmartzones>) => {
  assert.equal(r.status, "ok");
  return r as Extract<typeof r, { status: "ok" }>;
};

test("planted range: confluent zones at the range edges, tested, then the upper one invalidated by the breakout", () => {
  const bars = planted(), A = atrSeries(bars, bars.length - 1);
  const r = ok(xsmartzones(bars, { period: "month" }));
  const top = r.zones.find((z) => z.lo <= 110.6 && z.hi >= 110.6)!;
  const bottom = r.zones.find((z) => z.lo <= 99.4 && z.hi >= 99.4)!;
  assert.ok(top && bottom, "zones at both range edges");
  assert.equal(top.role, "resistance");
  assert.equal(bottom.role, "support");
  for (const z of [top, bottom]) {
    assert.ok(z.groups.includes("swing") && z.groups.includes("session"), `zone ${z.id}: swing pivots and period levels agree`);
    assert.ok(z.activeAt !== null && z.activeAt >= z.formedAt);
    assert.ok(z.tests.filter((t) => t.outcome === "held").length >= 4, "the range edge held repeatedly");
    assert.ok(z.score > 0 && z.score <= 100);
  }
  // Invalidation is exactly the documented rule: the first close above the band by 0.5×ATR after activation.
  assert.equal(top.state, "invalidated");
  const first = bars.findIndex((b, i) => i > top.activeAt! && b.c > top.hi + 0.5 * A[i]);
  assert.equal(top.endedAt, first);
  assert.match(top.invalidation, /close above .* 0\.5×ATR/);
  assert.equal(bottom.endedAt, null);
  // Monotone lifecycle, each state once.
  for (const z of r.zones) {
    const s = z.stateLog.map((x) => x.state);
    assert.deepEqual(s, [...new Set(s)]);
    assert.ok(z.stateLog.every((x, k) => k === 0 || x.index >= z.stateLog[k - 1].index));
  }
  // Random-level controls are walked by the same rules.
  assert.ok(r.stats.controls.n > 0);
  assert.ok(r.stats.zones.held + r.stats.zones.broken > 0);
});

test("merging is order-independent and correlated factors count once", () => {
  const bars = planted();
  const base = collectFactors(bars, "month", XSZ_DEFAULTS).factors.filter((f) => f.knownAt > 100);
  const snaps: SnapshotFactor[] = [
    { family: "open-interest", price: 110, label: "call OI" }, { family: "modelled-gex", price: 110.5, label: "call gamma wall" },
    { family: "open-interest", price: 100, label: "put OI" },
  ];
  const a = xsmartzones(bars, { period: "month", snapshots: snaps, extraFactors: base });
  const shuffled = [...base].reverse().sort((x, y) => (x.id.length % 3) - (y.id.length % 3));
  const b = xsmartzones(bars, { period: "month", snapshots: [...snaps].reverse(), extraFactors: shuffled });
  assert.deepEqual(JSON.stringify(b), JSON.stringify(a));

  const f = (family: Factor["family"], knownAt: number): Factor => ({ id: `${family}-${knownAt}`, family, lo: 99, hi: 101, knownAt, label: family, snapshot: false });
  // VWAP and value-area edge on the same price are one "volume" group; OI and modelled gamma are one "options" group.
  assert.deepEqual(strengthAt({ members: [f("anchored-vwap", 1), f("volume-profile", 1)], mtfAt: null }, 5).groups, ["volume"]);
  assert.deepEqual(strengthAt({ members: [f("open-interest", 1), f("modelled-gex", 1)], mtfAt: null }, 5).groups, ["options"]);
  const s = strengthAt({ members: [f("market-structure", 1), f("supply-demand", 2), f("previous-session", 3)], mtfAt: 4 }, 10);
  assert.deepEqual(s, { groups: ["session", "swing"], points: 3, score: 43 });
  // Strength at a bar never uses a factor or confirmation known later.
  assert.deepEqual(strengthAt({ members: [f("market-structure", 1), f("previous-session", 7)], mtfAt: 9 }, 6), { groups: ["swing"], points: 1, score: 14 });
  // Snapshot factors join at the last bar only.
  const last = bars.length - 1;
  assert.ok(ok(a).zones.flatMap((z) => z.members).filter((m) => m.snapshot).every((m) => m.knownAt === last));
});

test("causality: a prefix run agrees with the full run up to its last bar", () => {
  const bars = planted();
  const full = ok(xsmartzones(bars, { period: "month" }));
  for (const k of [80, 120, 165, 185]) {
    const pre = ok(xsmartzones(bars.slice(0, k + 1), { period: "month" }));
    const want = full.zones.filter((z) => z.activeAt !== null && z.activeAt <= k);
    assert.deepEqual(pre.zones.map((z) => z.id), want.map((z) => z.id), `active zones at ${k}`);
    for (const z of pre.zones) {
      const w = want.find((x) => x.id === z.id)!;
      assert.equal(z.formedAt, w.formedAt);
      assert.equal(z.activeAt, w.activeAt);
      if (z.role !== null) assert.equal(z.role, w.role, "a decided role never changes");
      assert.deepEqual(z.members.map((m) => m.id), w.members.filter((m) => m.knownAt <= k).map((m) => m.id));
      assert.deepEqual(z.stateLog, w.stateLog.filter((s) => s.index <= k));
      assert.equal(z.score, strengthAt(w, k).score);
      const band = [...w.bands].reverse().find((b) => b.from <= k)!;
      assert.deepEqual([z.lo, z.hi], [band.lo, band.hi]);
      assert.deepEqual(z.tests.map((t) => t.index), w.tests.filter((t) => t.index <= k).map((t) => t.index));
    }
  }
});

test("contract, provenance and unavailable states", () => {
  const bars = planted();
  const r = ok(xsmartzones(bars, { period: "month" }));
  const sz = toSmartZones(r, bars, "NSE:TEST", "1D");
  assert.equal(sz.length, r.zones.length);
  for (const z of sz) {
    assert.deepEqual(validateSmartZone(z), []);
    assert.equal(z.source.calculationVersion, "xsmartzones-1");
    assert.ok(z.evidence.length >= 3 && z.evidence.some((e) => e.label === "Invalidation"));
    assert.ok(z.lifecycle[0].state === "FORMING" && z.lifecycle.some((e) => e.state === "CONFIRMED"));
  }
  // No volume: VWAP and profile factors are unavailable with a reason; nothing is estimated.
  const nv = ok(xsmartzones(planted(false), { period: "month" }));
  for (const id of ["anchored-vwap", "volume-profile"]) {
    const c = nv.components.find((x) => x.id === id)!;
    assert.equal(c.available, false);
    assert.ok(c.reason.length > 0);
  }
  assert.ok(nv.zones.every((z) => !z.groups.includes("volume")));
  for (const id of ["open-interest", "modelled-gex", "order-flow-imbalance", "liquidity-concentration"]) assert.match(r.components.find((c) => c.id === id)!.reason, /Turn on|Needs a/);
  assert.match(r.label, /not a probability/);
  assert.equal(xsmartzones(bars.slice(0, 40), { period: "month" }).status, "unavailable");
  assert.equal(zonePeriod("1W"), null);
  assert.equal(zonePeriod("15m"), "session");
  assert.equal(zonePeriod("1D"), "month");
});

test("workspace and readiness: the menu entry runs the study and components match the readiness entry", () => {
  const s = ADVANCED_STUDIES.find((x) => x.id === "xsmartzones")!;
  assert.equal(s.status, "active");
  assert.equal(QUICK_TOOLBAR.find((q) => q.id === "xsmartzones")!.backing, "overlay:xsmartzones");
  const rd = STUDY_READINESS.find((x) => x.study === "xsmartzones")!;
  const r = ok(xsmartzones(planted(), { period: "month" }));
  assert.deepEqual(r.components.map((c) => c.id).sort(), rd.components.map((c) => c.id).sort());
});
