import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ENGINE_MODULES, ENGINE_INTERFACES, chartTypeBlock, validateEngineControl } from "../lib/xchart-pro/contracts/engines.ts";
import { SIGNAL_RULES } from "../lib/xchart-pro/signals/registry.ts";
import { CHART_INDICATOR_BY_ID } from "../lib/ta/chart-catalog.ts";
import { TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";
import { SUITE_PRODUCTS } from "../lib/xchart-suite/products.ts";
import { WORKSPACE_BY_ID } from "../lib/xchart-suite/workspaces.ts";
import { engineLocks } from "../lib/xchart-suite/access.ts";
import {
  EMPTY_STORE, ENGINE_CONTROLS, ENGINE_CONTROL_BY_ID, MAX_ENGINE_PANES, MAX_TEMPLATES, applyTemplate, colourise, enableBlock, engineIndicators, engineTools,
  isEngineUid, panesInUse, reconcileIndicators, sanitizeStore, saveTemplate, setEngine, stateOf, withoutLocked, type EngineStore,
} from "../lib/xchart-suite/analysis-engines.ts";

const RULES = new Set(SIGNAL_RULES.map((r) => r.id));
const on = (store: EngineStore, ...ids: string[]) => ids.reduce((s, id) => setEngine(s, id, { on: true }), store);

test("ANALYSIS ENGINES is a toolbar control with its own action", () => {
  const m = TOP_MENUS.find((x) => x.id === "analysis-engines");
  assert.ok(m, "top menu entry");
  assert.equal(m!.label, "Analysis Engines");
  assert.equal(m!.status, "active");
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("analysis-engines"));
  // The chart handles the action.
  assert.match(readFileSync(new URL("../components/chart/chart-terminal.tsx", import.meta.url), "utf8"), /"analysis-engines": \(\) => setAeOpen/);
});

test("all eleven products are engines, in registry order, with their colours and routes", () => {
  assert.equal(ENGINE_CONTROLS.length, 11);
  assert.deepEqual(ENGINE_CONTROLS.map((c) => c.id), SUITE_PRODUCTS.map((p) => p.id));
  for (const c of ENGINE_CONTROLS) {
    const p = SUITE_PRODUCTS.find((x) => x.id === c.id)!;
    assert.equal(c.colour, p.colour);
    assert.equal(c.route, p.route);
    assert.deepEqual(c.tools, WORKSPACE_BY_ID[c.id].analyses, `${c.id}: same tools as the workspace`);
  }
});

test("every control passes the extended engine contract; the existing contract is unchanged", () => {
  for (const c of ENGINE_CONTROLS) assert.deepEqual(validateEngineControl(c, RULES), [], c.id);
  assert.equal(ENGINE_MODULES.length, 8);
  assert.equal(Object.keys(ENGINE_INTERFACES).length, 8);
  // Invalid controls are caught.
  const bad = { ...ENGINE_CONTROL_BY_ID.xtrend, ai: true as unknown as false, alertRules: ["nope"] };
  assert.equal(validateEngineControl(bad, RULES).length, 2);
  assert.match(validateEngineControl({ ...bad, ai: false, alertRules: [], mainOverlay: false, lowerPanel: false, opens: null, backtest: "send-to" }, RULES).join(" "), /shows nothing.*need signal rules/);
});

test("overlay and lower-panel indicators follow the indicator catalogue", () => {
  for (const c of ENGINE_CONTROLS) {
    for (const i of c.overlayIndicators) assert.equal(CHART_INDICATOR_BY_ID[i].pane, "overlay", `${c.id}:${i}`);
    for (const i of c.paneIndicators) assert.equal(CHART_INDICATOR_BY_ID[i].pane, "separate", `${c.id}:${i}`);
    assert.equal(c.ai, false);
  }
  // Existing tools are reused, not re-implemented.
  assert.equal(ENGINE_CONTROL_BY_ID.xscript.opens, "xscript-lab");
  assert.equal(ENGINE_CONTROL_BY_ID.xstrategy.opens, "strategy");
  assert.equal(ENGINE_CONTROL_BY_ID.xstrategy.backtest, "strategy-tester");
  assert.equal(ENGINE_CONTROL_BY_ID.xmatrix.opens, "compare");
  assert.equal(ENGINE_CONTROL_BY_ID.xrotation.opens, "compare");
});

