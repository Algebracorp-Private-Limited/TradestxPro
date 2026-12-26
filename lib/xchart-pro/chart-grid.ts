/**
 * Multi-chart layouts and named saved charts (added with Phase 4.1B B.31 at the owner's request; the full XTemplates
 * workspace manager stays B.67).
 *
 * A "setup" is up to MAX_CHARTS charts in a grid. Charts can sit side by side (columns) or stacked (rows), or in the
 * three- and four-chart grids. Cell 0 is the main chart of the terminal (drawings, studies, panels); the other cells
 * are independent charts with their own symbol, timeframe, style and indicators. Every chart, and every indicator
 * pane inside it, has its own log/auto price scale.
 *
 * Saved charts are plain declarative JSON validated here on every read and write. They hold symbols, timeframes,
 * styles and indicator parameters chosen by the user: no market data, no drawings (those sync separately, B.16), no
 * code.
 */
import { isTerminalStyle } from "./chart-types.ts";
import { CHART_INDICATOR_BY_ID } from "../ta/chart-catalog.ts";

export const MAX_CHARTS = 4;
export const MAX_SAVED_CHARTS = 50;
export const MAX_SETUP_BYTES = 40_000;
export const MAX_CELL_INDICATORS = 30;
export const SAVED_PREFIX = "c-";
export const TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M"] as const;

export type GridId = "1" | "2h" | "2v" | "3l" | "3t" | "4";
export type GridDef = { id: GridId; label: string; count: number; cols: number; rows: number; spans: { col: string; row: string }[] };

/** "Side by side" puts charts in columns (a vertical divider); "Stacked" puts them in rows (a horizontal divider). */
export const GRIDS: GridDef[] = [
  { id: "1", label: "Single chart", count: 1, cols: 1, rows: 1, spans: [{ col: "1", row: "1" }] },
  { id: "2h", label: "Two side by side", count: 2, cols: 2, rows: 1, spans: [{ col: "1", row: "1" }, { col: "2", row: "1" }] },
  { id: "2v", label: "Two stacked", count: 2, cols: 1, rows: 2, spans: [{ col: "1", row: "1" }, { col: "1", row: "2" }] },
  { id: "3l", label: "One left, two stacked right", count: 3, cols: 2, rows: 2, spans: [{ col: "1", row: "1 / span 2" }, { col: "2", row: "1" }, { col: "2", row: "2" }] },
  { id: "3t", label: "One top, two side by side below", count: 3, cols: 2, rows: 2, spans: [{ col: "1 / span 2", row: "1" }, { col: "1", row: "2" }, { col: "2", row: "2" }] },
  { id: "4", label: "Four (2 × 2)", count: 4, cols: 2, rows: 2, spans: [{ col: "1", row: "1" }, { col: "2", row: "1" }, { col: "1", row: "2" }, { col: "2", row: "2" }] },
];
export const GRID_BY_ID = Object.fromEntries(GRIDS.map((g) => [g.id, g])) as Record<GridId, GridDef>;

export type CellIndicator = { id: string; params: Record<string, number>; placement?: "overlay" | "separate"; hidden?: boolean };
export type ChartCellConfig = { symbol: string; tf: string; style: string; indicators: CellIndicator[] };
export type ChartSetup = { v: 1; grid: GridId; cells: ChartCellConfig[] };
export type SavedChart = { id: string; name: string; setup: ChartSetup; modifiedAt: number };

export const gridsFor = (count: number) => GRIDS.filter((g) => g.count === count);

/** Grid for `count` charts that keeps the current orientation where it can. */
export function gridFor(count: number, prev?: GridId): GridId {
  const n = Math.max(1, Math.min(MAX_CHARTS, count));
  if (prev && GRID_BY_ID[prev]?.count === n) return prev;
  if (n === 2) return prev === "3t" ? "2v" : "2h";
  if (n === 3) return prev === "2v" ? "3t" : "3l";
  return n === 1 ? "1" : "4";
}

/** CSS grid placement of chart `i`. */
export function cellPlacement(grid: GridId, i: number): { gridColumn: string; gridRow: string } {
  const s = GRID_BY_ID[grid]?.spans[i] ?? { col: "auto", row: "auto" };
  return { gridColumn: s.col, gridRow: s.row };
}

export function gridTemplate(grid: GridId): { gridTemplateColumns: string; gridTemplateRows: string } {
  const g = GRID_BY_ID[grid] ?? GRID_BY_ID["1"];
  return { gridTemplateColumns: `repeat(${g.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${g.rows}, minmax(0, 1fr))` };
}

export type GridResult = { ok: true; setup: ChartSetup } | { ok: false; error: string };

/** Adds a chart (a copy of `cell`, normally the main chart's symbol and timeframe). */
export function addChart(setup: ChartSetup, cell: ChartCellConfig): GridResult {
  if (setup.cells.length >= MAX_CHARTS) return { ok: false, error: `At most ${MAX_CHARTS} charts in one layout` };
  const cells = [...setup.cells, { ...cell, indicators: cell.indicators.map((x) => ({ ...x, params: { ...x.params } })) }];
  return { ok: true, setup: { ...setup, cells, grid: gridFor(cells.length, setup.grid) } };
}

/** Removes chart `index`. Removing the main chart promotes the next one to main; the last chart cannot be removed. */
export function removeChart(setup: ChartSetup, index: number): GridResult {
  if (setup.cells.length <= 1) return { ok: false, error: "The last chart cannot be removed" };
  if (!Number.isInteger(index) || index < 0 || index >= setup.cells.length) return { ok: false, error: "No such chart" };
  const cells = setup.cells.filter((_, i) => i !== index);
  return { ok: true, setup: { ...setup, cells, grid: gridFor(cells.length, setup.grid) } };
}

