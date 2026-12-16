import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  checkPositions, MAX_EXPIRIES, positionExposure, profileComparison, scenarioTotal, strikeAggregate, termStructure, XGAMMA_INST_VERSION, type PositionLeg, type SignSensitivity,
} from "../lib/xchart-pro/gamma/institutional.ts";
import { contractGreeks } from "../lib/xchart-pro/gamma/chain.ts";
import { GREEK_KINDS, greekExposure, modelEvaluator, SIGN_SCENARIOS, type GammaChain, type GreekKind } from "../lib/xchart-pro/gamma/exposure.ts";
import { ADVANCED_STUDIES } from "../lib/xchart-pro/workspace.ts";

type Ref = {
  spot: number; r: number;
  expiries: { days: number; legs: { K: number; right: "CE" | "PE"; oi: number; sigma: number }[]; components: Record<GreekKind, { call: number; put: number }> }[];
  positions: { days: number; K: number; right: "CE" | "PE"; qty: number; exposure: Record<GreekKind, number> }[];
};
const ref = JSON.parse(readFileSync(new URL("./fixtures/xgamma-institutional-quantlib.json", import.meta.url), "utf8")) as Ref;
const KINDS = GREEK_KINDS.map((k) => k.id);
const V = Date.parse("2026-12-11T10:00:00Z") / 1000; // valuation: exactly `days` calendar days before each expiry
const expiryOf = (days: number) => new Date((V + days * 86400) * 1000).toISOString().slice(0, 10);

function chains(): GammaChain[] {
  return ref.expiries.map((e) => {
    const T = e.days / 365, rows = new Map<number, GammaChain["rows"][number]>();
    for (const l of e.legs) {
      const r = rows.get(l.K) ?? { strike: l.K, ce: null, pe: null };
      // B.42 reads the chain's gamma (the analyze route supplies a model gamma); delta, vega, vanna, charm come from IV.
      const leg = { oi: l.oi, gamma: contractGreeks({ iv: l.sigma }, l.K, l.right, ref.spot, T)!.gamma, iv: l.sigma, greeksSource: "model" as const };
      if (l.right === "CE") r.ce = leg; else r.pe = leg;
      rows.set(l.K, r);
    }
    return { underlying: "NIFTY", expiry: expiryOf(e.days), spot: ref.spot, lotSize: 75, source: "eod", provider: "test", exchange: "NSE_FNO", exchangeTime: V, receiptTime: V, valuationTime: V, rows: [...rows.values()] };
  });
}
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1, Math.abs(b));

test("term structure and position exposure agree with an independent QuantLib calculation (3 expiries, 102 contracts)", () => {
  const ts = termStructure(chains());
  assert.equal(ts.status, "ok");
  if (ts.status !== "ok") return;
  assert.equal(ts.value.version, XGAMMA_INST_VERSION);
  assert.deepEqual(ts.value.rows.map((r) => Math.round(r.days)), [3, 17, 45]);
  let worst = 0;
  for (const [i, e] of ref.expiries.entries()) for (const k of KINDS) {
    const got = ts.value.rows[i].components[k]!, want = e.components[k];
    const tol = k === "vanna" || k === "charm" ? 1e-6 : 1e-9; // vanna and charm against finite differences
    for (const side of ["call", "put"] as const) { const d = rel(got[side], want[side]); worst = Math.max(worst, d); assert.ok(d < tol, `${e.days}d ${k} ${side}: ${got[side]} vs ${want[side]}`); }
  }
  assert.ok(worst < 1e-6);
  const legs: PositionLeg[] = ref.positions.map((p) => ({ expiry: expiryOf(p.days), strike: p.K, right: p.right, qty: p.qty }));
  const rep = positionExposure(legs, chains());
  assert.equal(rep.priced, 4);
  for (const [i, p] of ref.positions.entries()) for (const k of KINDS) {
    const tol = k === "vanna" || k === "charm" ? 1e-6 : 1e-9;
    assert.ok(rel(rep.rows[i].exposure![k], p.exposure[k]) < tol, `position ${i} ${k}`);
  }
  // The short 3-day straddle has negative gamma: the sign of the user's own position is known, not assumed.
  assert.ok(rep.rows[0].exposure!.gamma < 0 && rep.rows[1].exposure!.gamma < 0 && rep.rows[2].exposure!.gamma > 0);
  for (const k of KINDS) assert.ok(rel(rep.totals[k], ref.positions.reduce((s, p) => s + p.exposure[k], 0)) < 1e-6);
});

