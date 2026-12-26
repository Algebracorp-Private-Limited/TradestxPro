/**
 * Analysis Engines in XChart PRO (XA.05): the eleven XChart Suite engines as chart controls. Built from the XA.04
 * workspace definitions (the same tools, indicators and signal rules), described with the EngineControlSpec contract
 * (lib/xchart-pro/contracts/engines.ts). Pure: no UI state, storage, broker, AI, database or network.
 *
 * Several engines can be on together. They share the chart's panes and compare slots, so enabling is refused (with a
 * reason) when an engine would exceed them. Drawings render through the SDK drawing engine on a view-only layer and
 * never feed the price scale, so engines do not change the chart's scaling.
 */
import { defaultParams } from "../ta/catalog.ts";
import { CHART_INDICATOR_BY_ID } from "../ta/chart-catalog.ts";
import type { EngineControlSpec } from "../xchart-pro/contracts/engines.ts";
import type { DrawingSpec } from "../xchart-sdk/drawings/types.ts";
import { SUITE_PRODUCTS, productById } from "./products.ts";
import type { SuiteProductName } from "../xchart-pro/tokens.ts";
import { WORKSPACE_BY_ID } from "./workspaces.ts";

export const ENGINES_KEY = "txp.xpro.engines.v1";
/** Lower panes the engines may add together, so the price pane keeps its height. */
export const MAX_ENGINE_PANES = 4;
export const MAX_TEMPLATES = 12;
export const DEFAULT_TOOLS = 2;
const HEX = /^#[0-9a-fA-F]{6}$/;

export type EngineControl = EngineControlSpec & {
  name: SuiteProductName;
  colour: string;
  route: string;
  tagline: string;
  tools: readonly string[];
  overlayIndicators: readonly string[];
  paneIndicators: readonly string[];
  compare: readonly string[];
};

function control(id: string): EngineControl {
  const p = productById(id)!;
  const w = WORKSPACE_BY_ID[id];
  const pane = (i: string) => CHART_INDICATOR_BY_ID[i]?.pane;
  const overlayIndicators = w.indicators.filter((i) => pane(i) === "overlay");
  const paneIndicators = w.indicators.filter((i) => pane(i) === "separate");
  const opens = w.panels.includes("xscript") ? "xscript-lab" : w.panels.includes("compare") ? "compare" : w.panels.includes("strategy") ? "strategy" : null;
  return {
    id, name: p.name, colour: p.colour, route: p.route, tagline: p.tagline,
    tools: w.analyses, overlayIndicators, paneIndicators, compare: w.compare ?? [],
    mainOverlay: w.analyses.length > 0 || overlayIndicators.length > 0,
    lowerPanel: paneIndicators.length > 0,
    alertRules: w.signals,
    backtest: w.panels.includes("strategy") ? "strategy-tester" : w.signals.length ? "send-to" : null,
    opens,
    ai: false,
  };
}

export const ENGINE_CONTROLS: readonly EngineControl[] = SUITE_PRODUCTS.map((p) => control(p.id));
export const ENGINE_CONTROL_BY_ID: Readonly<Record<string, EngineControl>> = Object.fromEntries(ENGINE_CONTROLS.map((c) => [c.id, c]));

// ---------------------------------------------------------------- per-engine state

export type EngineState = {
  on: boolean;
  colour: string;
  /** Main chart overlay (drawings and overlay indicators) shown. */
  overlay: boolean;
  /** Lower panes (separate-pane indicators) shown. */
  lower: boolean;
  /** Text labels on the engine's drawings. */
  labels: boolean;
  /** Enabled tools and indicators (subsets of the control's lists). */
  tools: string[];
  indicators: string[];
  /** Indicator parameters edited on the chart, by indicator id. */
  params: Record<string, Record<string, number>>;
};
export type EngineTemplate = { name: string; engines: Record<string, EngineState> };
export type EngineStore = { v: 1; engines: Record<string, EngineState>; templates: EngineTemplate[] };

export function defaultState(c: EngineControl): EngineState {
  // Two tools per engine are drawn at first so several engines stay readable together; the rest are one tick away.
  return { on: false, colour: c.colour, overlay: c.mainOverlay, lower: c.lowerPanel, labels: true, tools: c.tools.slice(0, DEFAULT_TOOLS), indicators: [...c.overlayIndicators, ...c.paneIndicators], params: {} };
}
export const EMPTY_STORE: EngineStore = { v: 1, engines: {}, templates: [] };

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

