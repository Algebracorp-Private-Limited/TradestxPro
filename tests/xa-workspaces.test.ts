// XA.04: the eleven XChart Suite workspaces. Registry wiring, completed-bar-only calculations, comparison
// staleness rules, export without raw prices, server-side plan access and SDK separation.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AUTO_TOOL_BY_ID } from "../lib/xchart-pro/auto-tools.ts";
import { SIGNAL_RULES } from "../lib/xchart-pro/signals/registry.ts";
import { STRATEGY_BY_ID } from "../lib/xchart-pro/strategy/registry.ts";
import { CHART_INDICATOR_BY_ID } from "../lib/ta/chart-catalog.ts";
import { MODULES_DELIVERED, SUITE_PRODUCTS } from "../lib/xchart-suite/products.ts";
import { suiteAccess, ACCESS_RULE_PRODUCTS } from "../lib/xchart-suite/access.ts";
import { MIN_BARS, WORKSPACES, WORKSPACE_BY_ID, WORKSPACE_ELEMENTS, alignSeries, elementsOf, exchangeOf, exportPayload, parseSummary, runAnalysis, signalHistory, toCsv, type Bar } from "../lib/xchart-suite/workspaces.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const DAY = 86400;

function series(n: number, start = 1_700_000_000, seed = 1, step = DAY): Bar[] {
  let x = seed, c = 100;
  const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    const o = c;
    c = Math.max(1, c * (1 + (rnd() - 0.5) * 0.04 + 0.03 * Math.sin(i / 9) / 9));
    return { t: start + i * step, o, h: Math.max(o, c) * (1 + rnd() * 0.01), l: Math.min(o, c) * (1 - rnd() * 0.01), c, v: 1000 + Math.round(rnd() * 500) };
  });
}

test("every product has a workspace whose tools, indicators, signals and strategies exist", () => {
  assert.deepEqual(WORKSPACES.map((w) => w.id).sort(), SUITE_PRODUCTS.map((p) => p.id).sort());
  for (const w of WORKSPACES) {
    for (const id of w.analyses) assert.ok(AUTO_TOOL_BY_ID[id], `${w.id}: tool ${id}`);
    for (const id of w.indicators) assert.ok(CHART_INDICATOR_BY_ID[id], `${w.id}: indicator ${id}`);
    for (const id of w.signals) assert.ok(SIGNAL_RULES.some((r) => r.id === id), `${w.id}: signal ${id}`);
    for (const id of w.strategies ?? []) assert.ok(STRATEGY_BY_ID[id], `${w.id}: strategy ${id}`);
    assert.ok(w.panels.length > 0, w.id);
    // Until its module engine ships, a workspace must say what is still planned.
    if (!MODULES_DELIVERED.includes(w.id)) assert.ok(w.planned.length > 0, `${w.id}: planned items`);
    assert.ok(w.analyses.length > 0 || w.panels.some((p) => p !== "analyses"), `${w.id} runs something`);
    if (w.panels.includes("compare")) assert.ok((w.compare ?? []).length >= 2, w.id);
  }
});

test("the 20 required elements are accounted for on every workspace, with honest states", () => {
  assert.equal(WORKSPACE_ELEMENTS.length, 20);
  for (const w of WORKSPACES) {
    const e = elementsOf(w);
    assert.equal(Object.keys(e).length, 20, w.id);
    for (const k of ["identity", "theme", "search", "exchange", "timeframe", "chart", "results", "explanations", "info", "source", "missing", "access", "save"] as const) assert.equal(e[k].state, "here", `${w.id}: ${k}`);
    // Alerts are created in XChart PRO, never by a second alert engine here.
    assert.notEqual(e.alerts.state, "here", w.id);
    assert.match(e.export.note ?? "", /raw prices are not exported/i);
  }
  assert.equal(elementsOf(WORKSPACE_BY_ID.xstrategy).backtest.state, "here");
});

test("analyses run only on completed bars: a forming bar never changes a result", () => {
  const bars = series(300);
  const forming = [...bars, { ...bars[bars.length - 1], t: bars[bars.length - 1].t + DAY, c: bars[bars.length - 1].c * 1.5, h: bars[bars.length - 1].c * 1.6 }];
  for (const w of WORKSPACES) for (const id of w.analyses) {
    const a = runAnalysis(id, bars, bars.length), b = runAnalysis(id, forming, bars.length);
    assert.deepEqual({ ...b, drawings: b.drawings.length }, { ...a, drawings: a.drawings.length }, `${w.id}/${id}`);
  }
  // Truncation invariance: results at bar k do not depend on bars after k.
  const k = 220, full = runAnalysis("auto-dominant-cycle", bars, k), cut = runAnalysis("auto-dominant-cycle", bars.slice(0, k), k);
  assert.deepEqual(full.rows, cut.rows);
});

