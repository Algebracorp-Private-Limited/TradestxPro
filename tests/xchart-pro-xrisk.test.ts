import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PLAN, planDrawings, planFromPosition, riskPlan, ruleHistory, stopLevel, structureLevels, worstGap, type RiskPlanInput,
} from "../lib/xchart-pro/risk/xrisk.ts";
import { atrAt, pivots, type OBar } from "../lib/xchart-pro/analytics/core.ts";
import { positionOutcome, positionSizing } from "../lib/xchart-sdk/drawings/risk.ts";
import { estimateCosts } from "../lib/intelligence/risk/costs.ts";
import { BOTTOM_PANEL, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

const D0 = Date.UTC(2025, 0, 1) / 1000;
function daily(n: number, seed = 11): OBar[] {
  let s = seed, p = 100;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    const o = p; p = Math.max(5, p + (rnd() - 0.5) * 3 + Math.sin(i / 9) * 0.8);
    return { t: D0 + i * 86400, o, h: Math.max(o, p) + rnd(), l: Math.min(o, p) - rnd(), c: p, v: 1000 + Math.floor(rnd() * 800) };
  });
}
const plan = (bars: OBar[], p: Partial<RiskPlanInput> = {}, asOf = bars.length - 1) => riskPlan(bars, asOf, { ...DEFAULT_PLAN, ...p }, { intraday: false, tradeDate: "2026-01-15" });
const ok = <T extends { status: string }>(x: T) => { assert.equal(x.status, "ok", JSON.stringify(x)); return x as Extract<T, { status: "ok" }>; };

test("ATR stop, R-multiple targets and sizing reuse the shared position-sizing rules", () => {
  const bars = daily(300), last = bars.length - 1;
  const r = ok(plan(bars, { risk: { accountSize: 1_000_000, riskPercent: 1, lotSize: 5 } }));
  const atr = atrAt(bars, last, 14);
  assert.equal(r.entry, Math.round(bars[last].c * 100) / 100);
  assert.ok(Math.abs(r.stop - (bars[last].c - 2 * atr)) < 0.01);
  assert.deepEqual(r.targets.map((t) => t.r), [1, 2, 3]);
  // The sizing equals the Long/Short position drawing's sizing for the same levels.
  const z = positionSizing("long", bars[last].c, bars[last].c - 2 * atr, bars[last].c + 2 * atr, { accountSize: 1_000_000, riskPercent: 1, lotSize: 5 });
  assert.deepEqual(r.sizing, z);
  assert.equal(r.sizing.quantity % 5, 0);
  assert.ok(r.sizing.quantity * r.riskPerUnit <= 10_000 + 1e-6);
  assert.equal(r.margin.startsWith("not shown"), true);
  assert.ok(r.notes.some((n) => /not a guaranteed exit/.test(n)));
});

test("stop methods: percent, manual, swing, and invalid inputs", () => {
  const bars = daily(300), last = bars.length - 1, e = bars[last].c;
  const pctS = stopLevel(bars, last, { ...DEFAULT_PLAN, stopMethod: "percent", stopValue: 3 }, e);
  assert.ok(Math.abs(pctS.stop! - e * 0.97) < 1e-9);
  const short = stopLevel(bars, last, { ...DEFAULT_PLAN, side: "short", stopMethod: "percent", stopValue: 3 }, e);
  assert.ok(Math.abs(short.stop! - e * 1.03) < 1e-9);
  assert.equal(stopLevel(bars, last, { ...DEFAULT_PLAN, stopMethod: "manual", stopValue: e + 1 }, e).stop, null);
  assert.equal(stopLevel(bars, last, { ...DEFAULT_PLAN, stopMethod: "manual", stopValue: e - 1 }, e).stop, e - 1);
  assert.equal(stopLevel(bars, last, { ...DEFAULT_PLAN, stopMethod: "percent", stopValue: 80 }, e).stop, null);
  // Swing: the latest confirmed swing low below the entry, minus the ATR buffer.
  const sw = stopLevel(bars, last, { ...DEFAULT_PLAN, stopMethod: "swing", swingBufferAtr: 0.1 }, e);
  const lows = pivots(bars, last, 3).filter((x) => x.kind === "low" && x.price < e);
  assert.ok(lows.length > 0);
  assert.ok(Math.abs(sw.stop! - (lows[lows.length - 1].price - 0.1 * atrAt(bars, last, 14))) < 1e-9);
  const bad = plan(bars, { stopMethod: "manual", stopValue: e * 2 });
  assert.equal(bad.status, "invalid");
  assert.equal(plan(bars.slice(0, 1)).status, "unavailable");
});

