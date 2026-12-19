"use client";

import { useEffect, useMemo, useState } from "react";
import type { Marker } from "../engine";
import type { DataCapability } from "@/lib/xchart-pro/contracts/market-data";
import { completedCount, tfSeconds } from "@/lib/xchart-pro/pattern-markers";
import type { AutoDetection } from "@/lib/xchart-pro/patterns/autodraw-run";
import { AUTO_PATTERN_BY_ID } from "@/lib/xchart-pro/patterns/autodraw";
import { evaluateConsensus, type ConsensusRun } from "@/lib/xchart-pro/consensus/evaluate";
import { OUTCOME_TAG, type ConsensusSpec, type DataContext, type Outcome } from "@/lib/xchart-pro/consensus/spec";
import type { EngineState } from "./use-auto-patterns";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type ConsensusPatterns = {
  detections: readonly AutoDetection[];
  engines: Partial<Record<"candles" | "chart" | "mtf", EngineState>>;
  /** Earliest bar the engine detections cover. */
  from?: number;
};
export type ChartConsensus = { runs: ConsensusRun[]; markers: Marker[]; data: DataContext; completed: number };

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
export function useXSignalConsensus(o: { specs: readonly ConsensusSpec[]; bars: readonly Bar[]; tf: string; intraday: boolean; oi: readonly number[] | null; colorBlind: boolean; patterns: ConsensusPatterns | null }): ChartConsensus {
  const { specs, bars, tf, intraday, oi, colorBlind, patterns } = o;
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
    const data: DataContext = {
      have, intraday,
      patterns: (typeId) => {
        if (!patterns) return "Pattern detections are not loaded.";
        const t = AUTO_PATTERN_BY_ID[typeId];
        if (t && (t.engine === "candles" || t.engine === "chart")) return engineReason(t.engine);
        if (t?.engine === "volume" && !have.has("volume")) return "Unavailable: this series has no volume.";
        if (t?.engine === "oi" && !have.has("oi")) return "Unavailable: no open-interest history is loaded for this instrument.";
        return null;
      },
    };
    const barSec = tfSeconds(tf);
    const runs: ConsensusRun[] = [];
    const markers: Marker[] = [];
    const pal = colorBlind ? COLORBLIND : COLORS;
    for (const s of specs) {
      if (!s.enabled || !n) continue;
      const from = (typeId: string) => { const e = AUTO_PATTERN_BY_ID[typeId]?.engine; return e === "candles" || e === "chart" ? patterns?.from : undefined; };
      const run = evaluateConsensus(s, { bars, completed: n, barSec, oi: oiOk ? oi : null, data, patterns: patterns ? { detections: patterns.detections, from } : null });
      runs.push(run);
      for (const e of run.events.slice(-300)) {
        markers.push({ index: e.index, text: e.outcome === "conflict" ? "CONFLICT" : OUTCOME_TAG[e.outcome], color: pal[e.outcome], position: BELOW.has(e.outcome) ? "below" : "above", shape: "label", size: "s", minTextSpacing: 2 });
      }
    }
    return { runs, markers, data, completed: n };
  }, [specs, bars, tf, intraday, oi, colorBlind, patterns, now]);
}
