/**
 * The XScript indicators a user has put on the chart, kept in this browser so they survive a reload (XChart PRO and
 * the XScript workspace share the list). Only the script text, its name, input values and, for a saved indicator, its
 * library id are stored; scripts are re-run on the chart's own bars every time, never stored results.
 */
export type AppliedScript = { uid: string; name: string; code: string; inputs: Record<string, number>; savedId?: number };

export const APPLIED_KEY = "txp.xscript.applied.v1";
export const EDITOR_UID = "editor";
export const MAX_APPLIED = 20;
const CODE_MAX = 20_000;

/** The chart uid of a library indicator: one copy per saved script. */
export const savedUid = (id: number) => `saved-${id}`;

/** Restore a stored list, dropping anything malformed. The editor's scratch run is never restored. */
export function sanitizeApplied(raw: unknown): AppliedScript[] {
  if (!Array.isArray(raw)) return [];
  const out: AppliedScript[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.uid !== "string" || !o.uid || o.uid === EDITOR_UID || seen.has(o.uid)) continue;
    if (typeof o.code !== "string" || !o.code.trim() || o.code.length > CODE_MAX) continue;
    const inputs: Record<string, number> = {};
    if (o.inputs && typeof o.inputs === "object") for (const [k, v] of Object.entries(o.inputs as Record<string, unknown>)) if (typeof v === "number" && Number.isFinite(v)) inputs[k] = v;
    const s: AppliedScript = { uid: o.uid, name: typeof o.name === "string" && o.name ? o.name.slice(0, 60) : "Indicator", code: o.code, inputs };
    if (typeof o.savedId === "number" && Number.isInteger(o.savedId) && o.savedId > 0) s.savedId = o.savedId;
    seen.add(s.uid);
    out.push(s);
    if (out.length >= MAX_APPLIED) break;
  }
  return out;
}

/** What is stored: everything on the chart except the editor's unsaved scratch run. */
export const toStored = (list: AppliedScript[]) => list.filter((s) => s.uid !== EDITOR_UID).slice(0, MAX_APPLIED);

/** After a library save, the chart copy of that indicator runs the saved code (inputs kept). */
export function syncSaved(list: AppliedScript[], id: number, name: string, code: string): AppliedScript[] {
  return list.map((s) => (s.savedId === id ? { ...s, name, code } : s));
}

/** After a library delete, its chart copy is removed too. */
export const dropSaved = (list: AppliedScript[], id: number) => list.filter((s) => s.savedId !== id);
