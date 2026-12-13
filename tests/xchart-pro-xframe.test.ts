import { test } from "node:test";
import assert from "node:assert/strict";
import { volumeProfile } from "../lib/xchart-pro/analytics/volume-profile.ts";
import { STUDY_READINESS } from "../lib/xchart-pro/study-readiness.ts";
import { edgeResult, framePeriods, openLocation, xframe, OPEN_LOCATIONS } from "../lib/xchart-pro/studies/xframe.ts";
import { ADVANCED_STUDIES, QUICK_TOOLBAR } from "../lib/xchart-pro/workspace.ts";

type B = { t: number; o: number; h: number; l: number; c: number; v: number };
const DAY0 = Date.UTC(2026, 0, 5) / 1000 - 19_800 + 9.25 * 3600; // 2026-01-05 09:15 IST
const PER = 25; // 15-minute bars per session

/** Deterministic uniform in [0, 1). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 2 ** 32; };
}

/**
 * Planted sessions: the open gaps from the previous close (up, none or down at random). A session that opens above the
 * previous session's VAH drifts up; any other open drifts down. The rule only uses the previous session's profile.
 */
function planted(sessions = 70, developing = 3) {
  const r = rng(52), bars: B[] = [];
  let close = 1000;
  for (let s = 0; s < sessions; s++) {
    const n = s === sessions - 1 ? developing : PER;
    const prev = s ? bars.slice(bars.length - PER) : null;
    const pv = prev ? volumeProfile(prev.map((b) => ({ o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })))! : null;
    const u = r(), open = close + (u < 0.4 ? 6 : u < 0.7 ? 0 : -6);
    const drift = pv && open > pv.vah ? 0.3 : -0.3;
    let p = open;
    for (let k = 0; k < n; k++) {
      const o = k ? p : open, c = o + drift + (r() - 0.5) * 0.4;
      bars.push({ t: DAY0 + s * 86_400 + k * 900, o, h: Math.max(o, c) + 0.3, l: Math.min(o, c) - 0.3, c, v: 1000 + Math.round(r() * 200) });
      p = c;
    }
    close = p;
  }
  return bars;
}
const ok = (r: ReturnType<typeof xframe>) => { assert.equal(r.status, "ok"); return r as Extract<typeof r, { status: "ok" }>; };

test("frame values are the session profiles; each period is framed against the previous one", () => {
  const bars = planted();
  const r = ok(xframe(bars, { period: "session", higher: "week" }));
  assert.ok(r.frames.length >= 60);
  for (const f of r.frames.slice(0, 10)) {
    const p = volumeProfile(bars.slice(f.from, f.to + 1).map((b) => ({ o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })))!;
    assert.deepEqual([f.value.poc, f.value.vah, f.value.val], [p.pocPrice, p.vah, p.val]);
    assert.ok(f.value.val <= f.value.poc && f.value.poc <= f.value.vah);
    assert.equal(f.to - f.from + 1, PER);
  }
  for (let k = 1; k < r.frames.length; k++) if (r.frames[k].prevKey === r.frames[k - 1].key) assert.deepEqual(r.frames[k].prev, r.frames[k - 1].value);
  for (const f of r.frames) {
    assert.equal(f.openLocation, openLocation(bars[f.from].o, f.prev));
    assert.equal(f.open, bars[f.from].o);
    if (f.levels.atr) {
      assert.ok(Math.abs(f.levels.up![0] - (f.prev.vah + 0.5 * f.levels.atr)) < 1e-3 && Math.abs(f.levels.up![1] - (f.prev.vah + f.levels.atr)) < 1e-3);
      assert.ok(Math.abs(f.levels.down![1] - (f.prev.val - f.levels.atr)) < 1e-3);
    }
  }
});

test("opening location, acceptance and rejection follow their stated rules", () => {
  const v = { poc: 100, vah: 102, val: 98, high: 105, low: 95 };
  assert.deepEqual([106, 104, 100, 96, 94].map((x) => openLocation(x, v)), [...OPEN_LOCATIONS]);
  const mk = (cs: number[], hi = 0.5): B[] => cs.map((c, i) => ({ t: i, o: c, h: c + hi, l: c - hi, c, v: 1 }));
  assert.deepEqual(edgeResult(mk([101, 103, 104, 101]), 0, 3, 102, "above", 2, true), { result: "accepted", index: 2 });
  assert.deepEqual(edgeResult(mk([101, 103, 101, 101]), 0, 3, 102, "above", 2, true), { result: "rejected", index: 3 });
  assert.deepEqual(edgeResult(mk([101, 103, 101, 101]), 0, 3, 102, "above", 2, false), { result: "not reached", index: null });
  assert.deepEqual(edgeResult(mk([100, 100, 100]), 0, 2, 102, "above", 2, true), { result: "not reached", index: null });
  assert.deepEqual(edgeResult(mk([99, 97, 96]), 0, 2, 98, "below", 2, false), { result: "accepted", index: 2 });
});