test("several engines run together; panes are budgeted and shared indicators count once", () => {
  let s = on(EMPTY_STORE, "xpredictor", "xwave", "xtrend");
  assert.equal(panesInUse(s), 2); // atr + adx
  const tools = engineTools(s);
  // Two tools per engine by default; every tool can be ticked on.
  assert.equal(tools.length, 6);
  const all = setEngine(s, "xpredictor", { tools: [...ENGINE_CONTROL_BY_ID.xpredictor.tools] });
  assert.equal(engineTools(all).filter((x) => x.engine === "xpredictor").length, ENGINE_CONTROL_BY_ID.xpredictor.tools.length);
  // xquant adds 4 panes: refused with a reason, and the store is not changed by the check.
  assert.match(enableBlock(s, "xquant", 3) ?? "", /exceed 4/);
  // Without its lower panel it fits.
  s = setEngine(s, "xquant", { lower: false });
  assert.equal(enableBlock(s, "xquant", 3), null);
  // Shared indicators are drawn once.
  const shared = on(EMPTY_STORE, "xquant");
  assert.equal(panesInUse(shared), 4);
  assert.ok(panesInUse(shared) <= MAX_ENGINE_PANES);
});

test("compare engines need a free compare slot", () => {
  assert.equal(enableBlock(EMPTY_STORE, "xmatrix", 1), null);
  assert.match(enableBlock(EMPTY_STORE, "xrotation", 0) ?? "", /compare slots are in use/);
});

test("engine indicators: defaults, user parameters, no duplicates of the user's own", () => {
  const s = on(EMPTY_STORE, "xtrend", "xpredictor");
  const list = engineIndicators(s, ["ema"]);
  assert.ok(!list.some((i) => i.id === "ema"), "the user's EMA is not added again");
  for (const i of list) {
    assert.ok(isEngineUid(i.uid));
    assert.ok(Object.keys(i.params).length > 0, `${i.id} has default parameters`);
  }
  // Main overlay off: only lower-pane indicators remain; lower panel off: only overlays.
  const noOv = setEngine(s, "xtrend", { overlay: false });
  assert.ok(engineIndicators(noOv, []).filter((i) => i.engine === "xtrend").every((i) => i.placement === "separate"));
  const noLow = setEngine(s, "xtrend", { lower: false });
  assert.ok(engineIndicators(noLow, []).filter((i) => i.engine === "xtrend").every((i) => i.placement === "overlay"));
  assert.equal(engineTools(setEngine(s, "xtrend", { overlay: false })).filter((t) => t.engine === "xtrend").length, 0);
});

test("legend edits fold back: parameter changes are kept, removals leave the selection", () => {
  const s = on(EMPTY_STORE, "xtrend");
  const shown = engineIndicators(s, []);
  const adx = shown.find((i) => i.id === "adx")!;
  const edited = reconcileIndicators(s, shown, shown.map((i) => (i.id === "adx" ? { uid: i.uid, params: { ...i.params, period: 21 } } : i)));
  assert.equal(stateOf(edited, "xtrend").params.adx.period, 21);
  const removed = reconcileIndicators(s, shown, shown.filter((i) => i.uid !== adx.uid));
  assert.ok(!stateOf(removed, "xtrend").indicators.includes("adx"));
  // Nothing changed: same store object.
  assert.equal(reconcileIndicators(s, shown, shown), s);
});

test("colour, labels and drawings", () => {
  const d = colourise({ id: "x", tool: "trendline", anchors: [], style: { color: "#000000", fillColor: "#111111", showLabels: true } } as never, "#2563EB", false);
  assert.equal(d.style!.color, "#2563EB");
  assert.equal(d.style!.fillColor, "#2563EB");
  assert.equal(d.style!.showLabels, false);
  // Invalid colours are not stored.
  assert.equal(stateOf(setEngine(EMPTY_STORE, "xwave", { colour: "red" }), "xwave").colour, ENGINE_CONTROL_BY_ID.xwave.colour);
  assert.equal(stateOf(setEngine(EMPTY_STORE, "xwave", { colour: "#123456" }), "xwave").colour, "#123456");
});

