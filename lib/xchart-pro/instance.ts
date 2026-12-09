/**
 * Drawing instance schema v2 (B.03.2 / B.03.12). A DrawingInstance is the persisted, owned, versioned form of a
 * drawing: the SDK's DrawingData (time/price anchors, never pixels) plus ownership, instrument identity,
 * layer order, grouping, timeframe visibility and timestamps. The single drawing engine (lib/xchart-sdk/drawings)
 * renders `toDrawingData(instance)`; this module never renders.
 */
import { DRAWING_TYPES, type DrawingData, type DrawingPoint, type DrawingStyle } from "../xchart-sdk/drawings/types.ts";
import { validateSpec, type ToolTable } from "../xchart-sdk/drawings/manager.ts";
import { PRO_TOOLS as TOOLS } from "./registry.ts";

export const INSTANCE_SCHEMA_VERSION = 2;
export const MAX_IMPORT_BYTES = 1_000_000;
export const MAX_DRAWINGS = 500;

export type InstrumentRef = { exchange: string; instrumentId?: string; symbol: string; expiry?: string; strike?: number; optionType?: "CE" | "PE" };

export type DrawingInstance = {
  schemaVersion: 2;
  id: string;
  tool: string;
  /** Opaque owner id (user id or "local"); never an email or name. */
  owner: string;
  instrument: InstrumentRef;
  chartId: string;
  paneId: string;
  scaleId?: string;
  points: DrawingPoint[];
  domain?: "time" | "logical";
  style: DrawingStyle;
  text?: string;
  visible: boolean;
  locked: boolean;
  /** Higher draws later (on top). */
  layerOrder: number;
  group?: string;
  /** User-given name shown in the object tree (B.15); absent = the tool name. */
  name?: string;
  /** Timeframes (e.g. "5m", "1D") on which the drawing shows; empty/absent = all. */
  timeframes?: string[];
  /** In-chart alert on cross / zone entry-exit (B.04); lastTime prevents repeat notifications for the same bar. */
  alert?: { enabled: boolean; lastTime?: number };
  createdAt: number;
  modifiedAt: number;
};

/** Legacy /charts drawing (pre-B.03): the original 5-tool engine stored in localStorage. */
export type LegacyDrawing =
  | { kind: "trend" | "ray" | "rect" | "fib"; a: { t: number; p: number }; b: { t: number; p: number }; color?: string }
  | { kind: "hline"; p: number; color?: string };

const LEGACY_TOOL: Record<LegacyDrawing["kind"], string> = { trend: "trendline", ray: "ray", hline: "horizontal-line", rect: "rectangle", fib: "fib-retracement" };
/** Levels the legacy engine drew (price = b + (a−b)·f), identical to the SDK convention fibRetracement(a, b). */
export const LEGACY_FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isPt = (p: unknown): p is { t: number; p: number } => !!p && typeof p === "object" && finite((p as { t: unknown }).t) && finite((p as { p: unknown }).p);

export function isLegacyDrawing(x: unknown): x is LegacyDrawing {
  if (!x || typeof x !== "object") return false;
  const o = x as LegacyDrawing;
  if (typeof o.kind !== "string" || !Object.prototype.hasOwnProperty.call(LEGACY_TOOL, o.kind)) return false;
  if (o.color !== undefined && (typeof o.color !== "string" || o.color.length > 64)) return false;
  return o.kind === "hline" ? finite(o.p) : isPt(o.a) && isPt(o.b);
}

export type InstanceContext = { owner: string; instrument: InstrumentRef; chartId: string; now?: number };

const safeId = (s: string) => s.replace(/[^A-Za-z0-9_.:-]/g, "-").slice(0, 64);