test("walk-forward tables recover the planted rule; small cells stay hidden", () => {
  const bars = planted();
  const r = ok(xframe(bars, { period: "session", higher: "week" }, { minSample: 8 }));
  const above = r.frames.filter((f) => f.openLocation === "above value" || f.openLocation === "above range");
  assert.ok(above.length >= 10 && above.every((f) => f.direction === "up"), "opens above value went up");
  const others = r.frames.filter((f) => !f.openLocation.startsWith("above"));
  assert.ok(others.every((f) => f.direction === "down"));
  for (const c of r.table) {
    assert.equal(c.hidden, c.n < 8);
    if (c.hidden) assert.equal(c.upShare, null);
    else if (c.state.startsWith("above")) assert.equal(c.upShare, 1);
    else assert.equal(c.upShare, 0);
  }
  // Scored only once the cell had the minimum of earlier frames; every scored bias matched.
  for (const [k, f] of r.frames.entries()) {
    const earlier = r.frames.slice(0, k).filter((x) => x.openLocation === f.openLocation).length;
    assert.equal(f.oos === null, earlier < 8, `frame ${f.key}`);
    if (f.oos) assert.equal(f.oos.n, earlier);
  }
  assert.ok(r.validation.scored > 20);
  assert.equal(r.validation.hits, r.validation.scored);
  assert.ok(r.validation.coverage !== null && r.persistence.pairs > 0);
  // The developing session: its open, its location and the matching conditional distribution, in prices.
  const sc = r.scenario!;
  assert.equal(sc.from, bars.length - 3);
  assert.equal(sc.open, bars[sc.from].o);
  assert.equal(sc.cell.n, r.frames.filter((f) => f.openLocation === sc.openLocation).length);
  if (sc.prices) assert.equal(sc.prices.q50, Math.round(sc.open * (1 + sc.cell.q50! / 100) * 100) / 100);
  assert.match(r.label, /not probabilities or forecasts/);
});

test("causality: a session's frame is identical whether or not later sessions exist", () => {
  const bars = planted();
  const full = ok(xframe(bars, { period: "session", higher: "week" }));
  for (const cut of [30, 45, 60]) {
    const end = cut * PER + 2; // two bars into session `cut`
    const pre = ok(xframe(bars.slice(0, end), { period: "session", higher: "week" }));
    const want = full.frames.filter((f) => f.to < end - 2);
    assert.deepEqual(pre.frames, want, `frames up to session ${cut}`);
    // The developing session's scenario only uses frames completed before it.
    assert.equal(pre.scenario!.from, cut * PER);
    assert.equal(pre.scenario!.cell.n, want.filter((f) => f.openLocation === pre.scenario!.openLocation).length);
  }
});

test("unavailable states, components and wiring", () => {
  const nov = planted().map((b) => ({ ...b, v: NaN }));
  assert.equal(xframe(nov, { period: "session" }).status, "unavailable");
  assert.equal(xframe(planted(2), { period: "session" }).status, "unavailable");
  assert.equal(framePeriods("1W"), null);
  assert.deepEqual(framePeriods("15m"), { period: "session", higher: "week" });
  assert.deepEqual(framePeriods("1D"), { period: "week", higher: "month" });
  const r = ok(xframe(planted(), { period: "session", higher: "week" }));
  const rd = STUDY_READINESS.find((s) => s.study === "xframe")!;
  assert.deepEqual(r.components.map((c) => c.id).sort(), rd.components.map((c) => c.id).sort());
  for (const c of r.components) assert.ok(c.available || c.reason.length > 0, c.id);
  assert.equal(ADVANCED_STUDIES.find((s) => s.id === "xframe")!.status, "active");
  assert.equal(QUICK_TOOLBAR.find((q) => q.id === "xframe")!.backing, "overlay:xframe");
});
