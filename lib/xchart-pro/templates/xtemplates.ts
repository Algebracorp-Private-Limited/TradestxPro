/**
 * XTemplates (B.67): versioned workspace templates.
 *
 * A workspace template is declarative JSON. It can carry the main chart's type (with price-based chart settings),
 * its indicators with parameters, placement and style overrides, extra charts in a grid, symbol and crosshair
 * linking, the quick-toolbar arrangement and per-tool drawing style templates. It never carries market data,
 * drawings, accounts or code.
 *
 * Templates are instrument-independent: a chart that follows the main chart's instrument is stored as "$main"
 * and resolved to whatever symbol the terminal shows when the template is applied. Each part is optional:
 * a missing part means "keep what the workspace has".
 *
 * Every template is validated on load, save, import and apply. The current format is version 1. Older inputs —
 * the indicator templates and saved-chart setups that existed before B.67 — are migrated to version 1 on import.
 * A newer, unknown version is refused rather than guessed at.
 */
import { GRID_BY_ID, MAX_CELL_INDICATORS, MAX_CHARTS, TIMEFRAMES, checkIndicator, checkSetup, cleanName, type CellIndicator, type ChartSetup, type GridId } from "../chart-grid.ts";
import { cleanSettings, isPriceStyle, isTerminalStyle } from "../chart-types.ts";
import { sanitizeQuickPrefs } from "../workspace.ts";
import { sanitizeStyleTemplates, type StyleTemplates } from "../style-templates.ts";

export const TEMPLATE_FORMAT = "xchart-workspace-template";
export const TEMPLATE_VERSION = 1;
export const MAX_TEMPLATES = 30;
export const MAX_TEMPLATE_CHARS = 60_000;
export const MAX_DESCRIPTION = 300;
/** Placeholder for "the instrument shown on the main chart". */
export const MAIN = "$main";
const PLACEHOLDER = "TPL:MAIN";

export type LineDash = "solid" | "dashed" | "dotted";
export type TplStyle = { color?: string; width?: number; visible?: boolean; opacity?: number; dash?: LineDash; colors?: string[] };
export type TplFill = { visible?: boolean; color?: string; down?: string; opacity?: number };
export type TplVisibility = { minutes: boolean; hours: boolean; days: boolean; weeks: boolean; months: boolean };
/** Every user setting of a chart indicator (the ActiveIndicator fields except its runtime uid). */
export type TplIndicator = CellIndicator & {
  styles?: Record<string, TplStyle>;
  fills?: Record<string, TplFill>;
  precision?: number;
  visibility?: TplVisibility;
  scaleLabels?: boolean;
  statusValues?: boolean;
  statusInputs?: boolean;
};
export type TplCell = { symbol: string; tf: string; style: string; indicators: CellIndicator[] };
export type Link = { symbol: boolean; crosshair: boolean };

export type WorkspaceTemplate = {
  format: typeof TEMPLATE_FORMAT;
  version: 1;
  id: string;
  name: string;
  description: string;
  createdAt: number;
  main: {
    /** null = keep the current chart type. */
    style: string | null;
    /** Settings of a price-based chart type; null for time-based types or "keep". */
    typeSettings: Record<string, unknown> | null;
    /** null = keep the current timeframe. */
    tf: string | null;
    /** null = keep the current indicators. */
    indicators: TplIndicator[] | null;
  };
  /** Extra charts (the main chart is not included); null = keep the current arrangement. */
  layout: { grid: GridId; cells: TplCell[] } | null;
  /** null = keep the current linking (the part was not included when saving). */
  link: Link | null;
  quick: { order: string[]; hidden: string[] } | null;
  drawStyles: StyleTemplates | null;
};

export type CheckResult =
  | { ok: true; template: WorkspaceTemplate; migratedFrom: null | "indicator-template" | "saved-chart"; warnings: string[] }
  | { ok: false; errors: string[] };

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/;
export const validTemplateId = (x: unknown): x is string => typeof x === "string" && /^t-[a-z0-9-]{1,46}$/.test(x);
export const newTemplateId = (rand: () => number = Math.random, now = Date.now()) => `t-${now.toString(36)}-${Math.floor(rand() * 1e9).toString(36)}`;

