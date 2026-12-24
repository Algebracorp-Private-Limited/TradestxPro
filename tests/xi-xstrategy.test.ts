import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Bar } from "../lib/intelligence/market-data/data.ts";
import { STRATEGY_BY_ID } from "../lib/xchart-pro/strategy/registry.ts";
import { runStrategy } from "../lib/xchart-pro/strategy/engine.ts";
import { resolveStrategy } from "../lib/xchart-pro/strategy/spec.ts";
import { defaultRanges, evaluateStrategy, regimeRows, repaintCheck, strategyBases, strategyVersion, toStrategyBars } from "../lib/intelligence/xi/xstrategy.ts";

/** Synthetic trending-and-cycling daily bars (not market data). */
function bars(n: number, seed = 1): Bar[] {
  const out: Bar[] = [];
  let c = 100;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = c * (1 + 0.0006 + Math.sin(i / 9 + seed) * 0.012 + Math.sin(i * 1.3) * 0.004);
    out.push({ t: 1_600_000_000 + i * 86400, o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: 1000 + (i % 7) * 50 });
  }
  return out;
}
const B = bars(900);
const spec = STRATEGY_BY_ID["supertrend-trail"];

test("coverage lists all 21 programme bases, with the options bases as live evaluation and OI and futures as needing data", () => {
  const b = strategyBases();
  assert.equal(b.length, 21);
  assert.ok(b.filter((x) => x.status === "backtestable").every((x) => x.strategies.length > 0 && x.strategies.every((id) => STRATEGY_BY_ID[id])));
  for (const id of ["greeks", "spreads", "hedging"]) assert.equal(b.find((x) => x.id === id)!.status, "live-evaluation");
  for (const id of ["oi", "futures"]) assert.equal(b.find((x) => x.id === id)!.status, "needs-data");
});

test("evaluation uses the registry engine's own trades, splits them chronologically and reports benchmark and walk-forward", () => {
  const e = evaluateStrategy(spec, B, { intraday: false, benchmark: { name: "Index", bars: bars(900, 3) } });
  assert.equal(e.status, "ok");
  if (e.status !== "ok") return;
  const direct = runStrategy((resolveStrategy(spec, e.params) as { ok: true; value: Parameters<typeof runStrategy>[0] }).value, toStrategyBars(B), { intraday: false, costPct: 0.03, slippagePct: 0.02 });
  assert.equal(direct.status === "ok" && direct.trades.length, e.full.trades, "no second engine: the same trades");
  assert.equal(e.inSample.trades + e.outOfSample.trades, e.full.trades);
  assert.ok(e.walkForward && e.walkForward.combos > 1);
  assert.notEqual(e.benchmark.index?.returnPct, null);
  assert.equal(e.repaint.ok, true);
  assert.match(e.version, /^supertrend-trail@[0-9a-f]{12}$/);
});

test("versions change with parameters or costs and are stable otherwise", () => {
  const p = { ...Object.fromEntries(spec.params.map((x) => [x.key, x.default])) };
  const v = strategyVersion(spec, p, 0.03, 0.02);
  assert.equal(v, strategyVersion(spec, { ...p }, 0.03, 0.02));
  assert.notEqual(v, strategyVersion(spec, p, 0.05, 0.02));
  const k = spec.params[0].key;
  assert.notEqual(v, strategyVersion(spec, { ...p, [k]: p[k] + 1 }, 0.03, 0.02));
});

test("regimes are classified on bars before each entry: changing later bars never changes an earlier trade's regime", () => {
  const e = evaluateStrategy(spec, B, { intraday: false, walkForward: false });
  if (e.status !== "ok") throw new Error("expected ok");
  const b = toStrategyBars(B);
  const r = resolveStrategy(spec, e.params);
  const run = runStrategy((r as { ok: true; value: Parameters<typeof runStrategy>[0] }).value, b, { intraday: false });
  if (run.status !== "ok") throw new Error("expected ok");
  const t = run.trades[0];
  const tampered = { ...b, close: b.close.map((c, i) => (i >= t.entryIndex ? c * 3 : c)), high: b.high.map((h, i) => (i >= t.entryIndex ? h * 3 : h)), low: b.low.map((l, i) => (i >= t.entryIndex ? l * 3 : l)) };
  assert.deepEqual(regimeRows([t], b, 252), regimeRows([t], tampered, 252));
});

test("the repaint check catches a strategy that changes its past trades", () => {
  const b = toStrategyBars(B);
  const r = resolveStrategy(spec, {});
  const run = runStrategy((r as { ok: true; value: Parameters<typeof runStrategy>[0] }).value, b, { intraday: false });
  if (run.status !== "ok") throw new Error("expected ok");
  const fake = run.trades.map((t, i) => (i === 0 ? { ...t, exitPrice: t.exitPrice * 1.1 } : t));
  assert.equal(repaintCheck(spec, {}, b, fake, { intraday: false, costPct: 0.03, slippagePct: 0.02 }).ok, false);
});

test("the default grid stays inside each parameter's bounds; intraday-only strategies are unavailable on daily bars", () => {
  for (const r of defaultRanges(spec)) {
    const p = spec.params.find((x) => x.key === r.key)!;
    assert.ok(r.from >= p.min && r.to <= p.max && r.from < r.to);
  }
  const orb = evaluateStrategy(STRATEGY_BY_ID["opening-range-breakout"], B, { intraday: false });
  assert.equal(orb.status, "unavailable");
});

test("the workspace is owner-only, research-only, and has no order path", () => {
  const page = readFileSync("app/(terminal)/agent/xintelligence/strategy/page.tsx", "utf8"), route = readFileSync("app/api/agent/xintelligence/strategy/route.ts", "utf8");
  assert.match(page, /isAdmin\(user\)\) notFound\(\)/);
  assert.match(route, /adminHandler/);
  assert.doesNotMatch(page + route + readFileSync("lib/intelligence/xi/xstrategy.ts", "utf8"), /placeOrder|orders\/|executeOrder/);
});
