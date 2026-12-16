import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  checkLimits, checkLimitsInput, holdingFromPaper, normInv, portfolioRisk, quantile, XPORTFOLIO_VERSION, type DailyBar, type Holding,
} from "../lib/xchart-pro/risk/portfolio.ts";
import { ADVANCED_STUDIES, BOTTOM_PANEL, LAYOUT_PRESETS } from "../lib/xchart-pro/workspace.ts";

type Ref = {
  window: number; history: Record<string, DailyBar[]>; holdings: Holding[]; returns: number; gross: number; net: number;
  tails: Record<string, { histVar: number; histEs: number; parVar: number; parEs: number }>; sd: number; contribution: number[]; correlation: number[][]; worstDay: number;
};
const ref = JSON.parse(readFileSync(new URL("./fixtures/xportfolio-risk-reference.json", import.meta.url), "utf8")) as Ref;
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1, Math.abs(b));

test("VaR, ES, contributions and correlations reproduce the quant engine's var_es and NumPy (250 returns, long/short book)", () => {
  const r = portfolioRisk(ref.holdings, ref.history, { window: ref.window });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const v = r.value;
  assert.equal(v.version, XPORTFOLIO_VERSION);
  assert.equal(v.window.returns, ref.returns);
  assert.ok(rel(v.exposure.gross, ref.gross) < 1e-12 && rel(v.exposure.net, ref.net) < 1e-12);
  for (const t of [...v.historical, ...v.parametric]) assert.ok(t.var > 0 && t.es >= t.var, "losses are positive and ES is at least VaR");
  for (const [i, conf] of [0.95, 0.99].entries()) {
    const w = ref.tails[String(conf)];
    assert.ok(rel(v.historical[i].var, w.histVar) < 1e-9, `hist VaR ${conf}`);
    assert.ok(rel(v.historical[i].es, w.histEs) < 1e-9, `hist ES ${conf}`);
    assert.ok(rel(v.parametric[i].var, w.parVar) < 1e-9, `par VaR ${conf}`);
    assert.ok(rel(v.parametric[i].es, w.parEs) < 1e-9, `par ES ${conf}`);
    assert.ok(Math.abs(v.historical[i].varPct - w.histVar / ref.gross) < 1e-12);
  }
  assert.ok(rel(v.daily.sd, ref.sd) < 1e-9);
  v.assets.forEach((a, i) => assert.ok(Math.abs(a.contribution - ref.contribution[i]) < 1e-9, `contribution ${a.id}`));
  assert.ok(Math.abs(v.assets.reduce((s, a) => s + a.contribution, 0) - 1) < 1e-12, "Euler contributions sum to 1");
  v.correlation.matrix.forEach((row, i) => row.forEach((x, j) => assert.ok(Math.abs(x - ref.correlation[i][j]) < 1e-9)));
  assert.ok(rel(v.stress.find((s) => s.id === "worst-day")!.pnl, ref.worstDay) < 1e-12);
  // Diversification: actual sd equals the P&L sd and lies between the uncorrelated and fully correlated cases here.
  assert.ok(rel(v.diversification.actualSd, ref.sd) < 1e-9);
  assert.ok(v.diversification.actualSd <= v.diversification.allCorrelatedSd + 1e-6);
  assert.equal(v.topPairs[0].a + v.topPairs[0].b, "NSE:AAANSE:BBB", "the most correlated pair (ρ 0.6 by construction)");
  assert.ok(v.exposure.effectiveN > 1 && v.exposure.effectiveN <= 4);
});

test("helpers: NumPy-style quantile and the inverse normal", () => {
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantile([5, 1, 3], 0), 1);
  assert.ok(Math.abs(quantile([0, 10], 0.05) - 0.5) < 1e-12);
  for (const [p, z] of [[0.05, -1.6448536269514729], [0.01, -2.3263478740408408], [0.975, 1.959963984540054], [1e-6, -4.753424308822899]] as const) assert.ok(Math.abs(normInv(p) - z) < (p < 1e-3 ? 1e-9 : 1e-12), String(p)); // deep tail limited by the CDF's absolute error
  assert.throws(() => normInv(0));
});

