"use client";

import { useEffect, useMemo, useState } from "react";
import type { Marker } from "../engine";
import { completedCount, tfSeconds } from "@/lib/xchart-pro/pattern-markers";
import { SIGNAL_RULE_BY_ID, type SignalRule } from "@/lib/xchart-pro/signals/registry";
import { evaluateSignals, type Signal } from "@/lib/xchart-pro/signals/evaluate";
import { COLORBLIND_COLORS, DEFAULT_MARKER, effectiveParams, labelFor, modeShows, visibleSignals, type IndicatorRef, type SignalConfig } from "@/lib/xchart-pro/signals/settings";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

export type SignalResult = {
  config: SignalConfig;
  rule: SignalRule;
  params: Record<string, number>;
  /** Every signal of the run (confirmed, plus developing when asked). */
  signals: Signal[];
  status: "ok" | "unavailable" | "off";
  reason?: string;
  stale: boolean;
  completed: number;
};
export type ChartSignals = { results: SignalResult[]; markers: Marker[]; lastCompletedIndex: number; now: number };

const fmtTime = (intraday: boolean) => (t: number) => {
  const d = new Date(t * 1000);
  return intraday ? d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }) : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" });
};

/**
 * Evaluates the chart's signal configs (S.02) in the browser on the loaded bars with the registry's evaluator (S.01).
 * The forming bar is excluded unless a config asks for developing signals, which are drawn hollow and labelled.
 * Signals are evaluated whenever markers or alerts are on, whether or not the linked indicator is drawn.
 */
export function useChartSignals(opts: { configs: readonly SignalConfig[]; indicators: readonly IndicatorRef[]; bars: readonly Bar[]; tf: string; intraday: boolean; colorBlind: boolean }): ChartSignals {
  const { configs, indicators, bars, tf, intraday, colorBlind } = opts;
  // Completion is judged at the time this bar snapshot arrived, never by a running clock: a bar counts as confirmed only
  // in a snapshot fetched after it closed, so a forming bar's interim OHLC is never promoted to a confirmed signal.
  // Until the arrival time is recorded the previous (earlier) time applies, which can only confirm fewer bars.
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000)));
  }, [bars]);
  return useMemo(() => {
    const n = bars.length ? completedCount(bars.map((b) => b.t), tf, now) : 0;
    const barSeconds = tfSeconds(tf);
    const results: SignalResult[] = [];
    const markers: Marker[] = [];
    const fmt = fmtTime(intraday);
    for (const c of configs) {
      const rule = SIGNAL_RULE_BY_ID[c.ruleId];
      if (!rule) continue;
      const params = effectiveParams(c, indicators);
      const shows = modeShows(c.mode);
      if (!c.enabled || (!shows.markers && !shows.alerts) || !bars.length) {
        results.push({ config: c, rule, params, signals: [], status: "off", stale: false, completed: n });
        continue;
      }
      const r = evaluateSignals(rule, bars, { params, completed: n, includeDeveloping: c.includeDeveloping, cooldownBars: c.cooldownBars, suppressDuplicates: c.suppressDuplicates, intraday, barSeconds, now });
      if (r.status !== "ok") {
        results.push({ config: c, rule, params, signals: [], status: "unavailable", reason: r.reason, stale: false, completed: n });
        continue;
      }
      results.push({ config: c, rule, params, signals: r.value.signals, status: "ok", stale: r.value.stale, completed: r.value.completed });
      if (!shows.markers) continue;
      const usesDefault = c.marker.colors.bullish === DEFAULT_MARKER.colors.bullish && c.marker.colors.bearish === DEFAULT_MARKER.colors.bearish;
      const colors = colorBlind && usesDefault ? COLORBLIND_COLORS : c.marker.colors;
      for (const s of visibleSignals(c, r.value.signals).slice(-300)) {
        const below = c.marker.placement === "below" || (c.marker.placement === "auto" && s.direction === "bullish");
        markers.push({ index: s.index, text: labelFor(c, rule, s, fmt), color: colors[s.direction], position: below ? "below" : "above", shape: c.marker.shape, size: c.marker.size, hollow: s.status === "developing" });
      }
    }
    return { results, markers, lastCompletedIndex: n - 1, now };
  }, [configs, indicators, bars, tf, intraday, colorBlind, now]);
}