function checkStyles(raw: unknown, where: string, errors: string[]): Record<string, TplStyle> | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw) || Object.keys(raw).length > 20) { errors.push(`${where}: styles invalid`); return undefined; }
  const out: Record<string, TplStyle> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(k) || !isRecord(v)) { errors.push(`${where}: style ${k.slice(0, 32)} invalid`); continue; }
    const s: TplStyle = {};
    if (v.color !== undefined) { if (typeof v.color === "string" && COLOR.test(v.color)) s.color = v.color; else errors.push(`${where}: colour of ${k} invalid`); }
    if (v.width !== undefined) { if (typeof v.width === "number" && v.width >= 0.5 && v.width <= 10) s.width = v.width; else errors.push(`${where}: width of ${k} invalid`); }
    if (v.opacity !== undefined) { if (typeof v.opacity === "number" && v.opacity >= 0 && v.opacity <= 1) s.opacity = v.opacity; else errors.push(`${where}: opacity of ${k} invalid`); }
    if (v.visible !== undefined) { if (typeof v.visible === "boolean") s.visible = v.visible; else errors.push(`${where}: visibility of ${k} invalid`); }
    if (v.dash !== undefined) { if (v.dash === "solid" || v.dash === "dashed" || v.dash === "dotted") s.dash = v.dash; else errors.push(`${where}: dash of ${k} invalid`); }
    if (v.colors !== undefined) {
      if (Array.isArray(v.colors) && v.colors.length <= 8 && v.colors.every((c) => typeof c === "string" && COLOR.test(c))) s.colors = [...(v.colors as string[])];
      else errors.push(`${where}: colours of ${k} invalid`);
    }
    out[k] = s;
  }
  return out;
}

function checkFills(raw: unknown, where: string, errors: string[]): Record<string, TplFill> | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw) || Object.keys(raw).length > 20) { errors.push(`${where}: fills invalid`); return undefined; }
  const out: Record<string, TplFill> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(k) || !isRecord(v)) { errors.push(`${where}: fill ${k.slice(0, 32)} invalid`); continue; }
    const f: TplFill = {};
    for (const c of ["color", "down"] as const) if (v[c] !== undefined) { if (typeof v[c] === "string" && COLOR.test(v[c] as string)) f[c] = v[c] as string; else errors.push(`${where}: fill colour of ${k} invalid`); }
    if (v.opacity !== undefined) { if (typeof v.opacity === "number" && v.opacity >= 0 && v.opacity <= 1) f.opacity = v.opacity; else errors.push(`${where}: fill opacity of ${k} invalid`); }
    if (v.visible !== undefined) { if (typeof v.visible === "boolean") f.visible = v.visible; else errors.push(`${where}: fill visibility of ${k} invalid`); }
    out[k] = f;
  }
  return out;
}
const TF_BUCKETS = ["minutes", "hours", "days", "weeks", "months"] as const;

function checkTplIndicator(raw: unknown, where: string, errors: string[]): TplIndicator | null {
  const base = checkIndicator(raw, where, errors);
  if (!base || !isRecord(raw)) return null;
  const out: TplIndicator = { ...base };
  const st = checkStyles(raw.styles, where, errors);
  if (st && Object.keys(st).length) out.styles = st;
  if (raw.precision !== undefined) {
    if (Number.isInteger(raw.precision) && (raw.precision as number) >= 0 && (raw.precision as number) <= 8) out.precision = raw.precision as number;
    else errors.push(`${where}: precision invalid`);
  }
  const fl = checkFills(raw.fills, where, errors);
  if (fl && Object.keys(fl).length) out.fills = fl;
  if (raw.visibility !== undefined) {
    const v = raw.visibility;
    if (isRecord(v) && Object.keys(v).length === 5 && TF_BUCKETS.every((b) => typeof v[b] === "boolean")) out.visibility = Object.fromEntries(TF_BUCKETS.map((b) => [b, v[b]])) as TplVisibility;
    else errors.push(`${where}: timeframe visibility invalid`);
  }
  for (const k of ["scaleLabels", "statusValues", "statusInputs"] as const) {
    if (raw[k] === undefined) continue;
    if (typeof raw[k] === "boolean") out[k] = raw[k] as boolean;
    else errors.push(`${where}: ${k} invalid`);
  }
  return out;
}

