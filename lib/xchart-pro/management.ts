/**
 * Drawing management (B.15): clipboard, box zoom, object-tree grouping and the drawing-alert list. Pure functions;
 * the terminal (components/chart) owns storage and the engine.
 *
 * Methodology: docs/project/XCHART_DRAWING_MANAGEMENT_METHODOLOGY.md.
 */
import type { DrawingData, DrawingSpec } from "../xchart-sdk/drawings/types.ts";
import { validateSpec, type ToolTable } from "../xchart-sdk/drawings/manager.ts";
import { PRO_TOOLS } from "./registry.ts";
import type { DrawingInstance, InstrumentRef } from "./instance.ts";

// ---------------------------------------------------------------- names
export const MAX_NAME = 64;
/** A drawing name: trimmed, at most 64 characters, no control characters. Empty means "use the tool name". */
export function cleanName(s: unknown): string | undefined {
  if (typeof s !== "string") return undefined;
  const t = s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
  return t || undefined;
}
export function validName(s: unknown): boolean {
  return s === undefined || (typeof s === "string" && s.length > 0 && s.length <= MAX_NAME && cleanName(s) === s);
}

// ---------------------------------------------------------------- clipboard
export const CLIPBOARD_KEY = "txp.xpro.clipboard";
export const MAX_CLIP_ITEMS = 50;
export const MAX_CLIP_BYTES = 200_000;
type ClipItem = { spec: Omit<DrawingSpec, "id">; name?: string; group?: string; timeframes?: string[] };
export type Clipboard = { format: "xchart-clipboard"; version: 1; source: { exchange: string; symbol: string }; copiedAt: number; items: ClipItem[] };

/** Clipboard envelope for the given drawings (bottom-first order kept). Ids, ownership and alerts are not copied. */
export function toClipboard(items: readonly DrawingData[], instances: readonly DrawingInstance[], source: InstrumentRef, now = Date.now()): Clipboard {
  const byId = new Map(instances.map((i) => [i.id, i]));
  return {
    format: "xchart-clipboard", version: 1, source: { exchange: source.exchange, symbol: source.symbol }, copiedAt: now,
    items: items.slice(0, MAX_CLIP_ITEMS).map((d) => {
      const inst = byId.get(d.id);
      const spec: Omit<DrawingSpec, "id"> = {
        type: d.type, points: d.points.map((p) => ({ ...p })), style: { ...d.style }, locked: false, visible: true,
        ...(d.text !== undefined ? { text: d.text } : {}), ...(d.domain ? { domain: d.domain } : {}), ...(d.paneId ? { paneId: d.paneId } : {}), ...(d.scaleId ? { scaleId: d.scaleId } : {}),
      };
      return { spec, ...(inst?.name ? { name: inst.name } : {}), ...(inst?.group ? { group: inst.group } : {}), ...(inst?.timeframes ? { timeframes: [...inst.timeframes] } : {}) };
    }),
  };
}

export type PasteResult = { specs: DrawingSpec[]; meta: { name?: string; group?: string; timeframes?: string[] }[]; rejected: number; warning?: string };

/**
 * Validates a clipboard (untrusted: it may come from another tab or have been edited) and returns drawing specs with
 * fresh ids. Anchors are pasted unchanged (time and price); when the source instrument differs, a warning says so.
 */