test("templates save the engines that are on and apply them exactly", () => {
  let s = setEngine(on(EMPTY_STORE, "xtrend", "xcycle"), "xtrend", { colour: "#abcdef" });
  s = saveTemplate(s, " Trend + cycle ");
  assert.deepEqual(s.templates.map((t) => t.name), ["Trend + cycle"]);
  s = on(setEngine(setEngine(s, "xtrend", { on: false }), "xcycle", { on: false }), "xwave");
  s = applyTemplate(s, "Trend + cycle");
  assert.deepEqual(ENGINE_CONTROLS.filter((c) => stateOf(s, c.id).on).map((c) => c.id), ["xtrend", "xcycle"]);
  assert.equal(stateOf(s, "xtrend").colour, "#abcdef");
  for (let k = 0; k < MAX_TEMPLATES + 3; k++) s = saveTemplate(s, `t${k}`);
  assert.equal(s.templates.length, MAX_TEMPLATES);
  assert.equal(saveTemplate(s, "   "), s);
});

test("storage is repaired: unknown engines, tools and indicators dropped, pane budget re-applied", () => {
  assert.deepEqual(sanitizeStore(null), EMPTY_STORE);
  assert.deepEqual(sanitizeStore({ v: 2 }), EMPTY_STORE);
  const raw = { v: 1, engines: { nope: { on: true }, xtrend: { on: true, tools: ["auto-trend-strength", "bogus"], indicators: ["adx", "rsi"], params: { adx: { period: 21, bad: "x" }, rsi: { period: 3 } } }, xquant: { on: true }, xflow: { on: true } }, templates: [{ name: "", engines: {} }, { name: "ok", engines: { xwave: { on: true } } }, "junk"] };
  const s = sanitizeStore(raw);
  assert.deepEqual(Object.keys(s.engines).sort(), ["xflow", "xquant", "xtrend"]);
  assert.deepEqual(s.engines.xtrend.tools.filter((t) => t === "bogus"), []);
  assert.deepEqual(s.engines.xtrend.indicators, ["adx"]);
  assert.deepEqual(s.engines.xtrend.params, { adx: { period: 21 } });
  assert.ok(panesInUse(s) <= MAX_ENGINE_PANES, "a hand-edited store cannot overload the chart");
  assert.deepEqual(s.templates.map((t) => t.name), ["ok"]);
});

test("plan locks are decided on the server and only ever switch engines off", () => {
  const essential = engineLocks({ plan: "essential", trialEndsAt: null });
  assert.ok(essential.xstrategy && essential.xscript, "Essential has no strategy lab or XScript");
  assert.deepEqual(Object.keys(engineLocks({ plan: "ultimate", trialEndsAt: null })), []);
  const s = on(EMPTY_STORE, "xstrategy", "xtrend");
  const locked = withoutLocked(s, essential);
  assert.equal(stateOf(locked, "xstrategy").on, false);
  assert.equal(stateOf(locked, "xtrend").on, true);
  assert.equal(withoutLocked(on(EMPTY_STORE, "xtrend"), essential).engines.xtrend.on, true);
  // The /charts page computes locks server-side and the chart filters with them.
  assert.match(readFileSync(new URL("../app/(terminal)/charts/page.tsx", import.meta.url), "utf8"), /engineLocks\(/);
});

test("engines never draw on price-based chart types, with an explanation", () => {
  assert.equal(chartTypeBlock("candles", false), null);
  assert.match(chartTypeBlock("renko", true) ?? "", /builds its bars from price moves.*Switch to candles/);
});

test("the engines module is SDK-clean: no UI, storage, broker, AI, database or network", () => {
  const src = readFileSync(new URL("../lib/xchart-suite/analysis-engines.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /from "(react|next)|localStorage|fetch\(|brokers?\/|anthropic|openai|lib\/db|process\.env/);
  // Engine drawings are view-only and never feed the price scale.
  const hook = readFileSync(new URL("../components/chart/pro/use-analysis-engines.ts", import.meta.url), "utf8");
  assert.match(hook, /locked: true/);
  assert.match(hook, /autoDrawManager\(/);
});