function checkV1(raw: Record<string, unknown>, tools: ReadonlySet<string>): CheckResult {
  const errors: string[] = [], warnings: string[] = [];
  if (!validTemplateId(raw.id)) errors.push("id invalid");
  const name = cleanName(raw.name);
  if (!name) errors.push("name must be 1 to 60 characters (no < or >)");
  const description = raw.description === undefined ? "" : typeof raw.description === "string" && raw.description.length <= MAX_DESCRIPTION && !/[\u0000-\u0008\u000b-\u001f\u007f<>]/.test(raw.description) ? raw.description.trim() : null;
  if (description === null) errors.push(`description must be at most ${MAX_DESCRIPTION} characters (no < or >)`);
  if (typeof raw.createdAt !== "number" || !Number.isFinite(raw.createdAt) || raw.createdAt < 0) errors.push("createdAt invalid");

  const m = raw.main;
  let main: WorkspaceTemplate["main"] = { style: null, typeSettings: null, tf: null, indicators: null };
  if (!isRecord(m)) errors.push("main must be an object");
  else {
    const style = m.style ?? null;
    if (style !== null && !isTerminalStyle(style)) errors.push("main: chart type invalid");
    const tf = m.tf ?? null;
    if (tf !== null && !(TIMEFRAMES as readonly string[]).includes(tf as string)) errors.push("main: timeframe invalid");
    let typeSettings: Record<string, unknown> | null = null;
    if (style !== null && isTerminalStyle(style) && isPriceStyle(style)) {
      if (m.typeSettings !== undefined && m.typeSettings !== null && !isRecord(m.typeSettings)) errors.push("main: chart settings must be an object");
      else {
        typeSettings = cleanSettings(style, m.typeSettings ?? undefined);
        const dropped = isRecord(m.typeSettings) ? Object.keys(m.typeSettings).filter((k) => !(k in typeSettings!)) : [];
        if (dropped.length) warnings.push(`chart settings not used by ${style}: ${dropped.join(", ")}`);
      }
    }
    let indicators: TplIndicator[] | null = null;
    if (m.indicators !== undefined && m.indicators !== null) {
      if (!Array.isArray(m.indicators) || m.indicators.length > MAX_CELL_INDICATORS) errors.push(`main: indicators must be a list of at most ${MAX_CELL_INDICATORS}`);
      else indicators = m.indicators.map((x, i) => checkTplIndicator(x, `main indicator ${i + 1}`, errors)).filter((x): x is TplIndicator => x !== null);
    }
    main = { style: (style as string | null), typeSettings, tf: (tf as string | null), indicators };
  }

  let layout: WorkspaceTemplate["layout"] = null;
  if (raw.layout !== undefined && raw.layout !== null) {
    const l = raw.layout;
    if (!isRecord(l) || !Array.isArray(l.cells)) errors.push("layout must hold a grid and a list of charts");
    else if (l.cells.length > MAX_CHARTS - 1) errors.push(`layout: at most ${MAX_CHARTS - 1} extra charts`);
    else {
      const literal = l.cells.some((c) => isRecord(c) && c.symbol === PLACEHOLDER);
      if (literal) errors.push(`layout: symbol ${PLACEHOLDER} is reserved`);
      const cells = l.cells.map((c) => (isRecord(c) && c.symbol === MAIN ? { ...c, symbol: PLACEHOLDER } : c));
      const s = checkSetup({ v: 1, grid: l.grid, cells: [{ symbol: PLACEHOLDER, tf: "1D", style: "candles", indicators: [] }, ...cells] });
      if (!s.ok) errors.push(...s.errors.map((e) => `layout: ${e.replace(/^chart (\d+)/, (_, n) => `chart ${Number(n)}`)}`));
      else if (!literal) layout = { grid: s.setup.grid, cells: s.setup.cells.slice(1).map((c) => ({ ...c, symbol: c.symbol === PLACEHOLDER ? MAIN : c.symbol })) };
    }
  }

  const lk = raw.link;
  let link: Link | null = null;
  if (lk !== undefined && lk !== null) {
    if (!isRecord(lk) || (lk.symbol !== undefined && typeof lk.symbol !== "boolean") || (lk.crosshair !== undefined && typeof lk.crosshair !== "boolean")) errors.push("link must hold true/false values");
    else link = { symbol: lk.symbol === true, crosshair: lk.crosshair === true };
  }

  let quick: WorkspaceTemplate["quick"] = null;
  if (raw.quick !== undefined && raw.quick !== null) {
    if (!isRecord(raw.quick)) errors.push("quick toolbar must be an object");
    else {
      quick = sanitizeQuickPrefs(raw.quick);
      const unknown = [...(Array.isArray(raw.quick.order) ? raw.quick.order : []), ...(Array.isArray(raw.quick.hidden) ? raw.quick.hidden : [])].filter((x) => !quick!.order.includes(x as string));
      if (unknown.length) warnings.push(`quick toolbar: ${unknown.length} unknown button(s) ignored`);
    }
  }

  let drawStyles: StyleTemplates | null = null;
  if (raw.drawStyles !== undefined && raw.drawStyles !== null) {
    if (!isRecord(raw.drawStyles)) errors.push("drawing styles must be an object");
    else {
      drawStyles = sanitizeStyleTemplates(raw.drawStyles, tools);
      const dropped = Object.keys(raw.drawStyles).length - Object.keys(drawStyles).length;
      if (dropped > 0) warnings.push(`${dropped} drawing style(s) for unknown tools or with invalid values ignored`);
    }
  }

  if (main.style === null && main.tf === null && main.indicators === null && layout === null && quick === null && drawStyles === null && link === null) errors.push("template is empty");
  if (errors.length || !name || description === null) return { ok: false, errors };
  return {
    ok: true, migratedFrom: null, warnings,
    template: { format: TEMPLATE_FORMAT, version: 1, id: raw.id as string, name, description, createdAt: raw.createdAt as number, main, layout, link, quick, drawStyles },
  };
}

