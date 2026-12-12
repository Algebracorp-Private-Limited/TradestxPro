"use client";

import { useEffect, useMemo, useState } from "react";
import type { EngineLayer, Marker } from "../engine";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { barIndexAt, COMPONENT_LABEL, xreversal, type CandleInput, type GammaInput, type OutcomeStats, type XReversalResult } from "@/lib/xchart-pro/studies/xreversal";
import { useChartPatterns } from "./use-chart-patterns";

type Bar = { t: number; o: number; h: number; l: number; c: number; v?: number };
export type XReversalSettings = { minGroups: number; confirmBars: number };
export const DEFAULT_XREVERSAL: XReversalSettings = { minGroups: 2, confirmBars: 5 };

function palette(colorBlind: boolean) {
  return colorBlind ? { top: "#f59e0b", bottom: "#3b82f6" } : { top: "#ef4444", bottom: "#22c55e" };
}

/**
 * XReversal Intelligence on the chart (B.53), from completed bars only. Candlestick detections come from the quant
 * engine (same route as the pattern markers); OI from XInterest and gamma levels from Gamma Exposure when those are on.
 * Trade and depth evidence needs a loaded file and is not taken from the chart.
 */
export function useChartXReversal(o: {
  enabled: boolean; bars: readonly Bar[]; tf: string; symbol: string; settings: XReversalSettings; colorBlind: boolean;
  oi: readonly number[] | null; gamma: GammaInput | null;
}) {
  const { enabled, bars, tf, symbol, settings, colorBlind, oi, gamma } = o;
  const lastT = bars[bars.length - 1]?.t;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000)));
  }, [lastT, enabled]);
  const times = useMemo(() => bars.map((b) => b.t), [bars]);
  const patterns = useChartPatterns({ enabled, kind: "candles", symbol, tf, times, filter: "all", colorBlind });

  const candles: CandleInput[] | undefined = useMemo(() => {
    if (patterns.state.status !== "ok") return undefined;
    const out: CandleInput[] = [];
    for (const d of patterns.state.detections) {
      const i = barIndexAt(times, d.time);
      if (i !== null && times[i] === d.time) out.push({ index: i, direction: d.direction, name: d.name });
    }
    return out;
  }, [patterns.state, times]);

  const result: XReversalResult | null = useMemo(() => {
    if (!enabled || bars.length < 30) return null;
    const n = completedCount(times, tf, now);
    const done = bars.slice(0, n);
    return xreversal(done, {
      oi: oi && oi.length >= n ? oi.slice(0, n) : undefined,
      candles: candles?.filter((c) => c.index < n),
      gamma: gamma && gamma.fromIndex < n ? gamma : null,
    }, { minGroups: settings.minGroups, confirmBars: settings.confirmBars });
  }, [enabled, bars, times, tf, now, oi, candles, gamma, settings.minGroups, settings.confirmBars]);

  const pal = palette(colorBlind);
  const markers: Marker[] = useMemo(() => (result ? result.formations.slice(-120).map((f) => ({
    index: f.index,
    text: `XRev ${f.score}${f.state === "confirmed" ? " ✓" : f.state === "invalidated" ? " ✕" : f.state === "expired" ? " ·" : ""}`,
    color: pal[f.side],
    position: f.side === "top" ? ("above" as const) : ("below" as const),
  })) : []), [result, pal]);

  const layer: EngineLayer | null = useMemo(() => {
    if (!result || !result.formations.length) return null;
    const xs = result.formations.slice(-120);
    return {
      pane: "main",
      z: "above",
      draw(api) {
        const { ctx } = api;
        ctx.save();
        ctx.lineWidth = 1;
        for (const f of xs) {
          const end = f.outcomeAt ?? f.endedAt ?? f.confirmedAt ?? Math.min(result.bars - 1, f.index + result.options.confirmBars);
          if (end < api.from || f.from > api.to) continue;
          const x0 = api.xOfIndex(f.from), x1 = api.xOfIndex(end);
          ctx.strokeStyle = pal[f.side];
          ctx.setLineDash([]);
          const ye = Math.round(api.yOfPrice(f.extreme)) + 0.5;
          ctx.beginPath(); ctx.moveTo(x0, ye); ctx.lineTo(x1, ye); ctx.stroke(); // invalidation (extreme)
          ctx.setLineDash([4, 3]);
          const yt = Math.round(api.yOfPrice(f.trigger)) + 0.5;
          ctx.beginPath(); ctx.moveTo(x0, yt); ctx.lineTo(x1, yt); ctx.stroke(); // confirmation trigger
          if (f.target !== null && f.confirmedAt !== null) {
            ctx.setLineDash([1, 3]);
            const yg = Math.round(api.yOfPrice(f.target)) + 0.5;
            ctx.beginPath(); ctx.moveTo(api.xOfIndex(f.confirmedAt), yg); ctx.lineTo(x1, yg); ctx.stroke(); // conditional target
          }
        }
        ctx.restore();
      },
    };
  }, [result, pal]);

  return { result, markers, layer, candleState: patterns.state.status === "error" ? patterns.state.message : null };
}