test("structure targets use confirmed swings beyond the entry and fall back to R multiples", () => {
  const bars = daily(300), last = bars.length - 1;
  const r = ok(plan(bars, { targetMethod: "structure" }));
  const lv = structureLevels(bars, last, "long", r.entry, 3);
  r.targets.forEach((t, k) => {
    if (lv[k] !== undefined) assert.equal(t.price, Math.round(lv[k] * 100) / 100);
    else assert.match(t.source, /no further swing level/);
    assert.ok(t.price > r.entry);
  });
  // Entry above every swing high: all three fall back to R multiples.
  const hi = Math.max(...bars.map((b) => b.h)) + 10;
  const f = ok(plan(bars, { targetMethod: "structure", entry: hi }));
  assert.deepEqual(f.targets.map((t) => t.r), [1, 2, 3]);
  assert.ok(f.targets.every((t) => /no further swing level/.test(t.source)));
});

test("causality: the plan at bar k ignores later bars", () => {
  const bars = daily(320), k = 250;
  const a = ok(plan(bars, { stopMethod: "swing", targetMethod: "structure" }, k));
  const b = ok(plan(bars.slice(0, k + 1), { stopMethod: "swing", targetMethod: "structure" }, k));
  const strip = (x: typeof a) => ({ ...x, confirmations: x.confirmations.map((c) => c.status) });
  assert.deepEqual(strip(a), strip(b));
  // Altering a later bar does not change the plan or its history.
  const c = bars.map((x, i) => (i > k ? { ...x, h: x.h * 2, l: x.l / 2 } : x));
  assert.deepEqual(strip(ok(plan(c, { stopMethod: "swing", targetMethod: "structure" }, k))), strip(a));
});

test("rule history replays the shared outcome rule and reports counts with a Wilson interval", () => {
  const bars = daily(400), last = bars.length - 1;
  const p = { ...DEFAULT_PLAN, timeExitBars: 10 };
  const h = ruleHistory(bars, last, p, 200);
  assert.equal(h.target + h.stop + h.ambiguous + h.timeout, h.samples);
  assert.ok(h.samples > 150);
  // Recompute independently with positionOutcome.
  let target = 0, stop = 0;
  for (let i = Math.max(p.atrPeriod + p.swingBars * 2 + 1, last - 200 - 10); i <= last - 10; i++) {
    const e = bars[i].c, s = e - 2 * atrAt(bars, i, 14), t = e + (e - s);
    const o = positionOutcome("long", e, s, t, i, i + 10, i, bars.slice(i, i + 11));
    if (o.status === "target") target++; else if (o.status === "stop") stop++;
  }
  assert.equal(h.target, target);
  assert.equal(h.stop, stop);
  assert.ok(h.targetFirstCi && h.targetFirstCi[0] <= h.targetFirstPct! && h.targetFirstPct! <= h.targetFirstCi[1] && h.targetFirstCi[1] <= 100);
  assert.match(h.note, /not a probability/);
});