/**
 * Validates (and if needed migrates) anything that claims to be a template. `tools` is the set of drawing tool ids
 * known to this build (drawing styles for other tools are dropped with a warning).
 */
export function checkTemplate(raw: unknown, tools: ReadonlySet<string> = new Set(), ctx: { now?: number; rand?: () => number } = {}): CheckResult {
  if (!isRecord(raw)) return { ok: false, errors: ["template must be an object"] };
  if (JSON.stringify(raw).length > MAX_TEMPLATE_CHARS) return { ok: false, errors: ["template too large"] };
  if (raw.format === TEMPLATE_FORMAT) {
    if (typeof raw.version !== "number") return { ok: false, errors: ["template version missing"] };
    if (raw.version > TEMPLATE_VERSION) return { ok: false, errors: [`made by a newer version of XChart (template version ${raw.version}); update the app to use it`] };
    if (raw.version !== 1) return { ok: false, errors: [`unsupported template version ${raw.version}`] };
    return checkV1(raw, tools);
  }
  const now = ctx.now ?? Date.now(), id = newTemplateId(ctx.rand, now);
  // Pre-B.67 indicator template: { name, indicators: [{ id, params }] }.
  if (typeof raw.name === "string" && Array.isArray(raw.indicators) && raw.format === undefined) {
    const r = checkV1({ id, name: raw.name, createdAt: now, main: { indicators: raw.indicators } }, tools);
    return r.ok ? { ...r, migratedFrom: "indicator-template" } : r;
  }
  // Pre-B.67 saved chart ({ name, setup }) or bare setup ({ v: 1, grid, cells }).
  const setup = isRecord(raw.setup) ? raw.setup : raw.v === 1 && Array.isArray(raw.cells) ? raw : null;
  if (setup) {
    const s = checkSetup(setup);
    if (!s.ok) return { ok: false, errors: s.errors };
    const [m, ...rest] = s.setup.cells;
    const r = checkV1({
      id, name: typeof raw.name === "string" ? raw.name : "Imported chart", createdAt: now,
      main: { style: m.style, tf: m.tf, indicators: m.indicators },
      layout: { grid: s.setup.grid, cells: rest.map((c) => ({ ...c, symbol: c.symbol === m.symbol ? MAIN : c.symbol })) },
    }, tools);
    return r.ok ? { ...r, migratedFrom: "saved-chart" } : r;
  }
  return { ok: false, errors: ["not an XChart workspace template"] };
}

