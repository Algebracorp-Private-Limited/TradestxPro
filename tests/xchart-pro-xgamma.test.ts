import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chainFromAnalyze, gammaExposure, gammaProfile, SIGN_SCENARIOS, signsOf, fmtInr, type GammaChain } from "../lib/xchart-pro/gamma/exposure.ts";
import { validateExposure } from "../lib/xchart-pro/contracts/xgamma.ts";
import { greeks } from "../lib/intelligence/options/pricing.ts";
import { RISK_FREE_RATE, yearsToExpiryAt } from "../lib/options/conventions.ts";
import { QUICK_TOOLBAR, RIGHT_PANEL, TOP_MENUS, WORKSPACE_ACTIONS, quickStatus } from "../lib/xchart-pro/workspace.ts";

const VAL = Date.parse("2026-12-10T05:00:00Z") / 1000; // valuation time
const base = (rows: GammaChain["rows"], spot: number | null = 100): GammaChain => ({
  underlying: "TEST", expiry: "2026-12-31", spot, lotSize: 50, source: "eod", provider: "test", exchange: "NSE_FNO", exchangeTime: VAL - 3600, receiptTime: VAL, valuationTime: VAL, rows,
});
const leg = (oi: number | null, gamma: number | null, iv: number | null = 0.2, greeksSource: "broker" | "model" | null = "model") => ({ oi, gamma, iv, greeksSource });

test("hand-computed exposure per strike: Γ·OI·S²·1%, unsigned and every sign scenario", () => {
  const c = base([
    { strike: 95, ce: leg(1000, 0.02), pe: leg(3000, 0.03) },
    { strike: 100, ce: leg(5000, 0.05), pe: leg(4000, 0.05) },
    { strike: 105, ce: leg(2000, 0.03), pe: null },
  ]);
  const r = gammaExposure(c);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const k = 100 * 100 * 0.01; // S²·1% = 100
  // 95: (0.02·1000 + 0.03·3000)·100 = 11000; 100: (250 + 200)·100 = 45000; 105: 60·100 = 6000.
  assert.deepEqual(r.value.result.byStrike.map((x) => x.value), [110 * k, 450 * k, 60 * k]);
  assert.equal(r.value.result.total, 62000);
  assert.equal(r.value.callTotal, (20 + 250 + 60) * k);
  assert.equal(r.value.putTotal, (90 + 200) * k);
  assert.deepEqual(r.value.top.map((t) => t.strike), [100, 95, 105]);
  assert.ok(Math.abs(r.value.top[0].share - 45000 / 62000) < 1e-12);
  assert.deepEqual(validateExposure(r.value.result), []);
  assert.equal(r.value.result.source, "unsigned-aggregate");
  assert.equal(r.value.result.provenance.nature, "modelled");
  assert.equal(r.value.result.units.contractMultiplier, 1);
  // Scenarios: signs per assumption, documented, and each passes the contract check.
  const want: Record<string, [number, number]> = { unsigned: [1, 1], "short-calls-long-puts": [-1, 1], "short-all": [-1, -1], "long-calls-short-puts": [1, -1] };
  for (const s of SIGN_SCENARIOS) {
    const g = gammaExposure(c, s.sign);
    assert.equal(g.status, "ok");
    if (g.status !== "ok") continue;
    const [cs, ps] = want[s.id];
    assert.deepEqual(signsOf(s.sign), { call: cs, put: ps });
    assert.equal(g.value.result.total, cs * 330 * k + ps * 290 * k);
    assert.deepEqual(validateExposure(g.value.result), [], s.id);
    assert.equal(g.value.result.source, s.id === "unsigned" ? "unsigned-aggregate" : "signed-scenario");
    assert.doesNotMatch(g.value.result.label, /dealer|market[- ]maker|bullish|bearish/i);
  }
});

test("coverage, skipped contracts and explicit unavailability", () => {
  const c = base([
    { strike: 100, ce: leg(5000, 0.05, 0.2, "broker"), pe: leg(4000, null) },
    { strike: 105, ce: leg(0, 0.03), pe: leg(null, 0.02) },
  ]);
  const r = gammaExposure(c);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.value.coverage.oiTotal, 9000);
  assert.equal(r.value.coverage.oiWithGamma, 5000);
  assert.equal(r.value.coverage.skipped, 1);
  assert.deepEqual(r.value.coverage.greeks, { broker: 1, model: 0, unknown: 0 });
  assert.equal(r.value.result.modelInputs.ivSource, "provider");
  // Nothing is estimated: no spot, no strikes, no gamma, expired.
  assert.equal(gammaExposure(base(c.rows, null)).status, "unavailable");
  assert.equal(gammaExposure(base([])).status, "unavailable");
  assert.equal(gammaExposure(base([{ strike: 100, ce: leg(10, null), pe: null }])).status, "unavailable");
  assert.equal(gammaExposure({ ...c, expiry: "2026-12-01" }).status, "unavailable");
});