function share(s: OutcomeStats): string {
  const decided = s.target + s.invalidated + s.ambiguous + s.neither;
  if (!decided) return "no decided cases yet";
  return `reached the target in ${s.target}/${decided} (${Math.round(100 * s.targetShare!)}%, 95% interval ${Math.round(100 * s.ci![0])}–${Math.round(100 * s.ci![1])}%)`;
}

/** Summary strip under the chart. */
export function XReversalStrip({ result, settings, onSettings, onClose, candleNote }: { result: XReversalResult | null; settings: XReversalSettings; onSettings(s: XReversalSettings): void; onClose(): void; candleNote: string | null }) {
  const sel = "h-6 rounded border border-line bg-panel-2 px-1 text-[11px]";
  const last = result?.formations[result.formations.length - 1];
  return (
    <div data-testid="xreversal-strip" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-3 py-1.5 text-[11px]">
      <span className="font-semibold">XReversal</span>
      <label className="inline-flex items-center gap-1 text-muted">Needs evidence from
        <select aria-label="Minimum evidence groups" className={sel} value={settings.minGroups} onChange={(e) => onSettings({ ...settings, minGroups: Number(e.target.value) })}>
          {[2, 3, 4].map((v) => <option key={v} value={v}>{v} groups</option>)}
        </select>
      </label>
      <label className="inline-flex items-center gap-1 text-muted">Confirm within
        <select aria-label="Confirmation bars" className={sel} value={settings.confirmBars} onChange={(e) => onSettings({ ...settings, confirmBars: Number(e.target.value) })}>
          {[3, 5, 10].map((v) => <option key={v} value={v}>{v} bars</option>)}
        </select>
      </label>
      {result ? (
        <>
          <span data-testid="xreversal-summary" className="text-soft">
            {result.formations.length} formation{result.formations.length === 1 ? "" : "s"} · {result.formations.filter((f) => f.confirmedAt !== null).length} confirmed · confirmed ones {share(result.stats.formations)} · every new 20-bar extreme (baseline) {share(result.stats.baseline)}
          </span>
          {last && <span className="text-soft">Latest: {last.side === "top" ? "top" : "bottom"} at {last.extreme}, {last.state}, evidence: {last.evidence.map((e) => COMPONENT_LABEL[e.kind]).join(", ")}</span>}
          <span data-testid="xreversal-components" className="text-muted">
            Components: {result.components.map((c) => `${COMPONENT_LABEL[c.kind]} ${c.available ? c.count : "—"}`).join(" · ")}
          </span>
          <span className="text-muted">Unavailable: {result.components.filter((c) => !c.available).map((c) => `${COMPONENT_LABEL[c.kind]} (${c.kind === "candlestick" && candleNote ? candleNote : c.reason})`).join("; ") || "none"}.</span>
        </>
      ) : <span className="text-muted">Needs at least 30 completed bars.</span>}
      <span className="text-muted">Original TradestXPro study. Score = distinct evidence groups, not a probability. Solid line: invalidation; dashed: confirmation; dotted: prior swing target. Modelled gamma is not dealer positioning.</span>
      <button onClick={onClose} aria-label="Close XReversal" className="ml-auto text-muted hover:text-white">✕</button>
    </div>
  );
}