export type WorkspaceState = {
  symbol: string;
  tf: string;
  style: string;
  typeSettings?: Record<string, unknown>;
  indicators: TplIndicator[];
  setup: ChartSetup;
  link: Link;
  quick: { order: string[]; hidden: string[] };
  drawStyles: StyleTemplates;
};
export type CaptureParts = { chartType: boolean; timeframe: boolean; indicators: boolean; layout: boolean; link: boolean; quick: boolean; drawStyles: boolean };
export const DEFAULT_PARTS: CaptureParts = { chartType: true, timeframe: false, indicators: true, layout: true, link: true, quick: false, drawStyles: false };

/** Builds a template from the current workspace. Charts showing the main instrument become "$main". */
export function captureTemplate(state: WorkspaceState, meta: { name: string; description?: string }, parts: CaptureParts = DEFAULT_PARTS, tools: ReadonlySet<string> = new Set(), ctx: { now?: number; rand?: () => number } = {}): CheckResult {
  const now = ctx.now ?? Date.now();
  const raw = {
    format: TEMPLATE_FORMAT, version: 1, id: newTemplateId(ctx.rand, now), name: meta.name, description: meta.description ?? "", createdAt: now,
    main: {
      style: parts.chartType ? state.style : null,
      typeSettings: parts.chartType && isTerminalStyle(state.style) && isPriceStyle(state.style) ? state.typeSettings ?? null : null,
      tf: parts.timeframe ? state.tf : null,
      indicators: parts.indicators ? state.indicators : null,
    },
    layout: parts.layout ? { grid: state.setup.grid, cells: state.setup.cells.slice(1).map((c) => ({ ...c, symbol: c.symbol === state.symbol ? MAIN : c.symbol })) } : null,
    link: parts.link ? state.link : null,
    quick: parts.quick ? state.quick : null,
    drawStyles: parts.drawStyles ? state.drawStyles : null,
  };
  return checkTemplate(raw, tools, ctx);
}

export type Applied = {
  setup: ChartSetup | null;
  style: string | null;
  typeSettings: Record<string, unknown> | null;
  tf: string;
  indicators: TplIndicator[] | null;
  link: Link;
  quick: WorkspaceTemplate["quick"];
  drawStyles: StyleTemplates | null;
  changes: string[];
};