test("every sign scenario equals the engine's signed exposure; sensitivity, roll-off and strike aggregate are consistent", () => {
  const cs = chains();
  const ts = termStructure(cs);
  assert.equal(ts.status, "ok");
  if (ts.status !== "ok") return;
  for (const k of KINDS) {
    const s: SignSensitivity = ts.value.sensitivity.find((x) => x.kind === k)!;
    for (const sc of SIGN_SCENARIOS) {
      const engine = cs.reduce((sum, c) => { const e = greekExposure(c, k, sc.sign); return sum + (e.status === "ok" ? e.value.result.total : 0); }, 0);
      const got = s.scenarios.find((x) => x.id === sc.id)!.total;
      assert.ok(rel(got, engine) < 1e-9, `${k} ${sc.id}`);
      assert.ok(rel(scenarioTotal(ts.value.aggregate[k]!, sc.sign), engine) < 1e-9);
    }
    const signed: number[] = s.scenarios.filter((x) => x.id !== "unsigned").map((x) => x.total);
    assert.deepEqual(s.range, [Math.min(...signed), Math.max(...signed)]);
    assert.equal(s.signDependent, signed.some((v) => v > 0) && signed.some((v) => v < 0));
  }
  // Gamma: every signed scenario flips call or put sign, so the gamma total's sign depends on the assumption.
  assert.equal(ts.value.sensitivity.find((x) => x.kind === "gamma")!.signDependent, true);
  // Roll-off: shares sum to 1 and the nearest expiry carries the largest share of gamma.
  const ro = ts.value.rollOff;
  assert.ok(Math.abs(ro[ro.length - 1].cumulative - 1) < 1e-12);
  assert.ok(ro[0].share > ro[1].share && ro[1].share > ro[2].share);
  // Strike aggregate: per-strike totals and per-expiry parts add up to the aggregate.
  for (const k of ["gamma", "delta"] as const) for (const sc of SIGN_SCENARIOS) {
    const agg = strikeAggregate(cs, k, sc.sign);
    const total = agg.reduce((s, a) => s + a.total, 0);
    assert.ok(rel(total, scenarioTotal(ts.value.aggregate[k]!, sc.sign)) < 1e-9);
    for (const a of agg) assert.ok(rel(Object.values(a.byExpiry).reduce((s, v) => s + v, 0), a.total) < 1e-12);
  }
  // Inputs: duplicates ignored, more than MAX_EXPIRIES skipped and listed, mixed underlyings refused.
  const many = Array.from({ length: MAX_EXPIRIES + 2 }, (_, i) => ({ ...cs[2], expiry: expiryOf(45 + 7 * i) }));
  const t2 = termStructure([...many, cs[0], cs[0]]);
  assert.ok(t2.status === "ok" && t2.value.rows.length === MAX_EXPIRIES && t2.value.skipped.length === 3);
  assert.equal(termStructure([cs[0], { ...cs[1], underlying: "BANKNIFTY" }]).status, "unavailable");
  assert.equal(termStructure([]).status, "unavailable");
  const moved = termStructure([cs[0], { ...cs[1], spot: 24300 }]);
  assert.ok(moved.status === "ok" && moved.value.notes.some((n) => /not observed at the same moment/.test(n)));
});