test("insufficient history and unknown tools are reported, not guessed", () => {
  const a = runAnalysis("auto-trend-strength", series(MIN_BARS - 1), MIN_BARS - 1);
  assert.equal(a.status, "unavailable");
  assert.match(a.reasons.join(" "), /bars/i);
  assert.equal(runAnalysis("no-such-tool", series(200), 200).status, "unavailable");
  const ok = runAnalysis("auto-trend-strength", series(300), 300);
  assert.equal(ok.status, "ok");
  assert.ok(ok.rows.length > 0 && ok.methodology && ok.calculationVersion, "numbers come with their method and version");
  // Tools that need data the bars lack (order flow) say so.
  const of = runAnalysis("auto-orderflow-trendline", series(300), 300);
  assert.equal(of.status, "unavailable");
  assert.ok(of.reasons.length > 0);
});

test("signal history is newest first, at completed bars only, and capped", () => {
  const bars = series(400);
  const h = signalHistory(WORKSPACE_BY_ID.xtrend.signals, bars, 390, 10);
  assert.ok(h.events.length <= 10);
  for (let i = 1; i < h.events.length; i++) assert.ok(h.events[i - 1].time >= h.events[i].time);
  for (const e of h.events) assert.ok(e.time <= bars[389].t, "no signal on an excluded bar");
  assert.equal(h.perRule.length, WORKSPACE_BY_ID.xtrend.signals.length);
});

test("comparison: numbers only when every series is current and aligned on enough common bars", () => {
  const a = series(200, 1_700_000_000, 1), b = series(200, 1_700_000_000, 7);
  const ok = alignSeries([{ symbol: "NSE:A", bars: a }, { symbol: "NSE:B", bars: b }]);
  assert.equal(ok.ok, true);
  assert.equal(ok.common, 200);
  const r20 = ok.returns.find((r) => r.window === 20)!;
  assert.ok(Math.abs(r20.values[0].pct! - (a[199].c / a[179].c - 1) * 100) < 0.01, "simple return over the same dates");
  // A series that stopped updating is stale: no cross-instrument numbers.
  const stale = alignSeries([{ symbol: "NSE:A", bars: a }, { symbol: "NSE:B", bars: b.slice(0, 190) }]);
  assert.equal(stale.ok, false);
  assert.equal(stale.series[1].stale, true);
  assert.ok(stale.returns.every((r) => r.values.every((v) => v.pct === null)) || stale.returns.length === 0);
  // Unmatched dates are never paired.
  const shifted = alignSeries([{ symbol: "NSE:A", bars: a }, { symbol: "NSE:C", bars: series(200, 1_700_000_000 + DAY * 150, 3) }]);
  assert.equal(shifted.ok, false);
  assert.ok(shifted.common < MIN_BARS);
  assert.equal(alignSeries([{ symbol: "NSE:A", bars: a }, { symbol: "NSE:D", bars: [] }]).ok, false);
});

test("export carries provenance and calculated results only, never raw prices or drawings", () => {
  const bars = series(300);
  const an = WORKSPACE_BY_ID.xpredictor.analyses.map((id) => runAnalysis(id, bars, 300));
  const p = exportPayload({ product: "XPredictor", instrument: "NSE:TEST", exchange: "NSE", timeframe: "1D", source: "test", lastBarTime: bars[299].t, completedBars: 300, generatedAt: "2026-01-01T00:00:00Z" }, an, signalHistory(WORKSPACE_BY_ID.xpredictor.signals, bars, 300));
  const json = JSON.stringify(p);
  for (const k of ["instrument", "exchange", "timeframe", "source", "lastBarTime", "workspaceVersion", "suiteVersion"]) assert.ok(k in p, k);
  assert.doesNotMatch(json, /"(open|high|low|volume|bars|ohlc)"\s*:/i);
  assert.doesNotMatch(json, /"drawings"/);
  assert.ok(!json.includes(String(bars[150].c)), "no raw close of an arbitrary bar");
  const csv = toCsv(an);
  assert.match(csv.split("\n")[0], /^tool,item,key,value,state,calculation_version$/);
  assert.deepEqual(parseSummary("period: 55 bars, p: 0.015"), [{ key: "period", value: "55 bars" }, { key: "p", value: "0.015" }]);
  assert.deepEqual(parseSummary("slope: 5.481818"), [{ key: "slope", value: "5.4818" }]);
});

