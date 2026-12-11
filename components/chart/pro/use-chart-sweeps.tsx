"use client";

import { useEffect, useMemo, useState } from "react";
import type { EngineLayer, Marker } from "../engine";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { stopRunSweeps, type SweepSummary } from "@/lib/xchart-pro/liquidity/sweeps";

type Bar = { t: number; o: number; h: number; l: number; c: number; v?: number };
export type SweepSettings = { lookback: number; minPenAtr: number };
export const DEFAULT_SWEEPS: SweepSettings = { lookback: 20, minPenAtr: 0 };

function palette(colorBlind: boolean) {
  return colorBlind ? { high: "#f59e0b", low: "#3b82f6" } : { high: "#ef4444", low: "#22c55e" };
}

/**
 * Stop-run sweeps on the chart (B.41), from completed bars only (a forming bar can still close anywhere). Marker at
 * the confirmation bar, a dotted segment at the swept level from the bar that set it.
 */
export function useChartSweeps(o: { enabled: boolean; bars: readonly Bar[]; tf: string; settings: SweepSettings; colorBlind: boolean }) {
  const { enabled, bars, tf, settings, colorBlind } = o;
  const lastT = bars[bars.length - 1]?.t;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000)));
  }, [lastT, enabled]);

  const summary: SweepSummary | null = useMemo(() => {
    if (!enabled || bars.length < settings.lookback + 2) return null;
    const n = completedCount(bars.map((b) => b.t), tf, now);
    return stopRunSweeps(bars.slice(0, n), { lookback: settings.lookback, minPenAtr: settings.minPenAtr });
  }, [enabled, bars, tf, now, settings.lookback, settings.minPenAtr]);

  const pal = palette(colorBlind);
  const markers: Marker[] = useMemo(() => (summary ? summary.sweeps.slice(-150).map((s) => (s.kind === "high-sweep"
    ? { index: s.confirmIndex, text: "Sweep H", color: pal.high, position: "above" as const }
    : { index: s.confirmIndex, text: "Sweep L", color: pal.low, position: "below" as const })) : []), [summary, pal.high, pal.low]);

  const layer: EngineLayer | null = useMemo(() => {
    if (!summary || !summary.sweeps.length) return null;
    const xs = summary.sweeps.slice(-150);
    return {
      pane: "main",
      z: "above",
      draw(api) {
        const { ctx } = api;
        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.lineWidth = 1;
        for (const s of xs) {
          if (s.confirmIndex < api.from || s.levelIndex > api.to) continue;
          const y = Math.round(api.yOfPrice(s.level)) + 0.5;
          ctx.strokeStyle = s.kind === "high-sweep" ? pal.high : pal.low;
          ctx.beginPath(); ctx.moveTo(api.xOfIndex(s.levelIndex), y); ctx.lineTo(api.xOfIndex(s.confirmIndex), y); ctx.stroke();
        }
        ctx.restore();
      },
    };
  }, [summary, pal.high, pal.low]);

  return { summary, markers, layer };
}

/** Summary strip under the chart. */
export function SweepStrip({ summary, settings, onSettings, onClose }: { summary: SweepSummary | null; settings: SweepSettings; onSettings(s: SweepSettings): void; onClose(): void }) {
  const sel = "h-6 rounded border border-line bg-panel-2 px-1 text-[11px]";
  const o = summary?.outcomes;
  const done = o ? o["followed-through"] + o["re-broken"] + o.ambiguous + o.neither : 0;
  return (
    <div data-testid="sweep-strip" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-3 py-1.5 text-[11px]">
      <span className="font-semibold">Stop-run sweeps</span>
      <label className="inline-flex items-center gap-1 text-muted">Prior extreme of
        <select aria-label="Sweep lookback" className={sel} value={settings.lookback} onChange={(e) => onSettings({ ...settings, lookback: Number(e.target.value) })}>
          {[10, 20, 50, 100].map((v) => <option key={v} value={v}>{v} bars</option>)}
        </select>
      </label>
      <label className="inline-flex items-center gap-1 text-muted">Beyond it by at least
        <select aria-label="Minimum penetration" className={sel} value={settings.minPenAtr} onChange={(e) => onSettings({ ...settings, minPenAtr: Number(e.target.value) })}>
          {[0, 0.1, 0.25, 0.5].map((v) => <option key={v} value={v}>{v === 0 ? "any amount" : `${v} ATR`}</option>)}
        </select>
      </label>
      {summary ? (
        <span data-testid="sweep-summary" className="text-soft">
          {summary.counts.high} above highs · {summary.counts.low} below lows
          {done > 0 && <> · within {summary.options.outcomeBars} bars: moved 1 ATR back {o!["followed-through"]}/{done}, traded beyond the sweep {o!["re-broken"]}/{done}{o!.ambiguous ? `, both in one bar ${o!.ambiguous}` : ""}, neither {o!.neither}</>}
          {o!.pending ? ` · ${o!.pending} too recent` : ""}
        </span>
      ) : <span className="text-muted">Needs more completed bars.</span>}
      <span className="text-muted">Price traded beyond a prior extreme and closed back inside. Stops may rest there; bars do not show them. Counts are this chart&apos;s history, not probabilities.</span>
      <button onClick={onClose} aria-label="Close stop-run sweeps" className="ml-auto text-muted hover:text-white">✕</button>
    </div>
  );
}
