"use client";

import { useEffect, useMemo, useState } from "react";
import type { Marker } from "../engine";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { resolveStrategy, type StrategySpec } from "@/lib/xchart-pro/strategy/spec";
import { runStrategy, type RunResult } from "@/lib/xchart-pro/strategy/engine";
import type { StrategyBars } from "@/lib/xchart-pro/strategy/indicators";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type StrategyRun = { result: RunResult | { status: "invalid"; errors: string[] } | null; markers: Marker[]; excludedFormingBars: number; input: StrategyBars | null };

const COLORS = { long: "#22c55e", short: "#ef4444", exit: "#94a3b8" };
const COLORBLIND = { long: "#3b82f6", short: "#f59e0b", exit: "#94a3b8" };

/**
 * Runs a strategy spec — a library strategy (B.19/B.20) or a no-code builder strategy (B.21) — on the chart's completed bars in the browser. The engine is deterministic and
 * declarative (no user code); a forming bar is excluded so signals never use an unfinished bar.
 */
export function useChartStrategy(opts: { enabled: boolean; spec: StrategySpec | undefined; params: Record<string, number>; bars: readonly Bar[]; tf: string; intraday: boolean; colorBlind: boolean }): StrategyRun {
  const { enabled, spec, params, bars, tf, intraday, colorBlind } = opts;
  const lastT = bars[bars.length - 1]?.t;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000)));
  }, [lastT, enabled]);
  return useMemo(() => {
    if (!enabled || !spec || !bars.length) return { result: null, markers: [], excludedFormingBars: 0, input: null };
    const n = completedCount(bars.map((b) => b.t), tf, now);
    const use = bars.slice(0, n);
    const r = resolveStrategy(spec, params);
    if (!r.ok) return { result: { status: "invalid", errors: r.errors }, markers: [], excludedFormingBars: bars.length - n, input: null };
    const input: StrategyBars = { time: use.map((b) => b.t), open: use.map((b) => b.o), high: use.map((b) => b.h), low: use.map((b) => b.l), close: use.map((b) => b.c), volume: use.map((b) => b.v ?? 0) };
    const result = runStrategy(r.value, input, { intraday });
    const c = colorBlind ? COLORBLIND : COLORS;
    const markers: Marker[] = [];
    if (result.status === "ok") {
      for (const t of result.trades.slice(-150)) {
        markers.push({ index: t.entryIndex, text: t.side === "long" ? "L" : "S", color: t.side === "long" ? c.long : c.short, position: t.side === "long" ? "below" : "above" });
        markers.push({ index: t.exitIndex, text: `X ${t.netPct >= 0 ? "+" : ""}${t.netPct.toFixed(1)}%`, color: c.exit, position: t.side === "long" ? "above" : "below" });
      }
      if (result.open) markers.push({ index: result.open.entryIndex, text: result.open.side === "long" ? "L (open)" : "S (open)", color: result.open.side === "long" ? c.long : c.short, position: result.open.side === "long" ? "below" : "above" });
    }
    return { result, markers, excludedFormingBars: bars.length - n, input };
  }, [enabled, spec, params, bars, tf, intraday, colorBlind, now]);
}
