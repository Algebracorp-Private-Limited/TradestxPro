import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gammaExposure, modelEvaluator, SIGN_SCENARIOS, type GammaChain } from "../lib/xchart-pro/gamma/exposure.ts";
import { crossings, gammaLevels, levelDrawings } from "../lib/xchart-pro/gamma/levels.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";

const VAL = Date.parse("2026-12-10T05:00:00Z") / 1000;
const chain = (rows: GammaChain["rows"], spot = 100): GammaChain => ({
  underlying: "TEST", expiry: "2026-12-31", spot, lotSize: 50, source: "eod", provider: "test", exchange: "NSE_FNO", exchangeTime: VAL - 3600, receiptTime: VAL, valuationTime: VAL, rows,
});
const leg = (oi: number, gamma: number | null, iv = 0.25) => ({ oi, gamma, iv, greeksSource: "model" as const });
const sc = (id: string) => SIGN_SCENARIOS.find((s) => s.id === id)!.sign;
const FORBIDDEN = /dealer|market[- ]maker|bullish|bearish|will (rise|fall)|buy|sell signal/i;

// Calls concentrated above spot, puts below: the classic shape with one flip between them.
const C = chain([90, 95, 100, 105, 110].map((K) => ({
  strike: K,
  ce: leg(K >= 100 ? 4000 + (K - 100) * 200 : 500, 0.04),
  pe: leg(K <= 100 ? 4000 + (100 - K) * 300 : 500, 0.04),
})));

test("crossings finds every root of a known function by grid + bisection", () => {
  const r = crossings((x) => x * x - 4, -3, 3, 25);
  assert.equal(r.length, 2);
  assert.ok(Math.abs(r[0] + 2) < 1e-8 && Math.abs(r[1] - 2) < 1e-8);
  const s = crossings(Math.sin, 0.5, 10, 50);
  assert.deepEqual(s.map((x) => +(x / Math.PI).toFixed(6)), [1, 2, 3]);
  assert.deepEqual(crossings((x) => x * x + 1, -5, 5, 41), []);
  assert.deepEqual(crossings((x) => x - 1, 0, 2, 3), [1]); // exactly on a grid point
});

test("walls: largest call and put gamma exposure strikes, independent of the sign scenario", () => {
  const g = gammaExposure(C);
  assert.equal(g.status, "ok");
  if (g.status !== "ok") return;
  const best = (xs: { strike: number; value: number }[]) => xs.reduce((b, x) => (x.value > b.value ? x : b)).strike;
  for (const s of SIGN_SCENARIOS) {
    const r = gammaLevels(C, { sign: s.sign });
    assert.equal(r.status, "ok");
    if (r.status !== "ok") continue;
    assert.equal(r.value.walls.call!.strike, best(g.value.call));
    assert.equal(r.value.walls.put!.strike, best(g.value.put));
    assert.equal(r.value.levels.callWall, r.value.walls.call!.strike);
    assert.ok(Math.abs(r.value.walls.call!.share - r.value.walls.call!.value / g.value.callTotal) < 1e-12);
    assert.ok(Math.abs(r.value.walls.call!.distancePct - ((r.value.walls.call!.strike - 100) / 100) * 100) < 1e-12);
    assert.deepEqual(r.value.walls.callOi, { strike: 110, oi: 6000 });
    assert.deepEqual(r.value.walls.putOi, { strike: 90, oi: 7000 });
  }
});

