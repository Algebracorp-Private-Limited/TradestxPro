import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSnapshots, levelStudy, primeLevels, snapshotOf, upsertSnapshot, type DayBar, type LevelSnapshot } from "../lib/xchart-pro/gamma/prime.ts";
import { gammaLevels } from "../lib/xchart-pro/gamma/levels.ts";
import { SIGN_SCENARIOS, type GammaChain } from "../lib/xchart-pro/gamma/exposure.ts";
import { contractGreeks } from "../lib/xchart-pro/gamma/chain.ts";
import { ADVANCED_STUDIES } from "../lib/xchart-pro/workspace.ts";

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 2 ** 32; };
}
const DAY = 86_400, T0 = Date.parse("2025-01-01T04:00:00Z") / 1000; // 09:30 IST
const iso = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(0, 10);
const snap = (date: string, spot: number, callWall: number | null, putWall: number | null = null): LevelSnapshot => ({ v: 1, underlying: "NIFTY", expiry: "2026-12-29", date, spot, callWall, putWall, flip: null, regime: "positive", scenario: "short-calls-long-puts" });

/** Bars where each session's high just reaches the previous snapshot's call wall and closes back below it. */
function planted(n: number, seed: number) {
  const r = rng(seed), bars: DayBar[] = [], snaps: LevelSnapshot[] = [];
  let px = 20000;
  for (let i = 0; i < n; i++) {
    const t = T0 + i * DAY, dist = 0.004 + r() * 0.02, wall = px * (1 + dist);
    snaps.push(snap(iso(t), px, wall));
    const tn = t + DAY;
    // Next session: trades up to the wall, closes below it.
    if (i === 0) bars.push({ t, o: px, h: px * 1.002, l: px * 0.998, c: px });
    const close = px * (1 + dist * r());
    bars.push({ t: tn, o: px, h: wall * 1.0002, l: px * 0.997, c: close });
    px = close;
  }
  return { bars, snaps: snaps.slice(0, -1) };
}

test("a planted hold at the levels is found out of sample and differs from matched controls", () => {
  const { bars, snaps } = planted(300, 63);
  const s = levelStudy(snaps, bars, { horizon: 1 });
  const cw = s.rows.find((r) => r.level === "callWall")!;
  assert.equal(cw.outOfSample.level.holdShare, 1);
  assert.ok(cw.outOfSample.control.touched >= 15 && cw.outOfSample.control.holdShare! < 0.8, JSON.stringify(cw.outOfSample.control));
  assert.equal(s.verdict, "difference out of sample");
  assert.match(s.verdictText, /not a forecast/);
  assert.ok(s.split && /out-of-sample/.test(s.split));
});

test("no planted effect: a random walk gives no claim", () => {
  const r = rng(7), bars: DayBar[] = [], snaps: LevelSnapshot[] = [];
  let px = 20000;
  for (let i = 0; i < 400; i++) {
    const t = T0 + i * DAY, o = px;
    px = o * (1 + (r() - 0.5) * 0.02);
    bars.push({ t, o, h: Math.max(o, px) * (1 + r() * 0.006), l: Math.min(o, px) * (1 - r() * 0.006), c: px });
    snaps.push(snap(iso(t), px, px * (1 + 0.002 + r() * 0.01), px * (1 - 0.002 - r() * 0.01)));
  }
  const s = levelStudy(snaps, bars, { horizon: 2 });
  assert.notEqual(s.verdict, "difference out of sample");
  // Too little history is said plainly.
  const few = levelStudy(snaps.slice(0, 20), bars, { horizon: 2 });
  assert.equal(few.verdict, "insufficient history");
  assert.match(few.verdictText, /No claim about level interaction is made/);
});