function cleanState(c: EngineControl, raw: unknown): EngineState {
  const d = defaultState(c);
  if (!isObj(raw)) return d;
  const pick = (v: unknown, allowed: readonly string[], fallback: readonly string[]) => (Array.isArray(v) ? allowed.filter((a) => v.includes(a)) : [...fallback]);
  const params: EngineState["params"] = {};
  if (isObj(raw.params)) {
    for (const [id, p] of Object.entries(raw.params)) {
      if (!d.indicators.includes(id) || !isObj(p)) continue;
      const clean = Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v === "number" && Number.isFinite(v))) as Record<string, number>;
      if (Object.keys(clean).length) params[id] = clean;
    }
  }
  return {
    on: raw.on === true,
    colour: typeof raw.colour === "string" && HEX.test(raw.colour) ? raw.colour : d.colour,
    overlay: c.mainOverlay && raw.overlay !== false,
    lower: c.lowerPanel && raw.lower !== false,
    labels: raw.labels !== false,
    tools: pick(raw.tools, c.tools, d.tools),
    indicators: pick(raw.indicators, d.indicators, d.indicators),
    params,
  };
}

/** Repairs anything read from storage: unknown engines, tools and indicators are dropped; budgets are re-checked. */
export function sanitizeStore(raw: unknown): EngineStore {
  if (!isObj(raw) || raw.v !== 1) return EMPTY_STORE;
  const engines: Record<string, EngineState> = {};
  const src = isObj(raw.engines) ? raw.engines : {};
  for (const c of ENGINE_CONTROLS) if (src[c.id] !== undefined) engines[c.id] = cleanState(c, src[c.id]);
  // Re-apply the pane budget in registry order so a hand-edited store cannot overload the chart.
  let panes = 0;
  for (const c of ENGINE_CONTROLS) {
    const s = engines[c.id];
    if (!s?.on) continue;
    const n = paneCount(c, s);
    if (panes + n > MAX_ENGINE_PANES) s.on = false;
    else panes += n;
  }
  const templates = Array.isArray(raw.templates)
    ? raw.templates.filter((t): t is { name: string; engines: unknown } => isObj(t) && typeof t.name === "string" && t.name.trim().length > 0)
      .slice(0, MAX_TEMPLATES).map((t) => ({ name: t.name.trim().slice(0, 40), engines: sanitizeStore({ v: 1, engines: t.engines }).engines }))
    : [];
  return { v: 1, engines, templates };
}

export const stateOf = (store: EngineStore, id: string): EngineState => store.engines[id] ?? defaultState(ENGINE_CONTROL_BY_ID[id]);

export function paneCount(c: EngineControl, s: EngineState): number {
  return s.lower ? c.paneIndicators.filter((i) => s.indicators.includes(i)).length : 0;
}

/** Lower panes used by the enabled engines (indicators shared by two engines count once). */
export function panesInUse(store: EngineStore, except?: string): number {
  const ids = new Set<string>();
  for (const c of ENGINE_CONTROLS) {
    const s = store.engines[c.id];
    if (!s?.on || c.id === except || !s.lower) continue;
    for (const i of c.paneIndicators) if (s.indicators.includes(i)) ids.add(i);
  }
  return ids.size;
}

/** Why an engine cannot be switched on with the others, or null. */
export function enableBlock(store: EngineStore, id: string, compareFree: number): string | null {
  const c = ENGINE_CONTROL_BY_ID[id];
  const s = stateOf(store, id);
  const used = panesInUse(store, id);
  const mine = new Set(s.lower ? c.paneIndicators.filter((i) => s.indicators.includes(i)) : []);
  const shared = new Set<string>();
  for (const o of ENGINE_CONTROLS) {
    const os = store.engines[o.id];
    if (o.id === id || !os?.on || !os.lower) continue;
    for (const i of o.paneIndicators) if (os.indicators.includes(i)) shared.add(i);
  }
  const extra = [...mine].filter((i) => !shared.has(i)).length;
  if (used + extra > MAX_ENGINE_PANES) return `${c.name} adds ${extra} lower pane${extra === 1 ? "" : "s"}; with the engines already on that would exceed ${MAX_ENGINE_PANES} and squeeze the price pane. Turn off another engine's lower panel, or this engine's.`;
  if (c.opens === "compare" && compareFree <= 0) return `${c.name} compares instruments on this chart, and all compare slots are in use. Remove a compared instrument first.`;
  return null;
}

export function setEngine(store: EngineStore, id: string, patch: Partial<EngineState>): EngineStore {
  const c = ENGINE_CONTROL_BY_ID[id];
  if (!c) return store;
  return { ...store, engines: { ...store.engines, [id]: cleanState(c, { ...stateOf(store, id), ...patch }) } };
}