test("flip: a zero of the scenario's re-priced total, mirrored scenarios agree, unsigned and short-all have none", () => {
  const r = gammaLevels(C, { sign: sc("short-calls-long-puts") });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const f = r.value.flip.value!;
  assert.ok(f > 90 && f < 110, `${f}`);
  const ev = modelEvaluator(C, "gamma", sc("short-calls-long-puts"));
  assert.equal(ev.status, "ok");
  if (ev.status !== "ok") return;
  const scale = Math.abs(ev.value.at(90)) + Math.abs(ev.value.at(110));
  assert.ok(Math.abs(ev.value.at(f)) < 1e-9 * scale, "total is zero at the flip");
  assert.ok(Math.sign(ev.value.at(f - 0.5)) !== Math.sign(ev.value.at(f + 0.5)), "sign changes across it");
  // Puts dominate below the flip, so with the opposite side long puts the total is positive below and negative above.
  assert.ok(ev.value.at(f - 1) > 0 && ev.value.at(f + 1) < 0);
  assert.equal(r.value.regime.state, ev.value.at(100) > 0 ? "positive" : "negative");
  const m = gammaLevels(C, { sign: sc("long-calls-short-puts") });
  assert.equal(m.status, "ok");
  if (m.status !== "ok") return;
  assert.ok(Math.abs(m.value.flip.value! - f) < 1e-9);
  assert.notEqual(m.value.regime.state, r.value.regime.state);
  const u = gammaLevels(C, { sign: sc("unsigned") }), a = gammaLevels(C, { sign: sc("short-all") });
  assert.ok(u.status === "ok" && u.value.flip.value === null && u.value.regime.state === "undefined" && /sign scenario/.test(u.value.flip.reason!));
  assert.ok(a.status === "ok" && a.value.flip.value === null && a.value.regime.state === "negative" && a.value.flip.crossings.length === 0);
  // Per-scenario flips are reported for every signed scenario.
  assert.deepEqual(r.value.flip.byScenario.map((b) => b.id), ["short-calls-long-puts", "short-all", "long-calls-short-puts"]);
  assert.equal(r.value.flip.byScenario[1].flip, null);
});

test("uncertainty: the band holds the flip and the IV-shifted flips; spot inside it reads as near the flip", () => {
  const r = gammaLevels(C, { sign: sc("short-calls-long-puts"), ivShift: 0.2 });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const { band, value, ivLow, ivHigh } = r.value.flip;
  assert.ok(band && value !== null && ivLow !== null && ivHigh !== null);
  for (const x of [value!, ivLow!, ivHigh!]) assert.ok(x >= band![0] - 1e-9 && x <= band![1] + 1e-9);
  assert.ok(band![1] - band![0] > 0, "IV changes move the flip");
  // The flip is a property of the chain, not of the quoted spot: moving spot onto it keeps it and flags the regime.
  const at = gammaLevels({ ...C, spot: value! }, { sign: sc("short-calls-long-puts"), ivShift: 0.2 });
  assert.ok(at.status === "ok" && Math.abs(at.value.flip.value! - value!) < 1e-6 && at.value.regime.state === "near-flip");
  // Nothing is estimated without a chain.
  assert.equal(gammaLevels({ ...C, spot: null }, { sign: sc("short-all") }).status, "unavailable");
  assert.equal(gammaLevels({ ...C, expiry: "2026-12-01" }, { sign: sc("short-all") }).status, "unavailable");
});

test("labels, pinned drawings and app wiring stay modelled and non-directional", () => {
  for (const s of SIGN_SCENARIOS) for (const spot of [92, 100, 108]) {
    const r = gammaLevels({ ...C, spot }, { sign: s.sign });
    assert.equal(r.status, "ok");
    if (r.status !== "ok") continue;
    assert.doesNotMatch(r.value.regime.text + r.value.levels.method + (r.value.flip.reason ?? ""), FORBIDDEN);
    const d = levelDrawings(r.value, VAL, "2026-12-09");
    assert.ok(d.every((x) => x.type === "horizontal-line" && /modelled/.test(x.text ?? "") && /2026-12-09/.test(x.text ?? "")));
    assert.equal(d.length, 2 + (r.value.flip.value !== null ? 1 : 0));
  }
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(readFileSync("lib/xchart-pro/rail-tools.ts", "utf8"), /new Set\(\[\.\.\.REGISTERED_TOOL_IDS, "gamma-level"/);
  assert.match(term, /if \(id === "gamma-level"\)/);
  const ui = readFileSync("components/chart/pro/use-chart-gex.tsx", "utf8");
  assert.match(ui, /data-testid="gex-levels"/);
  assert.match(ui, /Pin levels as drawings/);
  assert.doesNotMatch(ui, /#22c55e|#ef4444|#16a34a|#dc2626|bullish|bearish/i);
  assert.ok(DRAWING_GROUPS.find((g) => g.id === "gamma-tools")!.tools.some((t) => t.tool === "gamma-level"));
});