test("no look-ahead: only bars after each snapshot's session count; later snapshots are pending", () => {
  const { bars, snaps } = planted(120, 5);
  const base = levelStudy(snaps, bars, { horizon: 3 });
  // Changing a snapshot day's own bar (and earlier ones) leaves every outcome unchanged.
  const edited = bars.map((b, i) => (i < 10 ? { ...b, h: b.h * 1.5, l: b.l * 0.5 } : b));
  const kept = snaps.slice(10);
  assert.deepEqual(levelStudy(kept, edited, { horizon: 2 }).rows, levelStudy(kept, bars, { horizon: 2 }).rows);
  assert.equal(base.pending, 1, "the last snapshot has two sessions after it, not three");
  assert.equal(base.used + base.pending, base.snapshots);
  // One snapshot per date (the nearest expiry); later duplicates are ignored.
  const dup = [...snaps, { ...snaps[3], expiry: "2027-01-26", callWall: 1 }];
  assert.equal(levelStudy(dup, bars, { horizon: 2 }).snapshots, snaps.length);
  assert.throws(() => levelStudy(snaps, bars, { horizon: 0 }), /horizon/);
});

const valuation = Date.parse("2026-12-11T09:30:00Z") / 1000;
function chain(): GammaChain {
  const rows: GammaChain["rows"] = [];
  for (let k = 22500; k <= 25500; k += 250) {
    const iv = 0.13 + 0.9 * (k / 24000 - 1) ** 2;
    const leg = (right: "CE" | "PE", oi: number) => ({ oi, iv, greeksSource: "model" as const, gamma: contractGreeks({ iv }, k, right, 24010, 18.6 / 365)!.gamma });
    rows.push({ strike: k, ce: leg("CE", 60_000 + Math.max(0, k - 24000) * 90), pe: leg("PE", 60_000 + Math.max(0, 24000 - k) * 110) });
  }
  return { underlying: "NIFTY", expiry: "2026-12-29", spot: 24010, lotSize: 75, source: "eod", provider: "test", exchange: "NSE_FNO", exchangeTime: valuation, receiptTime: valuation, valuationTime: valuation, rows };
}

test("uncertainty grid: IV 1.0 reproduces B.44, every signed scenario × IV scale is reported, and snapshots validate", () => {
  const c = chain();
  const p = primeLevels(c);
  assert.equal(p.status, "ok");
  if (p.status !== "ok") return;
  const u = p.value.uncertainty;
  assert.equal(u.flips.length, SIGN_SCENARIOS.length - 1);
  for (const f of u.flips) {
    assert.equal(f.values.length, 3);
    const b44 = gammaLevels(c, { sign: SIGN_SCENARIOS.find((s) => s.id === f.id)!.sign });
    assert.ok(b44.status === "ok");
    if (b44.status === "ok") assert.equal(f.values[1], b44.value.flip.value);
  }
  assert.equal(u.walls[1].call, p.value.levels.walls.call?.strike ?? null);
  assert.equal(u.walls[1].put, p.value.levels.walls.put?.strike ?? null);
  if (u.flipRange) assert.ok(u.flipRange[0] <= u.flipRange[1]);
  assert.match(p.value.label, /not anyone's positions/);
  // Snapshots: round trip, upsert by (underlying, expiry, date), strict import.
  const s = snapshotOf(p.value, c, "2026-12-11", "short-calls-long-puts");
  assert.equal(checkSnapshots(JSON.parse(JSON.stringify([s]))).ok, true);
  const list = upsertSnapshot(upsertSnapshot([], s), { ...s, spot: 24100 });
  assert.equal(list.length, 1); assert.equal(list[0].spot, 24100);
  assert.equal(checkSnapshots([{ ...s, extra: 1 }]).ok, false);
  assert.equal(checkSnapshots([{ ...s, date: "11-12-2026" }]).ok, false);
  assert.equal(checkSnapshots([{ ...s, spot: -1 }]).ok, false);
  assert.equal(ADVANCED_STUDIES.find((x) => x.id === "xgamma-prime")!.status, "active");
});