/** Changes the grid; only grids for the current number of charts are allowed. */
export function setGrid(setup: ChartSetup, grid: GridId): GridResult {
  if (GRID_BY_ID[grid]?.count !== setup.cells.length) return { ok: false, error: "That layout needs a different number of charts" };
  return { ok: true, setup: { ...setup, grid } };
}

export const SYMBOL_RE = /^[A-Za-z0-9_]{1,16}(:[A-Za-z0-9 &._\-]{1,48})?$/;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function checkIndicator(raw: unknown, where: string, errors: string[]): CellIndicator | null {
  if (!isRecord(raw)) { errors.push(`${where}: not an object`); return null; }
  if (typeof raw.id !== "string" || !CHART_INDICATOR_BY_ID[raw.id]) { errors.push(`${where}: unknown indicator`); return null; }
  const params: Record<string, number> = {};
  if (raw.params !== undefined) {
    if (!isRecord(raw.params)) { errors.push(`${where}: params must be an object`); return null; }
    const keys = Object.keys(raw.params);
    if (keys.length > 20) { errors.push(`${where}: too many params`); return null; }
    for (const k of keys) {
      const v = raw.params[k];
      if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(k) || typeof v !== "number" || !Number.isFinite(v)) { errors.push(`${where}: param ${k.slice(0, 32)} invalid`); return null; }
      params[k] = v;
    }
  }
  const out: CellIndicator = { id: raw.id, params };
  if (raw.placement === "overlay" || raw.placement === "separate") out.placement = raw.placement;
  if (raw.hidden === true) out.hidden = true;
  return out;
}

/** Strict validation of a setup. Unknown keys are dropped; invalid values are errors, never silently replaced. */
export function checkSetup(raw: unknown): { ok: true; setup: ChartSetup } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isRecord(raw)) return { ok: false, errors: ["setup must be an object"] };
  if (raw.v !== 1) errors.push("unsupported setup version");
  const grid = raw.grid as GridId;
  if (!GRID_BY_ID[grid]) errors.push("unknown grid");
  if (!Array.isArray(raw.cells) || raw.cells.length < 1 || raw.cells.length > MAX_CHARTS) return { ok: false, errors: [...errors, `cells must hold 1 to ${MAX_CHARTS} charts`] };
  if (GRID_BY_ID[grid] && GRID_BY_ID[grid].count !== raw.cells.length) errors.push("grid does not match the number of charts");
  const cells: ChartCellConfig[] = [];
  raw.cells.forEach((c, i) => {
    const w = `chart ${i + 1}`;
    if (!isRecord(c)) { errors.push(`${w}: not an object`); return; }
    if (typeof c.symbol !== "string" || !SYMBOL_RE.test(c.symbol)) errors.push(`${w}: symbol invalid`);
    if (typeof c.tf !== "string" || !(TIMEFRAMES as readonly string[]).includes(c.tf)) errors.push(`${w}: timeframe invalid`);
    if (!isTerminalStyle(c.style)) errors.push(`${w}: chart type invalid`);
    const inds = c.indicators ?? [];
    if (!Array.isArray(inds) || inds.length > MAX_CELL_INDICATORS) { errors.push(`${w}: indicators must be a list of at most ${MAX_CELL_INDICATORS}`); return; }
    const list = inds.map((x, k) => checkIndicator(x, `${w} indicator ${k + 1}`, errors)).filter((x): x is CellIndicator => x !== null);
    cells.push({ symbol: String(c.symbol), tf: String(c.tf), style: String(c.style), indicators: list });
  });
  if (errors.length) return { ok: false, errors };
  return { ok: true, setup: { v: 1, grid, cells } };
}

export const validSavedId = (id: unknown): id is string => typeof id === "string" && /^c-[a-z0-9-]{1,46}$/.test(id);

/** Name rules: 1–60 characters after trimming, printable, no control characters. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const n = raw.replace(/\s+/g, " ").trim();
  if (!n || n.length > 60 || /[\u0000-\u001f\u007f<>]/.test(n)) return null;
  return n;
}

export function checkSavedChart(raw: unknown): { ok: true; chart: Omit<SavedChart, "modifiedAt"> } | { ok: false; errors: string[] } {
  if (!isRecord(raw)) return { ok: false, errors: ["chart must be an object"] };
  const errors: string[] = [];
  if (!validSavedId(raw.id)) errors.push("id invalid");
  const name = cleanName(raw.name);
  if (!name) errors.push("name must be 1 to 60 characters (no < or >)");
  if (JSON.stringify(raw.setup ?? null).length > MAX_SETUP_BYTES) errors.push("setup too large");
  const s = checkSetup(raw.setup);
  if (!s.ok) errors.push(...s.errors);
  if (errors.length || !s.ok || !name) return { ok: false, errors };
  return { ok: true, chart: { id: String(raw.id), name, setup: s.setup } };
}

export function newSavedId(rand: () => number = Math.random): string {
  return `${SAVED_PREFIX}${Date.now().toString(36)}-${Math.floor(rand() * 1e9).toString(36)}`;
}

/** Case-insensitive name clash with another saved chart. */
export const nameTaken = (list: Pick<SavedChart, "id" | "name">[], name: string, exceptId?: string) =>
  list.some((c) => c.id !== exceptId && c.name.toLowerCase() === name.trim().toLowerCase());
