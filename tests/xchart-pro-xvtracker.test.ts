import { test } from "node:test";
import assert from "node:assert/strict";
import { imbalanceEvidence, trackerPeriod, xvtracker, XVTRACKER_DEFAULTS, type Zone, type ZoneState } from "../lib/xchart-pro/studies/xvtracker.ts";
import { STUDY_READINESS } from "../lib/xchart-pro/study-readiness.ts";

type B = { t: number; o: number; h: number; l: number; c: number; v: number };
const BASE = Date.UTC(2026, 0, 5, 3, 45) / 1000; // 09:15 IST
const lin = (a: number, b: number, k: number) => Array.from({ length: k }, (_, i) => a + ((b - a) * (i + 1)) / k);
const wave = (c: number, amp: number, k: number, ph = 0) => Array.from({ length: k }, (_, i) => c + amp * Math.sin((i + ph) / 2.4));

/** Seven 5-minute sessions of 75 bars from close paths; `heavy(d, c)` gives the volume of a bar. */
function sessions(paths: number[][], heavy: (d: number, c: number) => number | null): B[] {
  const out: B[] = [];
  let prev = paths[0][0];
  paths.forEach((p, d) => p.forEach((c, i) => {
    const o = prev, h = Math.max(o, c) + 0.3, l = Math.min(o, c) - 0.3;
    out.push({ t: BASE + d * 86400 + i * 300, o, h, l, c, v: heavy(d, c) ?? 1000 + ((out.length * 37) % 400) });
    prev = c;
  }));
  return out;
}

/**
 * Planted story: sessions 0–2 rotate around 100 with heavy volume near 100 (one persistent zone); session 3 leaves
 * upwards; session 4 comes back, reaches the zone from above (bar ≈ 335) and bounces; session 5 falls to 90 and
 * stays there (its value area is below the zone: invalidated when session 6 starts, bar 450).
 */
function planted(): B[] {
  return sessions([
    wave(100, 4, 75), wave(100, 4, 75, 5), wave(100, 4, 75, 10),
    [...lin(100, 111, 30), ...wave(111, 1, 45)],
    [...lin(111, 100.2, 40), ...lin(100.2, 108, 4), ...wave(108, 1, 31)],
    [...lin(108, 90, 20), ...wave(90, 1, 55)],
    wave(90, 1, 75),
  ], (d, c) => (d < 3 && Math.abs(c - 100) < 0.8 ? 12000 : null));
}

const ok = (r: ReturnType<typeof xvtracker>) => { assert.equal(r.status, "ok"); return r as Extract<typeof r, { status: "ok" }>; };
const RANK: ZoneState[] = ["forming", "confirmed", "tested", "weakened", "invalidated"];

test("xvtracker: planted clusters persist as one zone through its lifecycle", () => {
  const bars = planted();
  const r = ok(xvtracker(bars, { period: "session" }));
  const early = r.clusters.filter((c) => c.period < 3);
  assert.equal(early.length, 3, "one cluster per rotation session");
  for (const c of early) {
    assert.ok(c.lo < 100 && 100 < c.hi + 0.5, `cluster ${c.lo}–${c.hi} around the planted 100`);
    assert.equal(c.knownAt, c.to + 1, "known on the first bar after its session");
    assert.ok(c.concentration >= XVTRACKER_DEFAULTS.minConcentration);
  }
  const z = r.zones[0];
  assert.equal(z.members.length, 3);
  assert.deepEqual(z.transitions.map((t) => t.state), RANK, "every state in order");
  assert.equal(z.transitions[0].index, 75);
  assert.equal(z.transitions[1].index, 150, "confirmed when the second session's cluster is known");
  for (let k = 1; k < z.transitions.length; k++) assert.ok(z.transitions[k].index >= z.transitions[k - 1].index, "monotone in time");
  // The session-4 return from above is a test that held.
  const back = z.tests.find((t) => t.index >= 300 && t.index < 375);
  assert.ok(back, "session-4 test");
  assert.equal(back.from, "above");
  assert.equal(back.outcome, "held");
  assert.equal(z.invalidatedAt, 450, "session 5 accepted below the zone");
  assert.equal(z.state, "invalidated");
  // Rotation inside sessions 1–2 tests the zone repeatedly from both sides (the zone is weakened, not invalidated).
  assert.ok(z.tests.filter((t) => t.index < 225).length >= XVTRACKER_DEFAULTS.weakenTests);
  // Tests only count after confirmation.
  assert.ok(z.tests.every((t) => t.index > 150));
  assert.match(r.label, /approximate volume profiles/);
});

