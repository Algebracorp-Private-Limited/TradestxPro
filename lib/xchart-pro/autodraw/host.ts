/**
 * View-only drawing manager for Auto Draw (S.05). The host exposes only bars[0..asOf] (the bars the generators ran
 * on), so primitives that compute from the host at render time, such as the anchored-VWAP tool, never read the
 * forming bar and do not change on its ticks.
 */
import { DrawingManager } from "../../xchart-sdk/drawings/manager.ts";
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import { EXTENSION_TOOL_IDS, PRO_TOOLS } from "../registry.ts";
import { createDrawingHost, type HostBar } from "../drawing-host.ts";

export function autoDrawManager(bars: readonly HostBar[], asOf: number, specs: readonly DrawingSpec[], fmt: (p: number) => string, timeLabel: (t: number) => string) {
  const done = bars.slice(0, Math.max(0, asOf + 1));
  const m = new DrawingManager({ ...createDrawingHost({ engine: () => null, bars: () => done, fmt, timeLabel, emit: () => {} }), redraw: () => {} });
  for (const id of EXTENSION_TOOL_IDS) m.registerTool(id, PRO_TOOLS[id]);
  const ids: string[] = [];
  for (const s of specs) {
    try { m.add(s, false); ids.push(s.id ?? ""); } catch { /* a spec the engine rejects is skipped, never drawn half-valid */ }
  }
  return { manager: m, ids, bars: done };
}
