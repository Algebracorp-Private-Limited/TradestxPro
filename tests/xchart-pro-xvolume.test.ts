import { test } from "node:test";
import assert from "node:assert/strict";
import {
  periodKey, periodProfiles, pocTests, valueMigration, relativeVolume, volumeEvents, priceEfficiency,
  xvolumeSummary, volumeUnavailable, type XVBar,
} from "../lib/xchart-pro/analytics/xvolume.ts";
import { volumeProfile } from "../lib/xchart-pro/analytics/volume-profile.ts";

// 09:15 IST on 2026-01-05 (Monday) = 03:45 UTC.
const T0 = Date.UTC(2026, 0, 5, 3, 45) / 1000;
function intraday(days: number, perDay = 25, step = 900, seed = 7): XVBar[] {
  let s = seed, p = 100;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out: XVBar[] = [];
  for (let d = 0; d < days; d++) for (let k = 0; k < perDay; k++) {
    const o = p; p = Math.max(1, p + (rnd() - 0.5) * 2);
    out.push({ t: T0 + d * 86400 + k * step, o, h: Math.max(o, p) + rnd(), l: Math.min(o, p) - rnd(), c: p, v: 1000 + Math.floor(rnd() * 500) + (k === 0 ? 3000 : 0) });
  }
  return out;
}
function daily(n: number, seed = 3): XVBar[] {
  let s = seed, p = 100;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    const o = p; p = Math.max(1, p + (rnd() - 0.5) * 3);
    return { t: T0 + i * 86400, o, h: Math.max(o, p) + rnd(), l: Math.min(o, p) - rnd(), c: p, v: 10000 + Math.floor(rnd() * 3000) };
  });
}

test("period keys use IST calendar; weeks start Monday", () => {
  assert.equal(periodKey(T0, "session"), "2026-01-05");
  assert.equal(periodKey(Date.UTC(2026, 0, 4, 18, 29) / 1000, "session"), "2026-01-04"); // 23:59 IST
  assert.equal(periodKey(Date.UTC(2026, 0, 4, 18, 31) / 1000, "session"), "2026-01-05"); // 00:01 IST
  assert.equal(periodKey(T0 + 6 * 86400, "week"), "W2026-01-05"); // Sunday belongs to the Monday week
  assert.equal(periodKey(T0 + 7 * 86400, "week"), "W2026-01-12");
  assert.equal(periodKey(T0, "month"), "2026-01");
});

test("session profiles reuse the B.11 volumeProfile on each period's bars; last period is developing", () => {
  const bars = intraday(4);
  const { periods } = periodProfiles(bars, "session");
  assert.equal(periods.length, 4);
  assert.deepEqual(periods.map((p) => p.developing), [false, false, false, true]);
  const p1 = periods[1];
  const ref = volumeProfile(bars.slice(p1.from, p1.to + 1), 24, 0.7)!;
  assert.equal(p1.profile!.pocPrice, ref.pocPrice);
  assert.equal(p1.profile!.vah, ref.vah);
  assert.equal(p1.profile!.total, ref.total);
});

test("periods with too few bars get a reason, not a profile", () => {
  const r = periodProfiles(daily(40), "session");
  assert.ok(r.periods.every((p) => !p.profile && p.reason));
  assert.match(r.reason!, /shorter timeframe/);
  const w = periodProfiles(daily(40), "week");
  assert.ok(w.periods.some((p) => p.profile));
});

test("no-volume series are refused with a reason everywhere", () => {
  const bars = daily(60).map((b) => ({ ...b, v: 0 }));
  assert.ok(volumeUnavailable(bars));
  assert.equal(periodProfiles(bars, "week").periods.length, 0);
  const s = xvolumeSummary(bars, { intraday: false, period: "week" });
  assert.equal(s.status, "unavailable");
  assert.equal(volumeEvents(bars).length, 0);
});

test("naked POC test only looks at bars after the period", () => {
  const bars = intraday(3);
  const { periods } = periodProfiles(bars, "session");
  const tests = pocTests(periods, bars);
  assert.equal(tests.length, 2); // developing period excluded
  for (const t of tests) {
    const q = periods.find((p) => p.key === t.key)!;
    assert.equal(t.fromIndex, q.to + 1);
    if (t.testedAt !== null) {
      assert.ok(t.testedAt > q.to);
      const b = bars[t.testedAt];
      assert.ok(b.l <= t.price && t.price <= b.h);
      for (let i = q.to + 1; i < t.testedAt; i++) assert.ok(!(bars[i].l <= t.price && t.price <= bars[i].h));
    }
  }
  // Moving every later bar far above the POC leaves it naked.
  const q0 = periods[0], poc = q0.profile!.pocPrice;
  const lifted = bars.map((b, i) => (i > q0.to ? { ...b, o: b.o + 1000, h: b.h + 1000, l: b.l + 1000, c: b.c + 1000 } : b));
  assert.equal(pocTests(periodProfiles(lifted, "session").periods, lifted)[0].testedAt, null);
  assert.ok(Number.isFinite(poc));
});

