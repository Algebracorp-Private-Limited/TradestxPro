"use client";

import { useEffect, useMemo, useState } from "react";
import { filterDetections, summarize, toMarkers, type MarkerColors, type PatternDetection, type PatternFilter, type PatternKind } from "@/lib/xchart-pro/pattern-markers";

export type PatternState =
  | { status: "off" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ok"; kind: PatternKind; detections: PatternDetection[]; asOf: number; bars: number; excludedFormingBars: number; evaluationNote: string; disclaimer: string; cached: boolean };

const COLORS: MarkerColors = { bullish: "#22c55e", bearish: "#ef4444", neutral: "#94a3b8" };
const COLORBLIND: MarkerColors = { bullish: "#3b82f6", bearish: "#f59e0b", neutral: "#94a3b8" };

/**
 * Pattern markers for the chart: candlestick (B.17) or chart, harmonic and structure patterns (B.18). Fetches detections
 * from /api/charts/patterns when enabled, once per symbol, timeframe, kind and new last bar; the detections themselves
 * come from the quant engine, never the browser.
 */
export function useChartPatterns(opts: { enabled: boolean; kind: PatternKind; symbol: string; tf: string; times: readonly number[]; filter: PatternFilter; colorBlind: boolean; /** Bar replay: detect on bars up to this time only (B.27). */ asOf?: number | null }) {
  const { enabled, kind, symbol, tf, times, filter, colorBlind, asOf = null } = opts;
  const [state, setState] = useState<PatternState>({ status: "off" });
  const lastT = times[times.length - 1];

  useEffect(() => {
    if (!enabled || lastT === undefined) {
      Promise.resolve().then(() => setState({ status: "off" }));
      return;
    }
    const ctl = new AbortController();
    Promise.resolve().then(() => setState({ status: "loading" }));
    const q = new URLSearchParams({ symbol, tf, kind });
    if (asOf !== null) q.set("asOf", String(asOf));
    fetch(`/api/charts/patterns?${q}`, { signal: ctl.signal, credentials: "same-origin" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!r.ok) {
          const msg = r.status === 401 ? "Sign in to see pattern markers." : typeof j.error === "string" ? j.error : `Pattern detection failed (${r.status}).`;
          setState({ status: "error", message: msg });
          return;
        }
        setState({
          status: "ok",
          kind,
          detections: (j.detections as PatternDetection[]) ?? [],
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
  }, [enabled, kind, symbol, tf, asOf === null ? lastT : asOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (state.status === "ok" ? filterDetections(state.detections, filter) : []), [state, filter]);
  const markers = useMemo(() => (shown.length ? toMarkers(shown, times, colorBlind ? COLORBLIND : COLORS) : undefined), [shown, times, colorBlind]);
  const stats = useMemo(() => summarize(shown), [shown]);
  return { state, shown, markers, stats };
}
