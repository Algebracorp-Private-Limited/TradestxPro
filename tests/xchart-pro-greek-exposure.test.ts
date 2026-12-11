import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bsGreeks, bsVannaCharm, type Right } from "../lib/options/bs.ts";
import { chainFromAnalyze, exposureProfile, greekExposure, GREEK_KINDS, SIGN_SCENARIOS, signsOf, type GammaChain, type GreekKind } from "../lib/xchart-pro/gamma/exposure.ts";
import { validateExposure, type ExposureKind } from "../lib/xchart-pro/contracts/xgamma.ts";
import { RISK_FREE_RATE, yearsToExpiryAt } from "../lib/options/conventions.ts";
import { QUICK_TOOLBAR, TOP_MENUS, WORKSPACE_ACTIONS, quickStatus } from "../lib/xchart-pro/workspace.ts";

const VAL = Date.parse("2026-12-10T05:00:00Z") / 1000;
const T = yearsToExpiryAt("2026-12-31", new Date(VAL * 1000));
const base = (rows: GammaChain["rows"], spot: number | null = 100): GammaChain => ({
  underlying: "TEST", expiry: "2026-12-31", spot, lotSize: 50, source: "eod", provider: "test", exchange: "NSE_FNO", exchangeTime: VAL - 3600, receiptTime: VAL, valuationTime: VAL, rows,
});
type L = NonNullable<GammaChain["rows"][number]["ce"]>;
const leg = (oi: number, o: Partial<L> = {}): L => ({ oi, gamma: null, iv: 0.2, greeksSource: "model", ...o });
const ok = <T,>(r: { status: string; value?: T }) => { assert.equal(r.status, "ok"); return (r as { value: T }).value; };

test("vanna and charm closed forms match central differences of the existing delta (quant-engine scaling)", () => {
  for (const right of ["CE", "PE"] as Right[]) for (const [S, K, sig, q, t] of [[100, 95, 0.2, 0, 0.1], [100, 110, 0.35, 0.02, 0.5], [24000, 24500, 0.12, 0, 0.03]] as const) {
    const i = { S, K, T: t, r: RISK_FREE_RATE, sigma: sig, q, right };
    const vc = bsVannaCharm(i);
    const hv = 1e-5, ht = 1e-6;
    const vanna = (bsGreeks({ ...i, sigma: sig + hv }).delta - bsGreeks({ ...i, sigma: sig - hv }).delta) / (2 * hv) / 100;
    const charm = -(bsGreeks({ ...i, T: t + ht }).delta - bsGreeks({ ...i, T: t - ht }).delta) / (2 * ht) / 365;
    assert.ok(Math.abs(vc.vanna - vanna) < 1e-7 * Math.max(1, Math.abs(vanna)), `${right} vanna ${vc.vanna} vs ${vanna}`);
    assert.ok(Math.abs(vc.charm - charm) < 1e-7 * Math.max(1e-3, Math.abs(charm)), `${right} charm ${vc.charm} vs ${charm}`);
  }
  // Call and put vanna are equal; with q = 0 so are call and put charm (put delta = call delta − 1).
  const i = { S: 100, K: 102, T: 0.2, r: RISK_FREE_RATE, sigma: 0.25, q: 0 };
  const c = bsVannaCharm({ ...i, right: "CE" }), p = bsVannaCharm({ ...i, right: "PE" });
  assert.ok(Math.abs(c.vanna - p.vanna) < 1e-15 && Math.abs(c.charm - p.charm) < 1e-15);
  // Nothing is invented at expiry or with zero volatility.
  assert.deepEqual(bsVannaCharm({ ...i, T: 0, right: "CE" }), { vanna: 0, charm: 0 });
  assert.deepEqual(bsVannaCharm({ ...i, sigma: 0, right: "PE" }), { vanna: 0, charm: 0 });
});

test("hand-computed delta and vega exposure from supplied Greeks; put delta keeps its sign; every scenario", () => {
  const c = base([
    { strike: 95, ce: leg(1000, { delta: 0.8, vega: 0.05, greeksSource: "broker" }), pe: leg(3000, { delta: -0.2, vega: 0.05, greeksSource: "broker" }) },
    { strike: 105, ce: leg(2000, { delta: 0.3, vega: 0.06 }), pe: null },
  ]);
  const d = ok(greekExposure(c, "delta"));
  // 95: (0.8·1000 − 0.2·3000)·100 = 20 000; 105: 0.3·2000·100 = 60 000.
  assert.deepEqual(d.result.byStrike.map((x) => Math.round(x.value)), [20000, 60000]);
  assert.equal(Math.round(d.callTotal), 140000);
  assert.equal(Math.round(d.putTotal), -60000);
  assert.equal(d.result.kind, "delta");
  assert.equal(d.result.units.unit, "INR of delta notional (Δ·OI·S)");
  assert.deepEqual(d.coverage.greeks, { broker: 2, model: 1, unknown: 0 });
  assert.deepEqual(validateExposure(d.result), []);
  const v = ok(greekExposure(c, "vega"));
  assert.ok(Math.abs(v.result.total - (0.05 * 4000 + 0.06 * 2000)) < 1e-9);
  for (const s of SIGN_SCENARIOS) {
    const g = ok(greekExposure(c, "delta", s.sign)), { call, put } = signsOf(s.sign);
    assert.ok(Math.abs(g.result.total - (call * 140000 + put * -60000)) < 1e-6, s.id);
    assert.deepEqual(validateExposure(g.result), [], s.id);
    assert.doesNotMatch(g.result.label, /dealer|market[- ]maker|bullish|bearish/i);
  }
});