export function fromClipboard(raw: unknown, target: InstrumentRef, newId: (k: number) => string, tools: ToolTable = PRO_TOOLS): PasteResult | { error: string } {
  let data = raw;
  if (typeof raw === "string") {
    if (raw.length > MAX_CLIP_BYTES) return { error: "clipboard larger than 200 kB" };
    try {
      data = JSON.parse(raw);
    } catch {
      return { error: "clipboard is not valid JSON" };
    }
  }
  const c = data as Clipboard;
  if (!c || c.format !== "xchart-clipboard" || c.version !== 1 || !Array.isArray(c.items)) return { error: "nothing to paste" };
  if (c.items.length > MAX_CLIP_ITEMS) return { error: `more than ${MAX_CLIP_ITEMS} drawings on the clipboard` };
  const specs: DrawingSpec[] = [], meta: PasteResult["meta"] = [];
  let rejected = 0;
  c.items.forEach((it, k) => {
    try {
      const spec: DrawingSpec = { ...(it?.spec as DrawingSpec), id: newId(k), locked: false, visible: true };
      validateSpec(spec, tools);
      specs.push(spec);
      const tf = Array.isArray(it.timeframes) && it.timeframes.length <= 16 && it.timeframes.every((t) => typeof t === "string" && /^\d{1,4}[smhDWM]$/.test(t)) ? [...it.timeframes] : undefined;
      meta.push({ ...(cleanName(it.name) ? { name: cleanName(it.name) } : {}), ...(typeof it.group === "string" && it.group.length <= 64 && it.group ? { group: it.group } : {}), ...(tf ? { timeframes: tf } : {}) });
    } catch {
      rejected++;
    }
  });
  const src = c.source && typeof c.source.symbol === "string" ? c.source : null;
  const other = src && (src.symbol !== target.symbol || src.exchange !== target.exchange);
  return { specs, meta, rejected, ...(other ? { warning: `Copied from ${String(src.symbol).slice(0, 32)}: anchors are pasted at the same times and prices on ${target.symbol}` } : {}) };
}

// ---------------------------------------------------------------- box zoom
export type BoxPoint = { index: number; price: number };
/**
 * View for a dragged rectangle: bar range [from, to] and price range [lo, hi]. Null when the box is too small to be a
 * deliberate zoom (fewer than `minBars` bars wide or a price height under `minFrac` of the price).
 */
export function boxZoomRange(a: BoxPoint, b: BoxPoint, minBars = 3, minFrac = 1e-4): { from: number; to: number; lo: number; hi: number } | null {
  if (![a.index, b.index, a.price, b.price].every(Number.isFinite)) return null;
  const from = Math.min(a.index, b.index), to = Math.max(a.index, b.index);
  const lo = Math.min(a.price, b.price), hi = Math.max(a.price, b.price);
  if (to - from < minBars) return null;
  if (hi - lo < Math.abs((hi + lo) / 2) * minFrac || hi === lo) return null;
  return { from, to, lo, hi };
}

// ---------------------------------------------------------------- object tree
export type TreeGroup = { group: string | null; items: DrawingData[] };
/**
 * Object-tree rows: top-most drawing first; drawings sharing a group are listed together under the group, which takes
 * the position of its top-most member.
 */
export function groupTree(list: readonly DrawingData[], instances: readonly DrawingInstance[]): TreeGroup[] {
  const groupOf = new Map(instances.map((i) => [i.id, i.group ?? null]));
  const out: TreeGroup[] = [];
  const at = new Map<string, TreeGroup>();
  for (const d of [...list].reverse()) {
    const g = groupOf.get(d.id) ?? null;
    if (g === null) out.push({ group: null, items: [d] });
    else if (at.has(g)) at.get(g)!.items.push(d);
    else {
      const row = { group: g, items: [d] };
      at.set(g, row);
      out.push(row);
    }
  }
  return out;
}

// ---------------------------------------------------------------- alerts
export type AlertRow = { id: string; tool: string; name?: string; enabled: boolean; lastTime?: number };
/** Drawings that have an alert configured, enabled first, then most recently triggered. */
export function alertRows(instances: readonly DrawingInstance[]): AlertRow[] {
  return instances
    .filter((i) => i.alert)
    .map((i) => ({ id: i.id, tool: i.tool, ...(i.name ? { name: i.name } : {}), enabled: i.alert!.enabled, ...(i.alert!.lastTime !== undefined ? { lastTime: i.alert!.lastTime } : {}) }))
    .sort((x, y) => Number(y.enabled) - Number(x.enabled) || (y.lastTime ?? 0) - (x.lastTime ?? 0) || x.id.localeCompare(y.id));
}
