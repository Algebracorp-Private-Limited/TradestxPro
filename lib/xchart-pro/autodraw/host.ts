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

/**
 * Editable copies of Auto Draw drawings that stay fixed. An anchored VWAP extends to the last loaded bar, so it is
 * copied as the same B.05 VWAP channel calculation bounded at the evaluation bar (`asOfTime`); other drawings are
 * copied as they are (their anchors already end at or before the evaluation bar).
 */
export function editableCopies(specs: readonly DrawingSpec[], asOfTime: number | null): DrawingSpec[] {
  return specs.flatMap((d) => {
    const base = { type: d.type, points: d.points, style: d.style, text: d.text };
    if (d.type !== "anchored-vwap") return [base];
    if (asOfTime === null || !(asOfTime > d.points[0].time)) return [];
    return [{ ...base, type: "vwap-channel", points: [d.points[0], { time: asOfTime, price: d.points[0].price }], text: `${d.text ?? "AVWAP"} (to ${new Date(asOfTime * 1000).toISOString().slice(0, 10)})` }];
  });
}
