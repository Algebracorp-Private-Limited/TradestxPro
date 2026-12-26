// XA.01: the XChart Suite implementation register must match the source registries it describes. A count that
// drifts, a path that disappears, or a production claim without evidence fails here, so the register cannot go stale
// silently the way the earlier counts did.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ALL_BUILTIN_INDICATORS } from "../lib/xchart-sdk/indicators/index.ts";
import * as SDK from "../lib/xchart-sdk/index.ts";
import { CHART_INDICATORS, NEEDS_BENCHMARK } from "../lib/ta/chart-catalog.ts";
import { SIGNAL_RULES, SIGNAL_INDICATORS } from "../lib/xchart-pro/signals/registry.ts";
import { TOOL_REGISTRY, EXTENSION_TOOL_IDS } from "../lib/xchart-pro/registry.ts";
import { AUTO_TOOLS } from "../lib/xchart-pro/auto-tools.ts";
import { AUTO_DRAW_IDS } from "../lib/xchart-pro/autodraw/catalog.ts";
import { STRATEGIES } from "../lib/xchart-pro/strategy/registry.ts";
import { ORDER_FLOW_STRATEGIES } from "../lib/xchart-pro/strategy/order-flow.ts";
import { AUTO_PATTERN_TYPES, ENGINE_CANDLES, ENGINE_CHART, HARMONIC_WINDOWS } from "../lib/xchart-pro/patterns/autodraw.ts";
import { TERMINAL_CHART_TYPES } from "../lib/xchart-pro/chart-types.ts";
import { ADVANCED_STUDIES, DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { XSCRIPT_FUNCTIONS } from "../lib/xscript/xscript.ts";
import { ENGINE_MODULES } from "../lib/xchart-pro/contracts/engines.ts";

const ROOT = join(import.meta.dirname, "..");
type Engine = { id: string; paths: string[]; tests: string[]; classificationCode: string; classification: string; lifecycle: Record<string, boolean>; products: string[] };
type Product = { id: string; name: string; colour: string; owningEngines: string[]; classificationCode: string };
const reg = JSON.parse(readFileSync(join(ROOT, "docs/project/XA_IMPLEMENTATION_REGISTER.json"), "utf8")) as {
  statusClasses: string[]; counts: Record<string, { value: number; source: string }>; engines: Engine[]; products: Product[];
};

const walk = (dir: string, name: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name), name) : d.name === name ? [join(dir, d.name)] : []));

test("XA.01 register counts match the live source registries", () => {
  const live: Record<string, number> = {
    indicators: ALL_BUILTIN_INDICATORS.length,
    indicatorsInChartPicker: CHART_INDICATORS.length,
    benchmarkIndicators: NEEDS_BENCHMARK.length,
    signalRules: SIGNAL_RULES.length,
    signalIndicators: SIGNAL_INDICATORS.length,
    manualDrawingTools: Object.keys(TOOL_REGISTRY).length,
    extensionDrawingTools: EXTENSION_TOOL_IDS.length,
    drawingRailSlots: DRAWING_GROUPS.flatMap((g) => g.tools).length,
    automaticTools: AUTO_TOOLS.length,
    autoDrawItems: AUTO_DRAW_IDS.length,
    technicalStrategies: STRATEGIES.length,
    orderFlowStrategies: ORDER_FLOW_STRATEGIES.length,
    patternCatalogue: AUTO_PATTERN_TYPES.length,
    candlestickDetectors: ENGINE_CANDLES.length,
    chartPatternDetectors: ENGINE_CHART.length,
    harmonicRatioSets: Object.keys(HARMONIC_WINDOWS).length,
    chartTypes: TERMINAL_CHART_TYPES.length,
    advancedStudies: ADVANCED_STUDIES.length,
    xscriptFunctions: XSCRIPT_FUNCTIONS.reduce((n, g) => n + g.items.length, 0),
    engineModulesDeclared: ENGINE_MODULES.length,
    sdkRuntimeExports: Object.keys(SDK).length,
    apiRoutes: walk("app/api", "route.ts").length,
    migrations: readdirSync(join(ROOT, "lib/migrations")).filter((f) => /^0\d\d-.*\.ts$/.test(f)).length,
  };
  const py = readdirSync(join(ROOT, "services/quant-engine/app/api")).filter((f) => f.endsWith(".py"))
    .map((f) => readFileSync(join(ROOT, "services/quant-engine/app/api", f), "utf8").match(/@router\.(get|post)\(/g)?.length ?? 0);
  live.quantEndpoints = py.reduce((a, b) => a + b, 0);
  const sqlFiles = [join(ROOT, "lib/schema.ts"), ...readdirSync(join(ROOT, "lib/migrations")).filter((f) => f.endsWith(".ts")).map((f) => join(ROOT, "lib/migrations", f))];
  live.databaseTables = new Set(sqlFiles.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/CREATE TABLE IF NOT EXISTS ([a-z_]+)/g)].map((m) => m[1]))).size;

  assert.deepEqual(Object.keys(live).sort(), Object.keys(reg.counts).sort(), "every register count has a live check");
  for (const [k, v] of Object.entries(live)) assert.equal(reg.counts[k].value, v, `${k}: register says ${reg.counts[k].value}, source has ${v}`);
});