test("worst gap, costs and confirmations", () => {
  const bars = daily(300);
  bars[280] = { ...bars[280], o: bars[279].c * 0.9, l: Math.min(bars[280].l, bars[279].c * 0.9) };
  const g = worstGap(bars, bars.length - 1, "long");
  assert.equal(g!.at, 280);
  assert.ok(Math.abs(g!.pct - 10) < 0.01);
  const r = ok(plan(bars, { segment: "equity-delivery", risk: { accountSize: 500_000, riskPercent: 1 } }));
  const c = estimateCosts([{ segment: "equity-delivery", side: "BUY", price: r.entry, quantity: r.sizing.quantity }, { segment: "equity-delivery", side: "SELL", price: bars[bars.length - 1].c - 2 * r.atr, quantity: r.sizing.quantity }], { tradeDate: "2026-01-15" }).total;
  assert.ok(r.stopCost !== null && Math.abs(r.stopCost - c) < 0.05);
  assert.ok(r.moneyRiskWithCosts! > r.sizing.quantity * r.riskPerUnit);
  assert.ok(r.targets.every((t) => t.netMoney !== null && t.netMoney < r.sizing.quantity * Math.abs(t.price - r.entry)));
  const names = r.confirmations.map((x) => `${x.name}:${x.status}`);
  assert.ok(names.includes("Order flow:unavailable") && names.includes("Liquidity:unavailable") && names.includes("Open interest:unavailable"));
  const withOi = ok(riskPlan(bars, bars.length - 1, DEFAULT_PLAN, { intraday: false, oiCombination: "short covering" }));
  assert.equal(withOi.confirmations.find((x) => x.name === "Open interest")!.status, "confirms");
  const shortOi = ok(riskPlan(bars, bars.length - 1, { ...DEFAULT_PLAN, side: "short" }, { intraday: false, oiCombination: "short covering" }));
  assert.equal(shortOi.confirmations.find((x) => x.name === "Open interest")!.status, "does not confirm");
  // Without volume the volume confirmation is unavailable, not inferred.
  const nov = ok(plan(bars.map((b) => ({ ...b, v: 0 }))));
  assert.equal(nov.confirmations[0].status, "unavailable");
});

test("a moved position drawing recalculates the plan, and plans draw as position drawings", () => {
  const bars = daily(300);
  const q = planFromPosition({ side: "short", entry: 100, target: 94, stop: 103, risk: { quantity: 50 } })!;
  assert.deepEqual([q.side, q.entry, q.stopMethod, q.stopValue, q.rMultiples], ["short", 100, "manual", 103, [2, 3, 4]]);
  const r = ok(plan(bars, q));
  assert.equal(r.targets[0].price, 94);
  assert.equal(r.sizing.quantity, 50);
  assert.equal(planFromPosition({ side: "long", entry: 100, target: 90, stop: 95, risk: {} }), null);
  const base = ok(plan(bars));
  const specs = planDrawings(base, DEFAULT_PLAN, 86400, "xrisk-test");
  assert.equal(specs[0].type, "long-position");
  assert.equal(specs[0].id, "xrisk-test");
  assert.deepEqual(specs[0].points.map((x) => x.price), [base.entry, base.targets[0].price, base.stop]);
  assert.equal(specs[0].points[1].time, base.asOfTime + 20 * 86400);
  assert.equal(specs.length, 4);
  assert.ok(specs.slice(1).every((s) => s.type === "horizontal-ray"));
});

test("workspace exposes the risk planner without changing panel sizes", () => {
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("xrisk"));
  const item = BOTTOM_PANEL.find((x) => x.id === "risk-sim")!;
  assert.equal(item.status, "active");
  assert.equal(BOTTOM_PANEL.length, 15);
});

test("performance: a plan on 5,000 bars stays interactive", () => {
  const bars = daily(5000);
  const t = performance.now();
  for (const m of ["atr", "swing"] as const) ok(plan(bars, { stopMethod: m, targetMethod: "structure" }));
  const ms = performance.now() - t;
  assert.ok(ms < 1500, `${ms.toFixed(0)} ms`);
});

test("a manual stop's history replays the same distance as a percent of each past entry", () => {
  const bars = daily(300), e = bars[bars.length - 1].c;
  const m = ok(plan(bars, { stopMethod: "manual", stopValue: e * 0.97 }));
  const pc = ok(plan(bars, { stopMethod: "percent", stopValue: 3 }));
  assert.ok(m.history.samples > 0);
  assert.deepEqual(m.history, pc.history);
});
