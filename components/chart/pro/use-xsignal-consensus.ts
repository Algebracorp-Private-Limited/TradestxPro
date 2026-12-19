"use client";

import { useEffect, useMemo, useState } from "react";
import type { Marker } from "../engine";
import type { DataCapability } from "@/lib/xchart-pro/contracts/market-data";
import { completedCount, tfSeconds } from "@/lib/xchart-pro/pattern-markers";
import { browserGaps, browserWarmup, type AutoDetection } from "@/lib/xchart-pro/patterns/autodraw-run";
import { AUTO_PATTERN_BY_ID, customType } from "@/lib/xchart-pro/patterns/autodraw";
import { needs, patternUnavailable, type PatternSpec } from "@/lib/xchart-pro/patterns/xpattern";
import { evaluateConsensus, type ConsensusRun } from "@/lib/xchart-pro/consensus/evaluate";
import { OUTCOME_TAG, type ConsensusSpec, type DataContext, type Outcome } from "@/lib/xchart-pro/consensus/spec";
import type { EngineState } from "./use-auto-patterns";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type ConsensusPatterns = {
  detections: readonly AutoDetection[];
  engines: Partial<Record<"candles" | "chart" | "mtf", EngineState>>;
  /** Earliest bar the engine detections cover. */
  from?: number;
  /** Per custom pattern type: chart-bar indices it could not evaluate. */
  customUnknown?: Record<string, number[]>;
};
/**
 * `data` is what evaluation uses (detections must be loaded); `pickData` is what the builder uses to decide whether a
 * condition can be chosen at all: it depends only on the series' data and on engines known to be unavailable, so the
 * first pattern condition can be added before any rule has asked for detections.
 */
export type ChartConsensus = { runs: ConsensusRun[]; markers: Marker[]; data: DataContext; pickData: DataContext; completed: number };

const COLORS: Record<Outcome | "conflict", string> = {
  buy: "#16a34a", longEntry: "#16a34a", shortExit: "#0ea5e9", sell: "#dc2626", shortEntry: "#dc2626", longExit: "#f97316", noTrade: "#94a3b8", conflict: "#a855f7",
};
const COLORBLIND: Record<Outcome | "conflict", string> = { ...COLORS, buy: "#2563eb", longEntry: "#2563eb", sell: "#d97706", shortEntry: "#d97706" };
const BELOW = new Set<string>(["buy", "longEntry", "shortExit"]);

export { consensusPatternTypes } from "@/lib/xchart-pro/consensus/builder";

/**
 * XSignal Consensus on the chart (S.04): evaluates each enabled consensus rule on the completed bars and marks its
 * outcomes on the price chart. Pattern conditions use the Auto Patterns detections; other conditions use the existing
 * indicator, signal and study engines. Nothing here places orders.
 */