const ilabel = (i: CellIndicator) => `${i.id}(${Object.keys(i.params).sort().map((k) => `${k}=${i.params[k]}`).join(",")})`;
/** Canonical JSON (sorted keys) so key order never counts as a difference. */
const canon = (x: unknown): string => JSON.stringify(x, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
const ifull = (i: TplIndicator) => canon(i);
function multisetDiff(a: string[], b: string[]): string[] {
  const m = new Map<string, number>();
  for (const x of b) m.set(x, (m.get(x) ?? 0) + 1);
  const out: string[] = [];
  for (const x of a) { const n = m.get(x) ?? 0; if (n > 0) m.set(x, n - 1); else out.push(x); }
  return out;
}

/**
 * Resolves a validated template against the current workspace: "$main" becomes the current symbol, kept parts
 * stay as they are, and `changes` lists what applying it would change (shown before the user confirms).
 */
export function resolveTemplate(t: WorkspaceTemplate, state: WorkspaceState): Applied {
  const tf = t.main.tf ?? state.tf;
  const style = t.main.style;
  const link = t.link ?? state.link;
  const changes: string[] = [];
  if (style !== null && style !== state.style) changes.push(`chart type ${state.style} → ${style}`);
  if (t.main.tf !== null && t.main.tf !== state.tf) changes.push(`timeframe ${state.tf} → ${t.main.tf}`);
  if (t.main.indicators) {
    const add = multisetDiff(t.main.indicators.map(ilabel), state.indicators.map(ilabel));
    const rem = multisetDiff(state.indicators.map(ilabel), t.main.indicators.map(ilabel));
    if (add.length) changes.push(`add ${add.join(", ")}`);
    if (rem.length) changes.push(`remove ${rem.join(", ")}`);
    // Same indicators and inputs, but colours, precision, placement or visibility differ.
    // Live indicators go through the same validator as templates, so defaults such as hidden: false never count.
    const live = state.indicators.map((x) => checkTplIndicator(x, "", []) ?? x);
    if (!add.length && !rem.length && multisetDiff(t.main.indicators.map(ifull), live.map(ifull)).length) changes.push("indicator styles, fills, precision, placement or visibility");
    // Same indicators and settings in another order: panes are stacked in this order, so it is a visible change.
    else if (!add.length && !rem.length && canon(t.main.indicators) !== canon(live)) changes.push("indicator order");
  }
  if (t.main.typeSettings && (style ?? state.style) === state.style && canon(t.main.typeSettings) !== canon(state.typeSettings ?? {})) changes.push(`${state.style} settings`);
  let setup: ChartSetup | null = null;
  if (t.layout) {
    const sym = (s: string) => (s === MAIN || link.symbol ? state.symbol : s);
    setup = {
      v: 1, grid: t.layout.grid,
      cells: [
        { symbol: state.symbol, tf, style: style ?? state.style, indicators: (t.main.indicators ?? state.indicators).map(({ id, params, placement, hidden }) => ({ id, params: { ...params }, ...(placement ? { placement } : {}), ...(hidden ? { hidden } : {}) })) },
        ...t.layout.cells.map((c) => ({ ...c, symbol: sym(c.symbol), indicators: c.indicators.map((x) => ({ ...x, params: { ...x.params } })) })),
      ],
    };
    const before = state.setup.cells.length, after = setup.cells.length;
    if (before !== after || state.setup.grid !== setup.grid) changes.push(`charts ${before} → ${after} (${GRID_BY_ID[setup.grid].label})`);
    else if (JSON.stringify(state.setup.cells.slice(1)) !== JSON.stringify(setup.cells.slice(1))) changes.push("extra charts replaced");
  }
  if (link.symbol !== state.link.symbol || link.crosshair !== state.link.crosshair) changes.push(`linking: symbol ${link.symbol ? "on" : "off"}, crosshair ${link.crosshair ? "on" : "off"}`);
  if (t.quick && JSON.stringify(t.quick) !== JSON.stringify(state.quick)) changes.push("quick toolbar arrangement");
  // An included drawing-style set replaces the stored one (styles added since are removed), so compare whole sets.
  if (t.drawStyles && canon(t.drawStyles) !== canon(state.drawStyles)) changes.push(`drawing default styles replaced (${Object.keys(t.drawStyles).length} tool${Object.keys(t.drawStyles).length === 1 ? "" : "s"})`);
  return { setup, style, typeSettings: t.main.typeSettings, tf, indicators: t.main.indicators, link, quick: t.quick, drawStyles: t.drawStyles, changes };
}

/**
 * Built-in linked multi-timeframe preset: the main chart plus weekly and monthly charts of the same instrument,
 * with symbol and crosshair linked. Indicators and chart type are kept. Uses only end-of-day timeframes because
 * NSE intraday bars are not stored (B.32).
 */
export const MTF_TEMPLATE: WorkspaceTemplate = {
  format: TEMPLATE_FORMAT, version: 1, id: "t-builtin-mtf", name: "Multi-timeframe (linked)",
  description: "Main chart with weekly and monthly charts of the same instrument; symbol and crosshair linked.",
  createdAt: 0,
  main: { style: null, typeSettings: null, tf: "1D", indicators: null },
  layout: {
    grid: "3l",
    cells: [
      { symbol: MAIN, tf: "1W", style: "candles", indicators: [{ id: "ema", params: { length: 20 } }] },
      { symbol: MAIN, tf: "1M", style: "candles", indicators: [{ id: "ema", params: { length: 12 } }] },
    ],
  },
  link: { symbol: true, crosshair: true },
  quick: null,
  drawStyles: null,
};

// ---------------------------------------------------------------- store
export type StoreResult = { ok: true; list: WorkspaceTemplate[] } | { ok: false; error: string };
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function addTemplate(list: WorkspaceTemplate[], t: WorkspaceTemplate, replace = false): StoreResult {
  const clash = list.find((x) => sameName(x.name, t.name) && x.id !== t.id);
  if (clash && !replace) return { ok: false, error: `A template named "${clash.name}" already exists.` };
  const rest = list.filter((x) => x.id !== t.id && !(replace && clash && x.id === clash.id));
  if (rest.length >= MAX_TEMPLATES) return { ok: false, error: `At most ${MAX_TEMPLATES} templates are kept. Delete one first.` };
  return { ok: true, list: [t, ...rest] };
}

export function renameTemplate(list: WorkspaceTemplate[], id: string, name: string, description?: string): StoreResult {
  const n = cleanName(name);
  if (!n) return { ok: false, error: "Name must be 1 to 60 characters (no < or >)." };
  if (list.some((x) => x.id !== id && sameName(x.name, n))) return { ok: false, error: `A template named "${n}" already exists.` };
  if (description !== undefined && (description.length > MAX_DESCRIPTION || /[<>]/.test(description))) return { ok: false, error: `Description must be at most ${MAX_DESCRIPTION} characters (no < or >).` };
  if (!list.some((x) => x.id === id)) return { ok: false, error: "No such template." };
  return { ok: true, list: list.map((x) => (x.id === id ? { ...x, name: n, ...(description !== undefined ? { description: description.trim() } : {}) } : x)) };
}

/** Reads the stored list; invalid entries are dropped (never repaired silently into something else). */
export function parseStore(raw: unknown, tools: ReadonlySet<string> = new Set()): WorkspaceTemplate[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkspaceTemplate[] = [];
  for (const x of raw.slice(0, MAX_TEMPLATES)) {
    const r = checkTemplate(x, tools);
    if (r.ok && r.migratedFrom === null && !out.some((y) => y.id === r.template.id)) out.push(r.template);
  }
  return out;
}

export type ExportFile = { format: "xchart-workspace-templates"; version: 1; exportedAt: number; templates: WorkspaceTemplate[] };
export const exportTemplates = (list: WorkspaceTemplate[], now = Date.now()): ExportFile => ({ format: "xchart-workspace-templates", version: 1, exportedAt: now, templates: list });

/**
 * Parses an imported file: an export file, a single template, or a pre-B.67 indicator template list / saved chart.
 * Each entry is checked on its own; imported templates get fresh ids so they never overwrite existing ones.
 */
export function parseImport(text: string, tools: ReadonlySet<string> = new Set(), ctx: { now?: number; rand?: () => number } = {}): { templates: WorkspaceTemplate[]; rejected: string[]; warnings: string[]; migrated: number } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { templates: [], rejected: ["not valid JSON"], warnings: [], migrated: 0 }; }
  const items = isRecord(raw) && raw.format === "xchart-workspace-templates" ? (Array.isArray(raw.templates) ? raw.templates : []) : Array.isArray(raw) ? raw : [raw];
  if (isRecord(raw) && raw.format === "xchart-workspace-templates" && typeof raw.version === "number" && raw.version > 1) return { templates: [], rejected: [`made by a newer version of XChart (export version ${raw.version})`], warnings: [], migrated: 0 };
  const templates: WorkspaceTemplate[] = [], rejected: string[] = [], warnings: string[] = [];
  let migrated = 0, k = 0;
  const now = ctx.now ?? Date.now();
  for (const x of items.slice(0, MAX_TEMPLATES)) {
    const r = checkTemplate(x, tools, { now, rand: ctx.rand });
    if (!r.ok) { rejected.push(`${isRecord(x) && typeof x.name === "string" ? `"${x.name.slice(0, 60)}"` : `entry ${k + 1}`}: ${r.errors[0]}`); k++; continue; }
    if (r.migratedFrom) migrated++;
    warnings.push(...r.warnings.map((w) => `"${r.template.name}": ${w}`));
    templates.push({ ...r.template, id: newTemplateId(ctx.rand, now + k) });
    k++;
  }
  if (items.length > MAX_TEMPLATES) rejected.push(`only the first ${MAX_TEMPLATES} entries were read`);
  return { templates, rejected, warnings, migrated };
}