test("exclusions, alignment and history requirements are explicit; no future data is used", () => {
  const h: Holding[] = [
    ...ref.holdings,
    { id: "OPT:AAA:2027-01-28:1000:CE", label: "AAA 1000 CE", kind: "option", qty: 500, mark: 12.5, symbol: null, source: "paper" },
    { id: "NSE:NOPX", label: "NOPX", kind: "equity", qty: 10, mark: null, symbol: "NSE:NOPX", source: "manual" },
    { id: "NSE:SHORTHIST", label: "SHORTHIST", kind: "equity", qty: 10, mark: 100, symbol: "NSE:SHORTHIST", source: "manual" },
  ];
  const hist = { ...ref.history, "NSE:SHORTHIST": ref.history["NSE:AAA"].slice(-10) };
  const r = portfolioRisk(h, hist, { window: ref.window });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const by = (id: string) => r.value.exposure.rows.find((x) => x.id === id)!;
  assert.match(by("OPT:AAA:2027-01-28:1000:CE").reason!, /non-linear/);
  assert.match(by("NSE:NOPX").reason!, /No current price/);
  assert.match(by("NSE:SHORTHIST").reason!, /Not enough daily price history/);
  assert.ok(Math.abs(r.value.exposure.excludedValue - (500 * 12.5 + 1000)) < 1e-9);
  assert.ok(rel(r.value.historical[0].var, ref.tails["0.95"].histVar) < 1e-9, "excluded positions do not change the figures");
  // Truncating history to an earlier date gives the result as of that date (no later bar is used).
  const cut = Object.fromEntries(Object.entries(ref.history).map(([k, v]) => [k, v.slice(0, 200)]));
  const a = portfolioRisk(ref.holdings, cut, { window: 100 }), full = portfolioRisk(ref.holdings, ref.history, { window: 100 });
  assert.ok(a.status === "ok" && full.status === "ok");
  if (a.status !== "ok" || full.status !== "ok") return;
  const lastCut = Math.min(...Object.values(cut).map((v) => v[v.length - 1].t));
  assert.ok(a.value.pnl.every((x) => x.d <= new Date((lastCut + 19_800) * 1000).toISOString().slice(0, 10)), "only bars up to the cut are used");
  assert.ok(a.value.window.to < full.value.window.to && a.value.window.returns === 100);
  // Too little common history, no positions, too many positions, bad window.
  const short = Object.fromEntries(Object.entries(ref.history).map(([k, v]) => [k, v.slice(0, 20)]));
  assert.equal(portfolioRisk(ref.holdings, short).status, "unavailable");
  assert.equal(portfolioRisk([], ref.history).status, "unavailable");
  assert.equal(portfolioRisk(Array.from({ length: 41 }, (_, i) => ({ ...ref.holdings[0], id: `x${i}` })), ref.history).status, "unavailable");
  assert.throws(() => portfolioRisk(ref.holdings, ref.history, { window: 10 }));
});

test("limits are reported as breaches only, paper instruments map to holdings, and the menus are active", () => {
  const r = portfolioRisk(ref.holdings, ref.history, { window: ref.window });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const v95 = r.value.historical[0].var;
  const b = checkLimits(r.value, { maxGross: ref.gross / 2, maxVar95: v95 / 0.95, maxPositionShare: 0.99, maxPairCorrelation: 0.95 });
  assert.deepEqual(b.map((x) => [x.id, x.state]), [["maxGross", "breach"], ["maxVar95", "near"]]);
  assert.deepEqual(checkLimits(r.value, {}), []);
  const stress = -r.value.stress.find((s) => s.id === "uniform-10")!.pnl;
  assert.ok(Math.abs(stress - 0.1 * ref.net) < 1e-6, "uniform stress is linear in net exposure");
  assert.ok(checkLimitsInput({ maxGross: 1e6, maxPositionShare: 0.25, maxVar95: null }).ok);
  for (const bad of [[], { maxGross: -1 }, { maxPositionShare: 1.5 }, { other: 1 }, { maxVar95: "1" }]) assert.equal(checkLimitsInput(bad).ok, false, JSON.stringify(bad));
  assert.deepEqual(holdingFromPaper({ instrument: "FUT:NIFTY:2026-12-29", qty: -75, mark: 24000 }), { id: "FUT:NIFTY:2026-12-29", label: "NIFTY 2026-12-29 FUT", kind: "future", qty: -75, mark: 24000, symbol: "NSE:NIFTY", source: "paper" });
  assert.equal(holdingFromPaper({ instrument: "OPT:RELIANCE:2026-12-29:1700:CE", qty: 500, mark: 20 })!.kind, "option");
  assert.equal(holdingFromPaper({ instrument: "NSE:TCS", qty: 0, mark: 1 }), null);
  assert.ok(r.value.notes.some((n) => /Nothing here places, changes or blocks an order/.test(n)) && r.value.notes.some((n) => /not forecasts or probabilities/.test(n)));
  assert.equal(ADVANCED_STUDIES.length, 11);
  assert.equal(BOTTOM_PANEL.find((x) => x.id === "portfolio-risk")!.status, "active");
  assert.equal(LAYOUT_PRESETS.find((x) => x.id === "portfolio-risk")!.status, "active");
});

test("journal summary counts closing paper fills and totals by instrument", async () => {
  const { journalSummary } = await import("../lib/xchart-pro/risk/portfolio.ts");
  const j = journalSummary([
    { instrument: "NSE:TCS", side: "BUY", qty: 10, price: 4000, costs: 12, realized: 0, kind: "open", d: "2026-11-02" },
    { instrument: "NSE:TCS", side: "SELL", qty: 10, price: 4100, costs: 13, realized: 987, kind: "close", d: "2026-11-09" },
    { instrument: "FUT:NIFTY:2026-12-29", side: "SELL", qty: 75, price: 24000, costs: 30, realized: 0, kind: "open", d: "2026-11-10" },
    { instrument: "FUT:NIFTY:2026-12-29", side: "BUY", qty: 75, price: 24100, costs: 30, realized: -7530, kind: "close", d: "2026-11-12" },
  ]);
  assert.deepEqual([j.fills, j.closing, j.wins, j.losses, j.realized, j.costs, j.averageWin, j.averageLoss], [4, 2, 1, 1, 987 - 7530, 85, 987, -7530]);
  assert.equal(j.byInstrument[0].instrument, "FUT:NIFTY:2026-12-29");
  assert.match(j.note, /not a hit rate, a probability or a forecast/);
  assert.equal(journalSummary([]).averageWin, null);
  assert.equal(BOTTOM_PANEL.find((x) => x.id === "journal")!.status, "active");
});