test("vanna and charm exposure are modelled from IV; missing inputs are counted, never guessed", () => {
  const c = base([
    { strike: 100, ce: leg(5000, { iv: 0.25 }), pe: leg(4000, { iv: 0.27 }) },
    { strike: 110, ce: leg(1000, { iv: null, delta: 0.2 }), pe: null },
  ]);
  for (const kind of ["vanna", "charm"] as const) {
    const r = ok(greekExposure(c, kind));
    const want = 100 * (5000 * bsVannaCharm({ S: 100, K: 100, T, r: RISK_FREE_RATE, sigma: 0.25, q: 0, right: "CE" })[kind] + 4000 * bsVannaCharm({ S: 100, K: 100, T, r: RISK_FREE_RATE, sigma: 0.27, q: 0, right: "PE" })[kind]);
    assert.ok(Math.abs(r.result.total - want) < 1e-9 * Math.max(1, Math.abs(want)), kind);
    assert.equal(r.coverage.skipped, 1);
    assert.equal(r.coverage.oiWithGreek, 9000);
    assert.deepEqual(r.coverage.greeks, { broker: 0, model: 2, unknown: 0 });
    assert.deepEqual(validateExposure(r.result), []);
  }
  // Delta falls back to the supplied value when IV is missing; no IV and no delta → unavailable.
  assert.equal(ok(greekExposure(c, "delta")).coverage.skipped, 0);
  assert.equal(greekExposure(base([{ strike: 100, ce: leg(10, { iv: null }), pe: null }]), "vanna").status, "unavailable");
  assert.equal(greekExposure(base([{ strike: 100, ce: leg(10), pe: null }], null), "delta").status, "unavailable");
  assert.equal(greekExposure({ ...c, expiry: "2026-12-01" }, "charm").status, "unavailable");
});

test("invariances: parity, scaling and the profile at spot", () => {
  const strikes = [90, 95, 100, 105, 110];
  const mk = (k: number) => base(strikes.map((K) => ({ strike: K * k, ce: leg(1000, { iv: 0.22 }), pe: leg(1000, { iv: 0.22 }) })), 100 * k);
  // Equal call and put OI at every strike (q = 0): call Δ − put Δ = 1, so the long-calls-short-puts view of DEX is
  // OI·S per strike; call and put vega, vanna and charm are equal, so the unsigned figure is twice the call's.
  const lcsp = SIGN_SCENARIOS.find((s) => s.id === "long-calls-short-puts")!.sign;
  const d = ok(greekExposure(mk(1), "delta", lcsp));
  for (const x of d.result.byStrike) assert.ok(Math.abs(x.value - 1000 * 100) < 1e-6, `${x.strike}`);
  for (const kind of ["vega", "vanna", "charm"] as GreekKind[]) {
    const r = ok(greekExposure(mk(1), kind));
    assert.ok(Math.abs(r.callTotal - r.putTotal) < 1e-9 * Math.max(1, Math.abs(r.callTotal)), kind);
  }
  // Scaling every price by k scales every rupee exposure by k (Greeks are per unit; delta·S, vega and vanna·S, charm·S).
  for (const kind of ["delta", "vanna", "charm", "vega"] as GreekKind[]) {
    const a = ok(greekExposure(mk(1), kind)).result.total, b = ok(greekExposure(mk(10), kind)).result.total;
    assert.ok(Math.abs(b / a - 10) < 1e-6, `${kind} ${b / a}`);
    const p = ok(exposureProfile(mk(1), kind, { steps: 21 }));
    assert.ok(Math.abs(p.points[10].value - a) < 1e-9 * Math.max(1, Math.abs(a)), `${kind} profile at spot`);
  }
  // Unsigned delta exposure rises with spot (calls and puts both gain delta as spot rises).
  const pd = ok(exposureProfile(mk(1), "delta", { steps: 11 })).points;
  for (let i = 1; i < pd.length; i++) assert.ok(pd[i].value > pd[i - 1].value);
});

test("analyze mapping carries delta and vega; the app wires DEX and the Greek selector", () => {
  const c = chainFromAnalyze({ source: "broker", provenance: { source: "Dhan", exchangeTime: "2026-12-10T05:00:00Z", receivedAt: "2026-12-10T05:00:01Z" }, expiry: "2026-12-31", lotSize: 75,
    analytics: { underlying: "NIFTY", spot: 24000, rows: [{ strike: 24000, ce: { oi: 100, gamma: 0.001, iv: 0.12, greeksSource: "broker", delta: 0.51, vega: 12.3 }, pe: null }] } }, VAL);
  assert.equal(c.rows[0].ce?.delta, 0.51);
  assert.equal(c.rows[0].ce?.vega, 12.3);
  // Every kind is a B.03.9 exposure kind, documented with units and a formula.
  const kinds: ExposureKind[] = GREEK_KINDS.map((k) => k.id);
  assert.deepEqual(kinds, ["gamma", "delta", "vanna", "charm", "vega"]);
  assert.ok(GREEK_KINDS.every((k) => k.unit && k.formula));
  assert.ok(WORKSPACE_ACTIONS.includes("dex"));
  const item = TOP_MENUS.find((m) => m.id === "gamma")!.items.find((i) => i.id === "dex")!;
  assert.equal(item.status === "active" && item.action, "dex");
  assert.equal(quickStatus(QUICK_TOOLBAR.find((x) => x.id === "dex")!, new Set(), new Set(["dex"])).status, "active");
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(term, /dex: \(\) => openGreek\("delta"\)/);
  const ui = readFileSync("components/chart/pro/use-chart-gex.tsx", "utf8");
  assert.match(ui, /aria-label="Exposure Greek"/);
  assert.doesNotMatch(ui, /#22c55e|#ef4444|#16a34a|#dc2626|bullish|bearish/i);
});