/** Converts a legacy drawing to a v2 instance with the same geometry and meaning. */
export function migrateLegacy(d: LegacyDrawing, idx: number, ctx: InstanceContext, anchorTime = 0): DrawingInstance {
  const tool = LEGACY_TOOL[d.kind];
  const now = ctx.now ?? Date.now();
  // The legacy horizontal line had no time anchor; it spans the whole pane, so any time is equivalent.
  const points: DrawingPoint[] = d.kind === "hline" ? [{ time: anchorTime, price: d.p }] : [{ time: d.a.t, price: d.a.p }, { time: d.b.t, price: d.b.p }];
  const style: DrawingStyle = {};
  if (d.color && /^#[0-9a-f]{3,8}$/i.test(d.color)) style.color = d.color;
  if (d.kind === "fib") {
    style.levels = [...LEGACY_FIB_LEVELS];
    style.extendRight = true;
  }
  return { schemaVersion: 2, id: safeId(`legacy-${tool}-${idx + 1}`), tool, owner: ctx.owner, instrument: ctx.instrument, chartId: ctx.chartId, paneId: "main", points, style, visible: true, locked: false, layerOrder: idx, createdAt: now, modifiedAt: now };
}

/** Wraps a v1 SDK DrawingData into a v2 instance. */
export function fromDrawingData(d: DrawingData, idx: number, ctx: InstanceContext, prev?: DrawingInstance): DrawingInstance {
  const now = ctx.now ?? Date.now();
  return {
    schemaVersion: 2, id: d.id, tool: d.type, owner: prev?.owner ?? ctx.owner, instrument: prev?.instrument ?? ctx.instrument, chartId: prev?.chartId ?? ctx.chartId,
    paneId: d.paneId ?? "main", ...(d.scaleId ? { scaleId: d.scaleId } : {}), points: d.points.map((p) => ({ ...p })), ...(d.domain ? { domain: d.domain } : {}),
    style: { ...d.style, ...(d.style.levels ? { levels: [...d.style.levels] } : {}) }, ...(d.text !== undefined ? { text: d.text } : {}),
    visible: d.visible, locked: d.locked, layerOrder: idx, ...(prev?.group ? { group: prev.group } : {}), ...(prev?.name ? { name: prev.name } : {}), ...(prev?.alert ? { alert: { ...prev.alert } } : {}), ...(prev?.timeframes ? { timeframes: [...prev.timeframes] } : {}),
    createdAt: prev?.createdAt ?? now, modifiedAt: prev && sameGeometry(prev, d) ? prev.modifiedAt : now,
  };
}

function sameGeometry(a: DrawingInstance, d: DrawingData) {
  return JSON.stringify([a.points, a.style, a.text ?? null, a.visible, a.locked]) === JSON.stringify([d.points, d.style, d.text ?? null, d.visible, d.locked]);
}

/** Engine form (what the single SDK drawing engine renders). Instances hidden on this timeframe become invisible. */
export function toDrawingData(i: DrawingInstance, timeframe?: string): DrawingData {
  const tfHidden = !!(timeframe && i.timeframes?.length && !i.timeframes.includes(timeframe));
  return {
    id: i.id, type: i.tool, points: i.points.map((p) => ({ ...p })), style: { ...i.style }, locked: i.locked, visible: i.visible && !tfHidden,
    ...(i.text !== undefined ? { text: i.text } : {}), ...(i.domain === "logical" ? { domain: "logical" as const } : {}),
    ...(i.paneId !== "main" ? { paneId: i.paneId } : {}), ...(i.scaleId ? { scaleId: i.scaleId } : {}),
  };
}

export function visibleOnTimeframe(i: DrawingInstance, tf: string) {
  return !i.timeframes?.length || i.timeframes.includes(tf);
}

/** Schema validation; returns the list of problems (empty = valid). Geometry is validated by the engine's own validator. */
export function validateInstance(x: unknown, tools: ToolTable = TOOLS): string[] {
  const e: string[] = [];
  const o = x as DrawingInstance;
  if (!o || typeof o !== "object") return ["not an object"];
  if (o.schemaVersion !== 2) e.push(`unsupported schemaVersion ${String(o.schemaVersion)}`);
  if (typeof o.owner !== "string" || !o.owner || o.owner.includes("@")) e.push("owner must be an opaque id");
  if (!o.instrument || typeof o.instrument.symbol !== "string" || !o.instrument.symbol || typeof o.instrument.exchange !== "string") e.push("instrument required");
  if (typeof o.chartId !== "string" || !o.chartId) e.push("chartId required");
  if (typeof o.paneId !== "string" || !/^[A-Za-z0-9_:-]{1,48}$/.test(o.paneId)) e.push("paneId invalid");
  if (!finite(o.layerOrder)) e.push("layerOrder must be a number");
  if (!finite(o.createdAt) || !finite(o.modifiedAt) || o.modifiedAt < o.createdAt) e.push("timestamps invalid");
  if (o.alert !== undefined && (typeof o.alert !== "object" || typeof o.alert.enabled !== "boolean" || (o.alert.lastTime !== undefined && !finite(o.alert.lastTime)))) e.push("alert invalid");
  if (o.group !== undefined && (typeof o.group !== "string" || o.group.length > 64)) e.push("group invalid");
  if (o.name !== undefined && (typeof o.name !== "string" || !o.name || o.name.length > 64 || /[\u0000-\u001f\u007f]/.test(o.name))) e.push("name invalid");
  if (o.timeframes !== undefined && (!Array.isArray(o.timeframes) || o.timeframes.length > 16 || o.timeframes.some((t) => typeof t !== "string" || !/^\d{1,4}[smhDWM]$/.test(t)))) e.push("timeframes invalid");
  if (!e.length) {
    try {
      validateSpec(toDrawingData(o), tools);
    } catch (err) {
      e.push((err as Error).message);
    }
  }
  return e;
}

export type ImportResult = { ok: DrawingInstance[]; rejected: { index: number; reason: string }[]; migrated: number };

/**
 * Safe import (B.03.12): size-capped JSON, schema-validated, migrates legacy v0 ({kind,a,b}) and v1 (SDK DrawingData)
 * drawings, rewrites ownership to the importing user and rejects anything invalid instead of guessing.
 */
export function importDrawings(raw: string | unknown, ctx: InstanceContext, tools: ToolTable = TOOLS, anchorTime = 0): ImportResult {
  let data: unknown = raw;
  if (typeof raw === "string") {
    if (raw.length > MAX_IMPORT_BYTES) return { ok: [], rejected: [{ index: -1, reason: "file larger than 1 MB" }], migrated: 0 };
    try {
      data = JSON.parse(raw);
    } catch {
      return { ok: [], rejected: [{ index: -1, reason: "not valid JSON" }], migrated: 0 };
    }
  }
  const list = Array.isArray(data) ? data : (data as { drawings?: unknown })?.drawings;
  if (!Array.isArray(list)) return { ok: [], rejected: [{ index: -1, reason: "no drawings array" }], migrated: 0 };
  if (list.length > MAX_DRAWINGS) return { ok: [], rejected: [{ index: -1, reason: `more than ${MAX_DRAWINGS} drawings` }], migrated: 0 };
  const out: DrawingInstance[] = [];
  const rejected: ImportResult["rejected"] = [];
  const ids = new Set<string>();
  let migrated = 0;
  list.forEach((d, i) => {
    let inst: DrawingInstance | null = null;
    if (isLegacyDrawing(d)) {
      inst = migrateLegacy(d, i, ctx, anchorTime);
      migrated++;
    } else if (d && typeof d === "object" && (d as DrawingInstance).schemaVersion === 2) {
      // Ownership and instrument always belong to the importer's chart (never trust the file).
      inst = { ...(d as DrawingInstance), owner: ctx.owner, instrument: ctx.instrument, chartId: ctx.chartId };
    } else if (d && typeof d === "object" && typeof (d as DrawingData).type === "string" && Array.isArray((d as DrawingData).points)) {
      const dd = d as DrawingData;
      try {
        validateSpec({ ...dd, id: dd.id ?? undefined }, tools);
        inst = fromDrawingData({ ...dd, id: dd.id ?? `import-${i + 1}`, style: dd.style ?? {}, locked: !!dd.locked, visible: dd.visible !== false }, i, ctx);
        migrated++;
      } catch (err) {
        rejected.push({ index: i, reason: (err as Error).message });
        return;
      }
    }
    if (!inst) {
      rejected.push({ index: i, reason: "unrecognised drawing" });
      return;
    }
    let id = inst.id;
    for (let k = 2; ids.has(id); k++) id = safeId(`${inst.id}-${k}`);
    inst = { ...inst, id };
    const problems = validateInstance(inst, tools);
    if (problems.length) rejected.push({ index: i, reason: problems.join("; ") });
    else {
      ids.add(id);
      out.push(inst);
    }
  });
  return { ok: out, rejected, migrated };
}

/** Export envelope (versioned; contains no credentials and no user identity beyond the opaque owner id). */
export function exportDrawings(list: DrawingInstance[], instrument: InstrumentRef) {
  return { format: "xchart-drawings", version: INSTANCE_SCHEMA_VERSION, instrument, exportedAt: Date.now(), drawings: list };
}

/** A user may modify an instance only if they own it (shared/read-only drawings stay untouched). */
export function canModify(i: DrawingInstance, user: string) {
  return i.owner === user && !i.locked;
}

export const BUILTIN_TOOL_IDS: readonly string[] = DRAWING_TYPES;
