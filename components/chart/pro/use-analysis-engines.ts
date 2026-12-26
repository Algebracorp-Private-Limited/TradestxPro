"use client";
/**
 * Analysis Engines on the XChart PRO chart (XA.05). Runs the enabled engines' tools at the last completed bar with
 * the XA.04 runner (runAnalysis) and draws their specs through a view-only SDK DrawingManager, exactly like Auto
 * Draw: same primitives as hand-drawn drawings, not part of the user's drawing list, recomputed only when a new bar
 * completes, never fed to the price scale. Indicators are returned for the chart to add as engine-owned entries.
 */
import { useEffect, useMemo, useState } from "react";
import type { EngineLayer } from "../engine";
import { fmtPrice } from "../engine";
import type { HostBar } from "@/lib/xchart-pro/drawing-host";
import { autoDrawManager } from "@/lib/xchart-pro/autodraw/host";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import type { DrawingSpec } from "@/lib/xchart-sdk/drawings/types";
import { colourise, engineTools, type EngineStore } from "@/lib/xchart-suite/analysis-engines";
import { MIN_BARS, runAnalysis, type AnalysisResult } from "@/lib/xchart-suite/workspaces";

export type EnginesRun = {
  asOfTime: number | null;
  completed: number;
  /** Results per engine, in tool order. */
  results: Record<string, AnalysisResult[]>;
  layer: EngineLayer | null;
  drawings: number;
};

const timeLabel = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");

export function useAnalysisEngines(o: { enabled: boolean; bars: readonly HostBar[]; tf: string; store: EngineStore }): EnginesRun {
  const [now, setNow] = useState(0);
  useEffect(() => { Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000))); }, [o.bars]);
  const times = useMemo(() => o.bars.map((b) => b.t), [o.bars]);
  const done = now ? completedCount(times, o.tf, now) : 0;
  const lastDoneTime = done > 0 ? o.bars[done - 1]?.t ?? null : null;
  const tools = useMemo(() => engineTools(o.store), [o.store]);
  const toolKey = tools.map((t) => `${t.engine}:${t.tool}:${t.colour}:${t.labels}`).join(",");

  const computed = useMemo(() => {
    const results: Record<string, AnalysisResult[]> = {};
    const specs: DrawingSpec[] = [];
    if (!o.enabled || done < 1) return { results, specs };
    for (const t of tools) {
      const r = runAnalysis(t.tool, o.bars as never, done);
      (results[t.engine] ??= []).push(r);
      if (r.status === "ok") r.drawings.forEach((d, k) => specs.push({ ...colourise(d, t.colour, t.labels), id: `engine-${t.engine}-${t.tool}-${k}`, locked: true }));
    }
    return { results, specs };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recompute per completed bar, not per tick of the forming bar
  }, [o.enabled, done, lastDoneTime, toolKey]);

  const layer = useMemo<EngineLayer | null>(() => {
    if (!computed.specs.length || done < MIN_BARS) return null;
    // Rendering sees completed bars only, like the calculations.
    const { manager } = autoDrawManager(o.bars, done - 1, computed.specs, fmtPrice, timeLabel);
    const inner = manager.layer("main");
    return { pane: "main", z: "above", draw: (api) => inner.draw(api) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt per completed bar; forming-bar ticks are not read
  }, [computed, done, lastDoneTime]);

  return { asOfTime: lastDoneTime, completed: done, results: computed.results, layer, drawings: computed.specs.length };
}