test("exchange and asset class come from the symbol id", () => {
  assert.deepEqual(exchangeOf("NSE:RELIANCE"), { exchange: "NSE", assetClass: "Equity" });
  assert.equal(exchangeOf("NSEIDX:NIFTY 50").assetClass, "Index");
  assert.equal(exchangeOf("NFO:NIFTY24DECFUT").assetClass, "Derivative");
  assert.equal(exchangeOf("DELTA:BTCUSD").assetClass, "Crypto");
});

test("plan access is decided on the server from existing entitlements; nothing is unlocked", () => {
  const now = new Date("2026-06-01T00:00:00Z"), future = new Date("2026-07-01T00:00:00Z"), past = new Date("2026-05-01T00:00:00Z");
  assert.deepEqual(ACCESS_RULE_PRODUCTS.sort(), ["xscript", "xstrategy"]);
  // Strategy lab: essential and plus plans do not include it, premium/ultimate and an active trial do.
  for (const plan of ["essential", "plus"]) assert.equal(suiteAccess("xstrategy", { plan, trialEndsAt: null }, now).allowed, false, plan);
  for (const plan of ["premium", "ultimate"]) assert.equal(suiteAccess("xstrategy", { plan, trialEndsAt: null }, now).allowed, true, plan);
  assert.equal(suiteAccess("xstrategy", { plan: "trial", trialEndsAt: future }, now).allowed, true);
  const expired = suiteAccess("xstrategy", { plan: "trial", trialEndsAt: past }, now);
  assert.equal(expired.allowed, false);
  assert.match(expired.allowed ? "" : expired.reason, /trial has ended/);
  // XScript: every plan except essential.
  assert.equal(suiteAccess("xscript", { plan: "essential", trialEndsAt: null }, now).allowed, false);
  assert.equal(suiteAccess("xscript", { plan: "plus", trialEndsAt: null }, now).allowed, true);
  // Unknown plans fall back to the trial rules, never to a paid plan.
  assert.equal(suiteAccess("xstrategy", { plan: "platinum", trialEndsAt: past }, now).allowed, false);
  // Products with no existing entitlement stay open on every plan until the owner decides (DEC-1).
  for (const p of SUITE_PRODUCTS.filter((x) => !ACCESS_RULE_PRODUCTS.includes(x.id))) assert.equal(suiteAccess(p.id, { plan: "essential", trialEndsAt: null }, now).allowed, true, p.id);
  // The server page checks before rendering; the client never decides access.
  const page = read("components/chart/suite/workspace-page.tsx");
  assert.match(page, /getSessionUser\(\)/);
  assert.match(page, /suiteAccess\(id,/);
  assert.match(page, /if \(!access\.allowed\)/);
  assert.doesNotMatch(read("components/chart/suite/workspace.tsx"), /suiteAccess|entitlementsFor/);
});

test("routes: one static page per product, no catch-all, unknown ids not found", () => {
  assert.equal(existsSync(join(ROOT, "app/(terminal)/charts/[product]")), false);
  for (const p of SUITE_PRODUCTS) assert.match(read(`app/(terminal)/charts/${p.id}/page.tsx`), new RegExp(`WorkspacePage id="${p.id}"`));
  assert.match(read("components/chart/suite/workspace-page.tsx"), /if \(!p\) notFound\(\)/);
});

test("one chart engine: workspaces reuse the XChart renderer, drawing engine and existing engines", () => {
  const ws = read("components/chart/suite/workspace.tsx");
  for (const re of [/from "\.\.\/price-chart"/, /useChartDrawings/, /IndicatorPicker/, /SymbolSearch/, /XScriptLab/, /runStrategy/, /useSavedCharts/]) assert.match(ws, re);
  assert.doesNotMatch(ws, /lightweight-charts|new ChartEngine|createChart\(/);
  // The next order of a strategy is recommendation-like and is not shown.
  assert.doesNotMatch(ws, /\.next\b/);
  assert.match(ws, /Historical simulation/);
});

test("SDK separation: the workspace engine has no UI, broker, AI, database or network dependency", () => {
  for (const f of ["lib/xchart-suite/workspaces.ts", "lib/xchart-suite/access.ts"]) {
    const src = read(f);
    const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    for (const i of imports) assert.doesNotMatch(i, /^(next|react)|@\/components|brokers?\/|xalgo|\/ai\/|anthropic|\bdb\b|postgres/, `${f}: ${i}`);
    assert.doesNotMatch(src, /\bfetch\(|process\.env|localStorage/, f);
  }
});