test("value migration classifies placement against the previous value area", () => {
  const mk = (val: number, vah: number, poc: number) => ({ key: String(poc), from: 0, to: 0, developing: false, profile: { val, vah, pocPrice: poc } as never });
  const rel = valueMigration([mk(10, 20, 15), mk(21, 30, 25), mk(5, 9, 7), mk(4, 12, 8), mk(5, 11, 9), mk(8, 15, 12), mk(2, 10, 6)]);
  assert.deepEqual(rel.map((r) => r.relation), ["higher", "lower", "outside", "inside", "overlapping higher", "overlapping lower"]);
});

test("relative volume is causal (daily and intraday)", () => {
  for (const [bars, intra] of [[daily(80), false], [intraday(12), true]] as const) {
    const a = relativeVolume(bars, intra);
    const k = bars.length - 10;
    const changed = bars.map((b, i) => (i > k ? { ...b, v: b.v * 50 } : b));
    const b = relativeVolume(changed, intra);
    for (let i = 0; i <= k; i++) {
      assert.ok(Object.is(a.bar[i], b.bar[i]) || a.bar[i] === b.bar[i], `bar ${i}`);
      assert.ok(Object.is(a.session[i], b.session[i]) || a.session[i] === b.session[i], `session ${i}`);
    }
  }
});

test("intraday RVOL compares the same time-of-day slot and needs 5 prior sessions", () => {
  const bars = intraday(8);
  const rv = relativeVolume(bars, true);
  for (let i = 0; i < 25 * 5; i++) assert.ok(Number.isNaN(rv.bar[i]));
  // Opening bars carry +3000 every day, so their RVOL stays near 1 rather than ~3.
  const opening = rv.bar[25 * 6];
  assert.ok(opening > 0.7 && opening < 1.4, String(opening));
  assert.ok(rv.session[25 * 6 + 24] > 0.8 && rv.session[25 * 6 + 24] < 1.25);
  const d = relativeVolume(daily(30), false, 20);
  assert.ok(Number.isNaN(d.bar[19]) && Number.isFinite(d.bar[20]));
});

test("volume events flag spikes, climaxes and dry-ups causally", () => {
  const bars = daily(120);
  bars[80] = { ...bars[80], v: 200000 };
  bars[90] = { ...bars[90], v: 100 };
  const big = bars[100];
  const hi = Math.max(...bars.slice(81, 100).map((b) => b.c)) + 20;
  bars[100] = { ...big, o: big.o, c: hi, h: hi + 1, l: big.o - 5, v: 300000 };
  const ev = volumeEvents(bars);
  const at = (i: number) => ev.find((e) => e.index === i);
  assert.ok(at(80) && ["spike", "climax-up", "climax-down"].includes(at(80)!.kind));
  assert.equal(at(90)?.kind, "dry-up");
  assert.equal(at(100)?.kind, "climax-up");
  const before = volumeEvents(bars.slice(0, 95)).filter((e) => e.index < 95);
  assert.deepEqual(before, ev.filter((e) => e.index < 95));
});

test("price efficiency is causal and centred near 1", () => {
  const bars = daily(200);
  const e = priceEfficiency(bars);
  const k = 150, changed = bars.map((b, i) => (i > k ? { ...b, c: b.c * 2 } : b));
  const e2 = priceEfficiency(changed);
  for (let i = 0; i <= k; i++) assert.ok(Object.is(e[i], e2[i]));
  const fin = e.filter(Number.isFinite).sort((a, b) => a - b);
  const med = fin[Math.floor(fin.length / 2)];
  assert.ok(med > 0.6 && med < 1.6, String(med));
});

test("summary assembles developing/previous profiles, nearest naked POCs and notes; runs fast", () => {
  const bars = intraday(60);
  const t = performance.now();
  const s = xvolumeSummary(bars, { intraday: true, period: "session" });
  const ms = performance.now() - t;
  assert.equal(s.status, "ok");
  if (s.status !== "ok") return;
  assert.ok(s.current?.developing && s.previous && !s.previous.developing);
  assert.equal(s.migration.length, 59);
  const close = bars.at(-1)!.c;
  if (s.nearestNakedAbove) assert.ok(s.nearestNakedAbove.price > close && s.nearestNakedAbove.testedAt === null);
  if (s.nearestNakedBelow) assert.ok(s.nearestNakedBelow.price < close);
  assert.equal(s.notes.length, 2);
  assert.ok(ms < 250, `${ms} ms`);
});