export function useXSignalConsensus(o: { specs: readonly ConsensusSpec[]; bars: readonly Bar[]; tf: string; intraday: boolean; oi: readonly number[] | null; colorBlind: boolean; patterns: ConsensusPatterns | null; engines: ConsensusPatterns["engines"]; userPatterns: readonly PatternSpec[] }): ChartConsensus {
  const { specs, bars, tf, intraday, oi, colorBlind, patterns, engines, userPatterns } = o;
  // A bar counts as complete only in a snapshot that arrived after it closed (as for signals, S.02).
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000))); }, [bars]);
  return useMemo(() => {
    const n = bars.length ? completedCount(bars.map((b) => b.t), tf, now) : 0;
    const have = new Set<DataCapability>(["ohlcv"]);
    if (bars.slice(0, n).some((b) => b.v > 0)) have.add("volume");
    const oiOk = !!oi && oi.length === bars.length && oi.slice(0, n).some((x) => Number.isFinite(x));
    if (oiOk) have.add("oi");
    const engineReason = (k: "candles" | "chart") => {
      const e = patterns?.engines[k];
      return !e || e.status === "loading" || e.status === "off" ? "Pattern detection is loading." : e.status === "unavailable" ? `Pattern engine unavailable: ${e.reason ?? "no reason given"}` : null;
    };
    // Custom patterns (XPattern Builder): unavailable when deleted, invalid, or using data this series lacks, exactly
    // as the detector decides, so their absence of matches is never read as "did not hold".
    const custom = new Map(userPatterns.map((p) => [customType(p).id, p]));
    const doneBars = bars.slice(0, n), doneOi = oiOk ? oi!.slice(0, n) : null;
    const seriesReason = (typeId: string) => {
      if (typeId.startsWith("custom:")) {
        const p = custom.get(typeId);
        return p ? patternUnavailable(p, doneBars, { oi: doneOi }) : "This custom pattern no longer exists in XPattern Builder.";
      }
      const t = AUTO_PATTERN_BY_ID[typeId];
      if (t?.engine === "volume" && !have.has("volume")) return "Unavailable: this series has no volume.";
      if (t?.engine === "oi" && !have.has("oi")) return "Unavailable: no open-interest history is loaded for this instrument.";
      return null;
    };
    const data: DataContext = {
      have, intraday,
      patterns: (typeId) => {
        if (!patterns) return "Pattern detections are not loaded.";
        const t = AUTO_PATTERN_BY_ID[typeId];
        if (t && (t.engine === "candles" || t.engine === "chart")) return engineReason(t.engine);
        return seriesReason(typeId);
      },
    };
    const pickData: DataContext = {
      have, intraday,
      patterns: (typeId) => {
        const t = AUTO_PATTERN_BY_ID[typeId];
        const e = t && (t.engine === "candles" || t.engine === "chart") ? engines[t.engine] : undefined;
        if (e?.status === "unavailable") return `Pattern engine unavailable: ${e.reason ?? "no reason given"}`;
        return seriesReason(typeId);
      },
    };
    const barSec = tfSeconds(tf);
    const runs: ConsensusRun[] = [];
    const markers: Marker[] = [];
    const pal = colorBlind ? COLORBLIND : COLORS;
    for (const s of specs) {
      if (!s.enabled || !n) continue;
      // Coverage: engine patterns from the engine's lookback; browser detectors after their warm-up (unknown before).
      const from = (typeId: string) => {
        const e = AUTO_PATTERN_BY_ID[typeId]?.engine ?? (typeId.startsWith("custom:") ? "custom" : undefined);
        if (e === "candles" || e === "chart") return patterns?.from;
        const p = e === "custom" ? custom.get(typeId) : undefined;
        const w = e === "custom" ? (p ? needs(p).lookback : null) : e ? browserWarmup(e, n, doneOi) : 0;
        return w === null || w >= n ? Infinity : bars[w].t;
      };
      // Gaps inside the coverage (missing volume or OI on a bar, custom conditions that could not be computed): unknown.
      const unknownAt = (typeId: string) => {
        if (typeId.startsWith("custom:")) { const u = new Set(patterns?.customUnknown?.[typeId] ?? []); return (i: number) => u.has(i); }
        const e = AUTO_PATTERN_BY_ID[typeId]?.engine;
        return e ? browserGaps(e, doneBars, doneOi) : undefined;
      };
      const run = evaluateConsensus(s, { bars, completed: n, barSec, oi: oiOk ? oi : null, data, patterns: patterns ? { detections: patterns.detections, from, unknownAt } : null });
      runs.push(run);
      for (const e of run.events.slice(-300)) {
        markers.push({ index: e.index, text: e.outcome === "conflict" ? "CONFLICT" : OUTCOME_TAG[e.outcome], color: pal[e.outcome], position: BELOW.has(e.outcome) ? "below" : "above", shape: "label", size: "s", minTextSpacing: 2 });
      }
    }
    return { runs, markers, data, pickData, completed: n };
  }, [specs, bars, tf, intraday, oi, colorBlind, patterns, engines, userPatterns, now]);
}