test("invariances: OI scales linearly; scaling every price by k scales exposure by k", () => {
  const T = yearsToExpiryAt("2026-12-31", new Date(VAL * 1000));
  const mk = (k: number, oiK = 1) => base([90, 95, 100, 105, 110].map((K) => {
    const g = (right: "CE" | "PE") => greeks({ model: "bsm", underlying: 100 * k, K: K * k, T, r: RISK_FREE_RATE, sigma: 0.22, q: 0, right }).gamma;
    return { strike: K * k, ce: leg(1000 * oiK, g("CE"), 0.22), pe: leg(1500 * oiK, g("PE"), 0.22) };
  }), 100 * k);
  const v = (c: GammaChain) => { const r = gammaExposure(c); assert.equal(r.status, "ok"); return r.status === "ok" ? r.value.result.total : NaN; };
  const t1 = v(mk(1));
  assert.ok(Math.abs(v(mk(1, 3)) / t1 - 3) < 1e-9);
  assert.ok(Math.abs(v(mk(10)) / t1 - 10) < 1e-6);
  // The profile at the current spot reproduces the exposure when gamma comes from the same pricer and IV.
  const p = gammaProfile(mk(1), { steps: 21, rangePct: 10 });
  assert.equal(p.status, "ok");
  if (p.status !== "ok") return;
  assert.equal(p.value.points.length, 21);
  assert.ok(Math.abs(p.value.points[10].spot - 100) < 1e-9);
  assert.ok(Math.abs(p.value.points[10].value - t1) / t1 < 1e-9, `${p.value.points[10].value} vs ${t1}`);
  // Unsigned exposure is positive everywhere; contracts without IV are counted, not guessed.
  assert.ok(p.value.points.every((x) => x.value > 0));
  const noIv = base([{ strike: 100, ce: leg(10, 0.05, null), pe: leg(10, 0.05, 0.2) }]);
  const q = gammaProfile(noIv);
  assert.equal(q.status === "ok" && q.value.excluded, 1);
});

test("analyze response mapping and display", () => {
  const c = chainFromAnalyze({
    source: "eod", provenance: { source: "nse-fo-bhavcopy", exchangeTime: "2026-12-09", receivedAt: "2026-12-10T05:00:00.000Z", missing: ["broker Greeks"] }, expiry: "2026-12-31", lotSize: 75,
    analytics: { underlying: "NIFTY", spot: 24000, rows: [{ strike: 24000, ce: { oi: 100, gamma: 0.001, iv: 0.12, greeksSource: "model" }, pe: null }] },
  }, VAL);
  assert.equal(c.exchangeTime, Date.parse("2026-12-09T10:00:00Z") / 1000);
  assert.equal(c.receiptTime, VAL);
  assert.equal(c.provider, "nse-fo-bhavcopy");
  assert.deepEqual(c.missing, ["broker Greeks"]);
  assert.equal(c.rows[0].ce?.greeksSource, "model");
  assert.equal(fmtInr(2.5e7), "₹2.50 Cr");
  assert.equal(fmtInr(-3.2e5), "−₹3.20 L");
  assert.equal(fmtInr(999), "₹999");
});

test("app wiring: GEX active from the menu, quick toolbar and panels; no directional colours", () => {
  assert.ok(WORKSPACE_ACTIONS.includes("gex"));
  const item = TOP_MENUS.find((m) => m.id === "gamma")!.items.find((i) => i.id === "gex")!;
  assert.equal(item.status === "active" && item.action, "gex");
  assert.equal(RIGHT_PANEL.find((x) => x.id === "gamma")!.status, "active");
  const q = QUICK_TOOLBAR.find((x) => x.id === "gex")!;
  assert.equal(quickStatus(q, new Set(), new Set(["gex"])).status, "active");
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  // B.43: the GEX button opens the exposure strip on gamma (DEX opens it on delta; same strip, Greek selector).
  assert.match(term, /gex: \(\) => openGreek\("gamma"\)/);
  assert.match(readFileSync("lib/xchart-pro/rail-tools.ts", "utf8"), /"liquidity", "gex", "dex"\]/);
  const ui = readFileSync("components/chart/pro/use-chart-gex.tsx", "utf8");
  assert.doesNotMatch(ui, /#22c55e|#ef4444|#16a34a|#dc2626|bullish|bearish/i);
  assert.match(ui, /not anyone&apos;s actual positions/);
  // The chain route rows now say where each Greek came from.
  assert.match(readFileSync("lib/intelligence/options/chain-analytics.ts", "utf8"), /greeksSource: m\.greeksSource/);
});