test("xvtracker: causal — a prefix reproduces every event known by its last bar", () => {
  const bars = planted();
  const full = ok(xvtracker(bars, { period: "session" }));
  for (const k of [151, 226, 300, 338, 345, 451, 500]) {
    const pre = ok(xvtracker(bars.slice(0, k), { period: "session" }));
    for (const pz of pre.zones) {
      const fz = full.zones.find((z) => z.id === pz.id) as Zone;
      assert.ok(fz, `zone ${pz.id} at ${k}`);
      assert.deepEqual(pz.members.map((c) => c.key), fz.members.filter((c) => c.knownAt < k).map((c) => c.key));
      assert.deepEqual(pz.transitions, fz.transitions.filter((t) => t.index < k), `transitions of zone ${pz.id} at ${k}`);
      const ft = fz.tests.filter((t) => t.index < k);
      assert.equal(pz.tests.length, ft.length);
      pz.tests.forEach((t, j) => {
        const f = ft[j];
        assert.equal(t.index, f.index);
        if (f.decidedAt !== null && f.decidedAt < k) assert.equal(t.outcome, f.outcome);
        else assert.equal(t.outcome, "pending");
      });
    }
    assert.equal(pre.zones.length, full.zones.filter((z) => z.formedAt < k).length);
  }
});

