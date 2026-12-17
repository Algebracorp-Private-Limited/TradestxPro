/** Per-tool drawing style templates (B.04 "template saving"): validated, local, applied to new drawings of that tool. */
import { validateStyle } from "../xchart-sdk/drawings/manager.ts";
import type { DrawingStyle } from "../xchart-sdk/drawings/types.ts";

export const STYLE_TEMPLATES_KEY = "txp.xpro.drawstyle";
export type StyleTemplates = Record<string, DrawingStyle>;

/** Keeps only templates whose tool id looks valid and whose style passes the engine's own validation. */
export function sanitizeStyleTemplates(raw: unknown, tools: ReadonlySet<string>): StyleTemplates {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: StyleTemplates = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 200)) {
    if (!tools.has(k)) continue;
    try {
      validateStyle(v);
      if (v && typeof v === "object") out[k] = { ...(v as DrawingStyle) };
    } catch {
      /* drop invalid template */
    }
  }
  return out;
}
export function readStyleTemplates(tools: ReadonlySet<string>): StyleTemplates {
  try {
    return sanitizeStyleTemplates(JSON.parse(localStorage.getItem(STYLE_TEMPLATES_KEY) ?? "{}"), tools);
  } catch {
    return {};
  }
}
export function writeStyleTemplate(tools: ReadonlySet<string>, tool: string, style: DrawingStyle | null) {
  const cur = readStyleTemplates(tools);
  if (style) cur[tool] = { ...style };
  else delete cur[tool];
  try {
    localStorage.setItem(STYLE_TEMPLATES_KEY, JSON.stringify(cur));
  } catch {}
}
/** Replaces the whole set (a workspace template that includes drawing styles, B.67); validated like any other read. */
export function replaceStyleTemplates(tools: ReadonlySet<string>, all: StyleTemplates) {
  try {
    localStorage.setItem(STYLE_TEMPLATES_KEY, JSON.stringify(sanitizeStyleTemplates(all, tools)));
  } catch {}
}