export function saveTemplate(store: EngineStore, name: string): EngineStore {
  const n = name.trim().slice(0, 40);
  if (!n) return store;
  const engines = Object.fromEntries(Object.entries(store.engines).filter(([, s]) => s.on));
  return { ...store, templates: [{ name: n, engines }, ...store.templates.filter((t) => t.name !== n)].slice(0, MAX_TEMPLATES) };
}

/** Applies a template: its engines switch on with their settings, the others switch off. Budgets are re-checked. */
export function applyTemplate(store: EngineStore, name: string): EngineStore {
  const t = store.templates.find((x) => x.name === name);
  if (!t) return store;
  const engines: Record<string, EngineState> = {};
  for (const [id, s] of Object.entries(store.engines)) engines[id] = { ...s, on: false };
  for (const [id, s] of Object.entries(t.engines)) engines[id] = { ...s, on: true };
  return sanitizeStore({ ...store, engines });
}

/** Plan locks (decided on the server, lib/xchart-suite/access.ts engineLocks) switch engines off; nothing unlocks. */
export function withoutLocked(store: EngineStore, locks: Readonly<Record<string, string>>): EngineStore {
  if (!Object.keys(locks).some((id) => store.engines[id]?.on)) return store;
  const engines = { ...store.engines };
  for (const id of Object.keys(locks)) if (engines[id]) engines[id] = { ...engines[id], on: false };
  return { ...store, engines };
}

// ---------------------------------------------------------------- what the chart draws

/** Engine-owned indicator uids start with this; the user's own indicators never do. */
export const ENGINE_UID = "eng~";
export const engineUid = (engine: string, indicator: string) => `${ENGINE_UID}${engine}~${indicator}`;
export const isEngineUid = (uid: string) => uid.startsWith(ENGINE_UID);

export type EngineIndicator = { uid: string; id: string; engine: string; params: Record<string, number>; placement: "overlay" | "separate" };

/**
 * Indicators the enabled engines put on the chart. Indicators the user already has (same id) are not added twice,
 * and an indicator shared by two engines is drawn once, owned by the first.
 */
export function engineIndicators(store: EngineStore, userIndicatorIds: readonly string[]): EngineIndicator[] {
  const seen = new Set(userIndicatorIds);
  const out: EngineIndicator[] = [];
  for (const c of ENGINE_CONTROLS) {
    const s = store.engines[c.id];
    if (!s?.on) continue;
    const want = [...(s.overlay ? c.overlayIndicators : []), ...(s.lower ? c.paneIndicators : [])].filter((i) => s.indicators.includes(i));
    for (const id of want) {
      if (seen.has(id)) continue;
      seen.add(id);
      const def = CHART_INDICATOR_BY_ID[id];
      out.push({ uid: engineUid(c.id, id), id, engine: c.id, params: { ...defaultParams(def), ...(s.params[id] ?? {}) }, placement: def.pane });
    }
  }
  return out;
}

/**
 * Folds a chart edit back into the store: inputs edited from an engine indicator's legend gear are kept as that
 * engine's parameters, and an engine indicator removed from the legend leaves the engine's selection.
 */
export function reconcileIndicators(store: EngineStore, shown: readonly EngineIndicator[], next: readonly { uid: string; params: Record<string, number> }[]): EngineStore {
  let out = store;
  const byUid = new Map(next.filter((n) => isEngineUid(n.uid)).map((n) => [n.uid, n]));
  for (const e of shown) {
    const s = stateOf(out, e.engine);
    const n = byUid.get(e.uid);
    if (!n) out = setEngine(out, e.engine, { indicators: s.indicators.filter((i) => i !== e.id) });
    else if (JSON.stringify(n.params) !== JSON.stringify(e.params)) out = setEngine(out, e.engine, { params: { ...s.params, [e.id]: n.params } });
  }
  return out;
}

/** Tools the enabled engines run for the main overlay, with the engine that owns each. */
export function engineTools(store: EngineStore): { engine: string; tool: string; colour: string; labels: boolean }[] {
  const out: { engine: string; tool: string; colour: string; labels: boolean }[] = [];
  for (const c of ENGINE_CONTROLS) {
    const s = store.engines[c.id];
    if (!s?.on || !s.overlay) continue;
    for (const t of c.tools) if (s.tools.includes(t)) out.push({ engine: c.id, tool: t, colour: s.colour, labels: s.labels });
  }
  return out;
}

/** Recolours an engine's drawings in its colour (fills keep their own transparency). */
export function colourise(spec: DrawingSpec, colour: string, labels: boolean): DrawingSpec {
  const st = spec.style ?? {};
  const style = { ...st, color: colour, ...(st.fillColor ? { fillColor: colour } : {}), ...(st.textColor ? { textColor: colour } : {}) };
  return { ...spec, style: labels ? style : { ...style, showLabels: false, priceLabels: false, percentLabels: false } };
}