test("xvtracker: annotations — OI, imbalance, exhaustion, accumulation, migration, untested POCs, timeframes", () => {
  const bars = planted();
  const up = bars.map((_, i) => 1e6 + i * 1e3), down = bars.map((_, i) => 2e6 - i * 1e3);
  const zu = ok(xvtracker(bars, { period: "session", oi: up })).zones[0];
  assert.ok(zu.oi && zu.oi.bars >= 3 && zu.oi.change > 0 && zu.oi.confirmed, "OI rose while price traded in the zone");
  assert.equal(ok(xvtracker(bars, { period: "session", oi: down })).zones[0].oi?.confirmed, false);
  const noOi = ok(xvtracker(bars, { period: "session" }));
  assert.equal(noOi.zones[0].oi, null);
  assert.equal(noOi.components.find((c) => c.id === "oi-confirmed")?.available, false);
  assert.equal(noOi.components.find((c) => c.id === "imbalance")?.available, false);

  // Stacked imbalances from a footprint: inside the band counts, outside or unfinished does not.
  const idx = (t: number) => { const i = bars.findIndex((b) => b.t === t); return i < 0 ? null : i; };
  const fp = { bars: [
    { t0: bars[160].t, final: true, stacked: [{ side: "buy" as const, from: 99.6, to: 100.2 }] },
    { t0: bars[170].t, final: true, stacked: [{ side: "sell" as const, from: 120, to: 121 }] },
    { t0: bars[180].t, final: false, stacked: [{ side: "sell" as const, from: 99.6, to: 100.2 }] },
    { t0: 1, final: true, stacked: [{ side: "sell" as const, from: 99.6, to: 100.2 }] },
  ] };
  const ev = imbalanceEvidence(fp, idx);
  assert.equal(ev.length, 2);
  assert.deepEqual(ok(xvtracker(bars, { period: "session", imbalances: ev })).zones[0].imbalance, { buy: 1, sell: 0 });

  // Exhaustion: a climactic down bar at the zone (session 4 low) followed by fading volume.
  const ex = bars.map((b) => ({ ...b }));
  ex[339] = { ...ex[339], l: ex[339].l - 2, c: ex[339].l - 1.5, v: 40000 };
  const rex = ok(xvtracker(ex, { period: "session" }));
  const withEx = rex.zones.find((z) => z.exhaustion.length);
  assert.ok(withEx, "exhaustion recorded");
  assert.deepEqual(withEx.exhaustion[0], { index: 339, knownAt: 339 + XVTRACKER_DEFAULTS.fadeBars, kind: "climax-down" });

  // Accumulation pattern: zone volume rising over three sessions while their ranges contract.
  const acc = sessions([wave(100, 6, 75), wave(100, 4.5, 75, 5), wave(100, 3, 75, 10), lin(100, 115, 75)], (d, c) => (d < 3 && Math.abs(c - 100) < 1 ? 8000 + d * 4000 : null));
  const ra = ok(xvtracker(acc, { period: "session" }));
  const za = ra.zones[0];
  assert.equal(za.members.length, 3);
  assert.ok(za.members[0].volume < za.members[1].volume && za.members[1].volume < za.members[2].volume);
  assert.equal(za.accumulationAt, za.members[2].knownAt);
  assert.equal(ok(xvtracker(planted(), { period: "session" })).zones[0].accumulationAt, null, "flat-range rotation is not accumulation");

  // Migration: drift of the cluster centre, and B.23 value migration per session.
  const r = ok(xvtracker(bars, { period: "session" }));
  const z = r.zones[0];
  assert.equal(z.drift, Math.round(10000 * (z.members[2].price / z.members[0].price - 1)) / 100);
  assert.equal(r.migration.length, 6);
  assert.equal(r.migration.find((m) => m.key === "2026-01-08")?.relation, "higher");

  // Untested POCs: no later bar touched them.
  for (const p of r.untestedPocs) {
    for (let i = p.fromIndex; i < bars.length; i++) assert.ok(!(bars[i].l <= p.price && p.price <= bars[i].h));
    assert.equal(p.age, bars.length - p.fromIndex);
  }
  // Multi-timeframe composites only annotate live zones.
  for (const q of r.zones) {
    if (q.invalidatedAt !== null) assert.deepEqual(q.mtf, []);
    for (const m of q.mtf) assert.ok(["50", "100", "250"].includes(m));
  }
  assert.ok(r.zones.some((q) => q.mtf.length > 0), "the zone at 90 sits on composite high-volume nodes");
});

test("xvtracker: test outcomes are frequencies with sample sizes next to a baseline", () => {
  const r = ok(xvtracker(planted(), { period: "session" }));
  for (const s of [r.stats.zones, r.stats.baseline]) {
    assert.equal(s.held + s.broken + s.inside + s.pending, s.n);
    const decided = s.held + s.broken;
    if (decided) {
      assert.equal(s.heldShare, Math.round((10000 * s.held) / decided) / 10000);
      assert.ok(s.ci && s.ci[0] <= s.heldShare! && s.heldShare! <= s.ci[1]);
    } else assert.equal(s.heldShare, null);
  }
  assert.equal(r.stats.zones.n, r.zones.reduce((a, z) => a + z.tests.length, 0));
  assert.ok(r.stats.baseline.n > 0, "baseline bands were tested");
});

test("xvtracker: data guards, periods and component coverage", () => {
  assert.equal(trackerPeriod("5m"), "session");
  assert.equal(trackerPeriod("1h"), "session");
  assert.equal(trackerPeriod("1D"), "month");
  assert.equal(trackerPeriod("1W"), null);
  const flat = planted().map((b) => ({ ...b, v: 0 }));
  const r = xvtracker(flat, { period: "session" });
  assert.equal(r.status, "unavailable");
  assert.match((r as { reason: string }).reason, /no reliable volume/);
  // Every B.01.4 component assessed in B.51 is reported by the engine, by the same id.
  const spec = STUDY_READINESS.find((s) => s.study === "xvtracker")!;
  const got = ok(xvtracker(planted(), { period: "session" })).components.map((c) => c.id);
  assert.deepEqual([...got].sort(), spec.components.map((c) => c.id).sort());
});
