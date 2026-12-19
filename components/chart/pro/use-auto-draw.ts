"use client";
/**
 * Auto Draw (Addendum D, S.05) on the chart: runs the selected catalogue entries at the last completed bar and draws
 * their specs through a view-only instance of the SDK DrawingManager, so every drawing uses the same primitives as a
 * hand-drawn one. The drawings are not part of the user's drawing list (not saved with the layout, not selectable);
 * "Copy as drawings" adds editable copies through the normal drawing engine. Recomputed when a new bar completes.
 */
import { useEffect, useMemo, useState } from "react";
import type { EngineLayer } from "../engine";
import { fmtPrice } from "../engine";
import { DrawingManager } from "@/lib/xchart-sdk/drawings/manager";
import type { DrawingSpec } from "@/lib/xchart-sdk/drawings/types";
import { EXTENSION_TOOL_IDS, PRO_TOOLS } from "@/lib/xchart-pro/registry";
import { createDrawingHost, type HostBar } from "@/lib/xchart-pro/drawing-host";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import type { AnalyticalOverlay } from "@/lib/xchart-pro/contracts/overlay";
import type { Unavailable } from "@/lib/xchart-pro/contracts/provenance";
import type { OBar } from "@/lib/xchart-pro/analytics/core";
import { AUTO_DRAW_ITEMS, itemAvailability, type AutoDrawId, type AutoDrawModule } from "@/lib/xchart-pro/autodraw/catalog";
import { labelPlan, type AutoDrawSettings } from "@/lib/xchart-pro/autodraw/settings";

export type AutoDrawResult = { drawings: number; overlays: AnalyticalOverlay[]; unavailable: Unavailable[]; summary: string[]; error?: string };
export type AutoDrawRun = {
  /** Index and time of the bar the drawings were computed at (the last completed bar). */
  asOf: number | null;
  asOfTime: number | null;
  results: Partial<Record<AutoDrawId, AutoDrawResult>>;
  /** Why each entry cannot run on this chart, or null. */
  availability: Record<AutoDrawId, string | null>;
  /** Selected module entries (switched on in their own chart module). */
  modules: AutoDrawModule[];
  /** Specs currently drawn (selected, not hidden), for copying as editable drawings. */
  specs: DrawingSpec[];
  layer: EngineLayer | null;
};

const timeLabel = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");
/** Level-type drawings whose labels stack when prices are close; their labels are de-overlapped at draw time. */
const LEVEL_TYPES = new Set(["horizontal-line", "price-zone"]);
const noLabels = (s: DrawingSpec): DrawingSpec => ({ ...s, style: { ...s.style, showLabels: false, percentLabels: false, priceLabels: false } });

export function useAutoDraw(o: { enabled: boolean; bars: readonly (HostBar & OBar)[]; tf: string; settings: AutoDrawSettings; caps: ReadonlySet<string> }): AutoDrawRun {
  const [now, setNow] = useState(0);
  useEffect(() => { Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000))); }, [o.bars]);
  const times = useMemo(() => o.bars.map((b) => b.t), [o.bars]);
  const done = now ? completedCount(times, o.tf, now) : 0;
  const asOf = done > 0 ? done - 1 : null;
  const { selected, hiddenItems, hidden, labels } = o.settings;
  const selKey = selected.join(",");

  const availability = useMemo(() => Object.fromEntries(AUTO_DRAW_ITEMS.map((i) => [i.id, itemAvailability(i, o.caps, done)])) as Record<AutoDrawId, string | null>, [o.caps, done]);

  // Results depend only on completed bars: a forming bar's ticks never recompute (or repaint) a drawing.
  const lastDoneTime = asOf === null ? null : o.bars[asOf]?.t ?? null;
  const computed = useMemo(() => {
    const results: AutoDrawRun["results"] = {};
    const byItem: { id: AutoDrawId; specs: DrawingSpec[] }[] = [];
    if (!o.enabled || asOf === null) return { results, byItem };
    const sel = new Set(selKey ? selKey.split(",") : []);
    for (const it of AUTO_DRAW_ITEMS) {
      if (!sel.has(it.id) || !it.run || availability[it.id]) continue;
      try {
        const r = it.run(o.bars, asOf);
        results[it.id] = { drawings: r.drawings.length, overlays: r.overlays, unavailable: r.unavailable, summary: r.summary };
        byItem.push({ id: it.id, specs: r.drawings });
      } catch (e) {
        results[it.id] = { drawings: 0, overlays: [], unavailable: [], summary: [], error: e instanceof Error ? e.message : String(e) };
      }
    }
    return { results, byItem };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recompute per completed bar, not per tick of the forming bar
  }, [o.enabled, asOf, lastDoneTime, selKey, availability]);

  const hiddenKey = hiddenItems.join(",");
  const specs = useMemo(() => {
    if (hidden) return [] as DrawingSpec[];
    const h = new Set(hiddenKey ? hiddenKey.split(",") : []);
    return computed.byItem.filter((x) => !h.has(x.id)).flatMap((x) => x.specs.map((s, k) => ({ ...s, id: `autodraw-${x.id}-${k}`, locked: true })));
  }, [computed, hidden, hiddenKey]);

  const layer = useMemo<EngineLayer | null>(() => {
    if (!specs.length) return null;
    const bars = o.bars;
    const host = { ...createDrawingHost({ engine: () => null, bars: () => bars, fmt: fmtPrice, timeLabel, emit: () => {} }), redraw: () => {} };
    const m = new DrawingManager(host);
    for (const id of EXTENSION_TOOL_IDS) m.registerTool(id, PRO_TOOLS[id]);
    const ids: string[] = [];
    for (const s of specs) {
      try { m.add(labels ? s : noLabels(s), false); ids.push(s.id!); } catch { /* a spec the engine rejects is skipped, never drawn half-valid */ }
    }
    const inner = m.layer("main");
    const shown = new Map<string, boolean>();
    return {
      pane: "main", z: "above",
      draw(api) {
        if (labels) {
          api.ctx.save();
          api.ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
          const cands = ids.map((id, order) => {
            const d = m.dataOf(id);
            if (!LEVEL_TYPES.has(d.type)) return null;
            const price = d.type === "price-zone" ? Math.max(d.points[0].price, d.points[1]?.price ?? -Infinity) : d.points[0].price;
            const x0 = d.type === "price-zone" ? api.xOfIndex(bars.findIndex((b) => b.t >= d.points[0].time)) + 4 : 6;
            const w = api.ctx.measureText(`${d.text ?? ""} ${fmtPrice(price)}`).width + 8;
            return { id, y: api.yOfPrice(price) - 8, x0, x1: x0 + w, priority: -order };
          }).filter((c): c is NonNullable<typeof c> => !!c);
          api.ctx.restore();
          const keep = labelPlan(cands);
          for (const c of cands) {
            const on = keep.has(c.id);
            if (shown.get(c.id) !== on) { m.patch(c.id, { style: { showLabels: on } }, false); shown.set(c.id, on); }
          }
        }
        inner.draw(api);
      },
    };
  }, [specs, labels, o.bars]);

  const modules = useMemo(() => {
    const sel = new Set(selKey ? selKey.split(",") : []);
    return AUTO_DRAW_ITEMS.filter((i) => i.kind === "module" && sel.has(i.id)).map((i) => i.module!);
  }, [selKey]);

  return { asOf, asOfTime: lastDoneTime, results: computed.results, availability, modules, specs, layer };
}