test("positions: unmatched contracts, missing IV, share of OI and the spot profile", () => {
  const cs = chains();
  const e3 = expiryOf(3);
  const noIv = cs.map((c) => (c.expiry === e3 ? { ...c, rows: c.rows.map((r) => (r.strike === 25000 ? { ...r, ce: { ...r.ce!, iv: null, gamma: null } } : r)) } : c));
  const legs: PositionLeg[] = [
    { expiry: e3, strike: 24000, right: "CE", qty: -750 },
    { expiry: e3, strike: 24125, right: "CE", qty: 75 },
    { expiry: "2027-06-24", strike: 24000, right: "PE", qty: 75 },
    { expiry: e3, strike: 25000, right: "CE", qty: 75 },
  ];
  const rep = positionExposure(legs, noIv);
  assert.equal(rep.priced, 1);
  assert.match(rep.rows[1].issue!, /not in the chain/);
  assert.match(rep.rows[2].issue!, /not loaded/);
  assert.match(rep.rows[3].issue!, /no IV/);
  assert.ok(rep.rows[3].oiShare! > 0, "share of OI is observed and does not need IV");
  const oi = ref.expiries[0].legs.find((l) => l.K === 24000 && l.right === "CE")!.oi;
  assert.equal(rep.rows[0].oiShare, 750 / oi);
  assert.ok(rep.notes.some((n) => /sign is known/.test(n)) && rep.notes.some((n) => /says nothing about who holds the rest/.test(n)));
  // Spot profile: at the current spot it equals the position totals and the sum of the market evaluators.
  const pr = profileComparison(legs, noIv, "gamma", { rangePct: 5, steps: 11 });
  assert.equal(pr.status, "ok");
  if (pr.status !== "ok") return;
  assert.equal(pr.value.excluded, 3);
  const mid = pr.value.points[5];
  assert.ok(Math.abs(mid.spot - ref.spot) < 1e-9);
  assert.ok(rel(mid.position, rep.totals.gamma) < 1e-9);
  const market = noIv.reduce((s, c) => { const e = modelEvaluator(c, "gamma"); return s + (e.status === "ok" ? e.value.at(ref.spot) : 0); }, 0);
  assert.ok(rel(mid.market!, market) < 1e-12);
  // A short call's gamma is most negative near its strike.
  const minAt = pr.value.points.reduce((a, b) => (b.position < a.position ? b : a));
  assert.ok(Math.abs(minAt.spot - 24000) <= 24000 * 0.011);
});

test("position input is validated strictly, and the menu entry is active", () => {
  assert.ok(checkPositions([{ expiry: "2026-12-29", strike: 24000, right: "CE", qty: -75 }]).ok);
  for (const bad of [
    {}, [{ expiry: "2026-12-29", strike: 24000, right: "CE" }], [{ expiry: "2026-12-29", strike: 24000, right: "XX", qty: 75 }],
    [{ expiry: "29-12-2026", strike: 24000, right: "CE", qty: 75 }], [{ expiry: "2026-12-29", strike: -1, right: "CE", qty: 75 }],
    [{ expiry: "2026-12-29", strike: 24000, right: "CE", qty: 0 }], [{ expiry: "2026-12-29", strike: 24000, right: "CE", qty: 1.5 }],
    [{ expiry: "2026-12-29", strike: 24000, right: "CE", qty: 75, code: "x" }], Array.from({ length: 51 }, () => ({ expiry: "2026-12-29", strike: 24000, right: "CE", qty: 75 })),
  ]) assert.equal(checkPositions(bad).ok, false, JSON.stringify(bad).slice(0, 80));
  const ts = termStructure(chains());
  assert.ok(ts.status === "ok" && ts.value.notes.some((n) => /not anyone's positions/.test(n)) && ts.value.notes.some((n) => /not bullish/.test(n)));
  const m = ADVANCED_STUDIES.find((s) => s.id === "xgamma-inst")!;
  assert.equal(m.status, "active");
});