test("XA.01 count relationships hold (the reconciliation the audit states)", () => {
  assert.equal(CHART_INDICATORS.length + NEEDS_BENCHMARK.length, ALL_BUILTIN_INDICATORS.length, "picker = SDK minus the benchmark statistics");
  assert.equal(AUTO_PATTERN_TYPES.length, ENGINE_CANDLES.length + ENGINE_CHART.length + 8, "122 = 72 + 42 + 8 TypeScript events");
  const rail = new Set(DRAWING_GROUPS.flatMap((g) => g.tools.map((t) => t.tool)));
  for (const id of Object.keys(TOOL_REGISTRY)) assert.ok(rail.has(id), `registered tool ${id} is on the rail`);
  for (const t of AUTO_TOOLS) assert.ok(rail.has(t.id), `auto tool ${t.id} is on the rail`);
  assert.equal(rail.size, Object.keys(TOOL_REGISTRY).length + AUTO_TOOLS.length + 6, "rail = manual + automatic + cursor + 5 data-dependent placeholders");
  const xr = JSON.parse(readFileSync(join(ROOT, "docs/project/XCHART_IMPLEMENTATION_REGISTER.json"), "utf8")) as { counts: Record<string, number> };
  assert.equal(xr.counts.technicalStrategies, STRATEGIES.length + ORDER_FLOW_STRATEGIES.length);
  assert.equal(xr.counts.manualDrawingTools, Object.keys(TOOL_REGISTRY).length);
  assert.equal(xr.counts.automaticAnalyticalTools, AUTO_TOOLS.length);
});

test("XA.01 every cited path exists and every classification is one of the nine classes", () => {
  assert.equal(reg.statusClasses.length, 9);
  for (const e of reg.engines) {
    for (const p of [...e.paths, ...e.tests]) assert.ok(existsSync(join(ROOT, p)), `${e.id}: ${p} exists`);
    assert.ok(reg.statusClasses.includes(e.classification), `${e.id} class`);
    assert.equal(reg.statusClasses[Number(e.classificationCode.slice(1)) - 1], e.classification, `${e.id} code matches class`);
  }
  assert.equal(new Set(reg.engines.map((e) => e.id)).size, reg.engines.length, "engine ids unique");
});

test("XA.01 production claims need evidence; undeployed engines are not called deployed", () => {
  for (const e of reg.engines) {
    const l = e.lifecycle;
    if (l.productionVerified) assert.ok(l.deployed && e.classificationCode === "S1", `${e.id}: verified implies deployed and operational`);
    if (e.classificationCode === "S1") assert.ok(l.productionVerified, `${e.id}: operational needs a verification record`);
    if (e.classificationCode === "S6") assert.equal(l.deployed, false, `${e.id}: deployment pending is not deployed`);
  }
  const byId = Object.fromEntries(reg.engines.map((e) => [e.id, e]));
  // The facts behind the most consequential classifications.
  assert.equal(byId["ENG-QUANT"].classificationCode, "S6");
  assert.equal(byId["ENG-PAT-PY"].classificationCode, "S6", "automatic patterns run only in the undeployed quant engine");
  assert.match(readFileSync(join(ROOT, "lib/xchart-pro/pattern-markers.ts"), "utf8"), /Nothing here detects patterns/);
  assert.match(readFileSync(join(ROOT, "docs/project/QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md"), "utf8"), /not deployed/);
  const master = JSON.parse(readFileSync(join(ROOT, "docs/project/master-completion-register.json"), "utf8")) as { requirements: { id: string; status: string }[] };
  assert.equal(master.requirements.find((r) => r.id === "DATA-009")?.status, "OPERATIONAL", "ENG-DATA's verification record");
});

test("XA.01 the eleven products, their colours and owning engines", () => {
  const spec: [string, string][] = [["XPredictor", "#2563EB"], ["XWave", "#7C3AED"], ["XTrend", "#059669"], ["XForecast", "#DB2777"], ["XScript", "#4338CA"], ["XStrategy", "#16A34A"],
    ["XQuant", "#0F766E"], ["XMatrix", "#0891B2"], ["XCycle", "#9333EA"], ["XFlow", "#DC2626"], ["XRotation", "#D97706"]];
  assert.deepEqual(reg.products.map((p) => [p.name, p.colour]), spec);
  const ids = new Set(reg.engines.map((e) => e.id));
  for (const p of reg.products) {
    assert.ok(p.owningEngines.length > 0, `${p.name} has an owning engine`);
    for (const id of p.owningEngines) assert.ok(ids.has(id), `${p.name}: ${id} is a registered engine`);
    assert.ok(reg.statusClasses[Number(p.classificationCode.slice(1)) - 1]);
    assert.ok(reg.products.every((q) => q === p || q.id !== p.id));
  }
});