// ---------------------------------------------------------------- crosshair sync
const TF_SECONDS: Record<string, number> = { "1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1D": 86400, "1W": 7 * 86400, "1M": 31 * 86400 };
export const tfSeconds = (tf: string) => TF_SECONDS[tf] ?? 86400;

/**
 * Last second of the period a bar starting at `t` covers. Weekly and monthly bars use calendar boundaries in UTC,
 * the same buckets `resample` (lib/ta/catalog.ts) builds them with: a monthly bar starts on the month's first
 * session, so a fixed 31-day span would run into the next month.
 */
export function periodEnd(t: number, tf: string): number {
  const d = new Date(t * 1000);
  if (tf === "1M") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000 - 1;
  if (tf === "1W") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 7) / 1000 - 1;
  return t + tfSeconds(tf) - 1;
}

/**
 * Index of the bar in `times` (ascending bar start times) that contains the moment the source crosshair points
 * at: the last bar that starts before the source bar's period ends. Null before the first bar, or when the moment
 * is after the found bar's own period (a gap or past the last bar).
 */
export function syncIndex(times: readonly number[], t: number, sourceTf: string, targetTf: string): number | null {
  if (!times.length || !Number.isFinite(t)) return null;
  const end = periodEnd(t, sourceTf);
  let lo = 0, hi = times.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (times[mid] <= end) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  if (ans < 0) return null;
  if (periodEnd(times[ans], targetTf) < t) return null;
  return ans;
}

/** One chart's crosshair position, as the bar start time under the pointer (null when the pointer left). */
export type CrossMsg = { source: number; t: number | null; tf: string };
export type CrossBus = { emit(m: CrossMsg): void; subscribe(fn: (m: CrossMsg) => void): () => void };

/**
 * Crosshair link between charts. A chart's engine reports its crosshair on every overlay redraw, including the
 * redraw caused by showing another chart's crosshair, so each source's repeated value is dropped: without that,
 * two charts would keep redrawing each other.
 */
export function createCrossBus(): CrossBus {
  const subs = new Set<(m: CrossMsg) => void>();
  const last = new Map<number, string>();
  return {
    emit(m) {
      const key = m.t === null ? "none" : `${m.t}|${m.tf}`;
      if ((last.get(m.source) ?? "none") === key) return;
      last.set(m.source, key);
      for (const fn of [...subs]) fn(m);
    },
    subscribe(fn) {
      subs.add(fn);
      return () => { subs.delete(fn); };
    },
  };
}
