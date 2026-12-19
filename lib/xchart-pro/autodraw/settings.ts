/**
 * Auto Draw settings (Addendum F, package S.05): what is selected, what is hidden, and where the configuration
 * applies. Stored in this browser under its own key, so saved chart layouts (`txp.layout.*`) and server-saved charts
 * are never touched. Everything read from storage is sanitised: unknown ids are dropped, sizes are capped.
 *
 * Scope: one configuration for all instruments, plus optional per-instrument overrides. Settings carry no
 * timeframe: they apply on every timeframe, and each entry reports on the current one whether it can run there
 * (data and bar-count requirements), so switching timeframe never loses a configuration.
 */
import { AUTO_DRAW_IDS, type AutoDrawId } from "./catalog.ts";

export const AUTO_DRAW_KEY = "txp.xpro.autodraw.v1";
export const MAX_OVERRIDES = 200;

export type AutoDrawSettings = {
  /** Entries that are switched on (computed and, unless hidden, drawn). */
  selected: AutoDrawId[];
  /** Entries that keep being computed but are not drawn. */
  hiddenItems: AutoDrawId[];
  /** Hide every Auto Draw drawing without switching anything off. */
  hidden: boolean;
  /** Show the text labels of Auto Draw drawings (overlapping labels are suppressed either way). */
  labels: boolean;
};
export type AutoDrawStore = { v: 1; global: AutoDrawSettings; bySymbol: Record<string, AutoDrawSettings> };

export const DEFAULT_AUTO_DRAW: AutoDrawSettings = Object.freeze({ selected: [], hiddenItems: [], hidden: false, labels: true }) as AutoDrawSettings;
export const EMPTY_STORE: AutoDrawStore = { v: 1, global: DEFAULT_AUTO_DRAW, bySymbol: {} };

const ID_SET: ReadonlySet<string> = new Set(AUTO_DRAW_IDS);
const SYMBOL = /^[A-Za-z0-9&_.:\- ]{1,40}$/;
const ids = (x: unknown): AutoDrawId[] => (Array.isArray(x) ? [...new Set(x.filter((v): v is AutoDrawId => typeof v === "string" && ID_SET.has(v)))] : []);

export function sanitizeAutoDraw(x: unknown): AutoDrawSettings {
  const o = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
  const selected = ids(o.selected);
  return { selected, hiddenItems: ids(o.hiddenItems).filter((id) => selected.includes(id)), hidden: o.hidden === true, labels: o.labels !== false };
}

export function sanitizeStore(x: unknown): AutoDrawStore {
  const o = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
  const by = o.bySymbol && typeof o.bySymbol === "object" && !Array.isArray(o.bySymbol) ? (o.bySymbol as Record<string, unknown>) : {};
  const bySymbol: Record<string, AutoDrawSettings> = {};
  for (const [k, v] of Object.entries(by).slice(0, MAX_OVERRIDES)) if (SYMBOL.test(k)) bySymbol[k] = sanitizeAutoDraw(v);
  return { v: 1, global: sanitizeAutoDraw(o.global), bySymbol };
}

/** The configuration in force for a symbol: its own override when it has one, otherwise the all-instruments one. */
export function settingsFor(store: AutoDrawStore, symbol: string): { settings: AutoDrawSettings; scope: "symbol" | "all" } {
  const own = Object.prototype.hasOwnProperty.call(store.bySymbol, symbol) ? store.bySymbol[symbol] : undefined;
  return own ? { settings: own, scope: "symbol" } : { settings: store.global, scope: "all" };
}

/** Saves an edit where the symbol's configuration lives now (its override, or the all-instruments configuration). */
export function saveEdit(store: AutoDrawStore, symbol: string, s: AutoDrawSettings): AutoDrawStore {
  const v = sanitizeAutoDraw(s);
  return settingsFor(store, symbol).scope === "symbol" ? { ...store, bySymbol: { ...store.bySymbol, [symbol]: v } } : { ...store, global: v };
}

/** Keeps the current configuration for this instrument only (an override); other instruments are unaffected. */
export function keepForSymbol(store: AutoDrawStore, symbol: string): AutoDrawStore {
  if (!SYMBOL.test(symbol)) return store;
  const cur = settingsFor(store, symbol).settings;
  const rest = Object.entries(store.bySymbol).filter(([k]) => k !== symbol);
  if (rest.length >= MAX_OVERRIDES) rest.splice(0, rest.length - MAX_OVERRIDES + 1);
  return { ...store, bySymbol: { ...Object.fromEntries(rest), [symbol]: cur } };
}

/** Applies this instrument's configuration to all instruments: it becomes the shared one and overrides are removed. */
export function applyToAll(store: AutoDrawStore, symbol: string): AutoDrawStore {
  return { v: 1, global: settingsFor(store, symbol).settings, bySymbol: {} };
}

/** Restores the defaults where the symbol's configuration lives (its override, or the shared one). */
export function restoreDefaults(store: AutoDrawStore, symbol: string): AutoDrawStore {
  return saveEdit(store, symbol, DEFAULT_AUTO_DRAW);
}

/** Stops using a per-instrument override: the instrument follows the shared configuration again. */
export function followShared(store: AutoDrawStore, symbol: string): AutoDrawStore {
  const bySymbol = { ...store.bySymbol };
  delete bySymbol[symbol];
  return { ...store, bySymbol };
}

/**
 * Label de-overlap: given label candidates in pixel space (higher priority first wins), returns the ids whose label
 * may be drawn so that no two drawn labels are closer than `minGap` pixels vertically while overlapping horizontally.
 */
export function labelPlan(items: readonly { id: string; y: number; x0: number; x1: number; priority: number }[], minGap = 13): Set<string> {
  const order = [...items].filter((i) => Number.isFinite(i.y)).sort((a, b) => b.priority - a.priority || a.y - b.y || (a.id < b.id ? -1 : 1));
  const kept: typeof order = [];
  for (const it of order) if (!kept.some((k) => Math.abs(k.y - it.y) < minGap && it.x0 < k.x1 && k.x0 < it.x1)) kept.push(it);
  return new Set(kept.map((k) => k.id));
}
