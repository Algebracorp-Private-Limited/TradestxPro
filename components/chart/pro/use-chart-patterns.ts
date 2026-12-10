"use client";

import { useEffect, useMemo, useState } from "react";
import { filterDetections, summarize, toMarkers, type CandleDetection, type MarkerColors, type PatternFilter } from "@/lib/xchart-pro/pattern-markers";

export type PatternState =
  | { status: "off" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ok"; detections: CandleDetection[]; asOf: number; bars: number; excludedFormingBars: number; evaluationNote: string; disclaimer: string; cached: boolean };

const COLORS: MarkerColors = { bullish: "#22c55e", bearish: "#ef4444", neutral: "#94a3b8" };
const COLORBLIND: MarkerColors = { bullish: "#3b82f6", bearish: "#f59e0b", neutral: "#94a3b8" };

/**
 * Candlestick pattern markers for the chart (B.17). Fetches detections from /api/charts/patterns when enabled, once
 * per symbol, timeframe and new last bar; the detections themselves come from the quant engine, never the browser.
 */
export function useChartPatterns(opts: { enabled: boolean; symbol: string; tf: string; times: readonly number[]; filter: PatternFilter; colorBlind: boolean }) {
  const { enabled, symbol, tf, times, filter, colorBlind } = opts;
  const [state, setState] = useState<PatternState>({ status: "off" });
  const lastT = times[times.length - 1];

  useEffect(() => {
    if (!enabled || lastT === undefined) {
      Promise.resolve().then(() => setState({ status: "off" }));
      return;
    }
    const ctl = new AbortController();
    Promise.resolve().then(() => setState({ status: "loading" }));
    fetch(`/api/charts/patterns?${new URLSearchParams({ symbol, tf })}`, { signal: ctl.signal, credentials: "same-origin" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!r.ok) {
          const msg = r.status === 401 ? "Sign in to see pattern markers." : typeof j.error === "string" ? j.error : `Pattern detection failed (${r.status}).`;
          setState({ status: "error", message: msg });
          return;
        }
        setState({
          status: "ok",
          detections: (j.detections as CandleDetection[]) ?? [],
          asOf: Number(j.asOf),
          bars: Number(j.bars),
          excludedFormingBars: Number(j.excludedFormingBars ?? 0),
          evaluationNote: String(j.evaluationNote ?? ""),
          disclaimer: String(j.disclaimer ?? ""),
          cached: Boolean((j.engine as { cached?: boolean } | undefined)?.cached),
        });
      })
      .catch((e: unknown) => {
        if ((e as { name?: string }).name !== "AbortError") setState({ status: "error", message: "Pattern detection is unavailable right now." });
      });
    return () => ctl.abort();
  }, [enabled, symbol, tf, lastT]);

  const shown = useMemo(() => (state.status === "ok" ? filterDetections(state.detections, filter) : []), [state, filter]);
  const markers = useMemo(() => (shown.length ? toMarkers(shown, times, colorBlind ? COLORBLIND : COLORS) : undefined), [shown, times, colorBlind]);
  const stats = useMemo(() => summarize(shown), [shown]);
  return { state, shown, markers, stats };
}
