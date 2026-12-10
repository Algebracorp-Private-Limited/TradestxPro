"use client";

import { useEffect, useMemo, useState } from "react";
import type { EngineLayer, Marker } from "../engine";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { xvolumeSummary, type ProfilePeriod, type XVBar, type XVolumeSummary } from "@/lib/xchart-pro/analytics/xvolume";

export type XVolumeSettings = { period: ProfilePeriod | null; valueArea: boolean; naked: boolean; events: boolean };
export const DEFAULT_XVOLUME: XVolumeSettings = { period: null, valueArea: true, naked: true, events: false };

const C = { bar: "rgba(234,88,12,0.22)", va: "rgba(234,88,12,0.42)", poc: "#EA580C", vaLine: "rgba(234,88,12,0.75)", naked: "#F59E0B" };
const EVENT = { spike: "#EA580C", "climax-up": "#22c55e", "climax-down": "#ef4444", "dry-up": "#94a3b8" } as const;
const EVENT_CB = { spike: "#EA580C", "climax-up": "#3b82f6", "climax-down": "#f59e0b", "dry-up": "#94a3b8" } as const;
const EVENT_TEXT = { spike: "Vol↑", "climax-up": "Climax↑", "climax-down": "Climax↓", "dry-up": "Vol↓" } as const;

/**
 * XVolume Intelligence on the chart (B.23): periodic OHLCV-approximated volume profiles drawn behind the candles, naked
 * (untested) prior POCs and statistical volume-event markers. Events use completed bars only (a forming bar's volume is
 * partial); the developing profile includes the forming bar and is labelled as developing.
 */
export function useChartXVolume(o: { enabled: boolean; settings: XVolumeSettings; bars: readonly XVBar[]; tf: string; intraday: boolean; colorBlind: boolean }) {
  const { enabled, settings, bars, tf, intraday, colorBlind } = o;
  const lastT = bars[bars.length - 1]?.t;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000)));
  }, [lastT, enabled]);

  const summary: XVolumeSummary | null = useMemo(() => {
    if (!enabled || bars.length < 2) return null;
    const n = completedCount(bars.map((b) => b.t), tf, now);
    const period = settings.period ?? (intraday ? "session" : "month");
    const s = xvolumeSummary(bars, { intraday, period });
    if (s.status !== "ok") return s;
    // Events and relative volume from completed bars only.
    const done = n < bars.length ? xvolumeSummary(bars.slice(0, n), { intraday, period }) : s;
    if (done.status !== "ok") return { ...s, events: [], recentEvents: [], rvol: { bar: NaN, session: NaN, series: [] }, efficiency: NaN };
    return { ...s, events: done.events, recentEvents: done.recentEvents, rvol: done.rvol, efficiency: done.efficiency };
  }, [enabled, bars, tf, now, intraday, settings.period]);

  const layer: EngineLayer | null = useMemo(() => {
    if (!summary || summary.status !== "ok" || !settings.period) return null;
    const periods = summary.periods.filter((q) => q.profile);
    const naked = settings.naked ? summary.naked : [];
    return {
      pane: "main",
      z: "below",
      draw(api) {
        const { ctx } = api;
        ctx.save();
        for (const q of periods) {
          if (q.to < api.from || q.from > api.to) continue;
          const p = q.profile!;
          const x0 = api.xOfIndex(q.from) - api.spacing / 2, x1 = api.xOfIndex(q.to) + api.spacing / 2;
          const span = Math.max(8, (x1 - x0) * 0.6);
          const maxV = Math.max(...p.rows.map((r) => r.volume)) || 1;
          p.rows.forEach((r) => {
            if (!r.volume) return;
            const yTop = api.yOfPrice(r.hi), yBot = api.yOfPrice(r.lo);
            const inVa = settings.valueArea && r.lo >= p.val - 1e-9 && r.hi <= p.vah + 1e-9;
            ctx.fillStyle = inVa ? C.va : C.bar;
            ctx.fillRect(x0, Math.min(yTop, yBot) + 0.5, (r.volume / maxV) * span, Math.max(1, Math.abs(yBot - yTop) - 1));
          });
          const line = (price: number, color: string, dash: number[]) => {
            const y = Math.round(api.yOfPrice(price)) + 0.5;
            ctx.strokeStyle = color; ctx.setLineDash(dash); ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
          };
          line(p.pocPrice, C.poc, q.developing ? [4, 3] : []);
          if (settings.valueArea) { line(p.vah, C.vaLine, [2, 3]); line(p.val, C.vaLine, [2, 3]); }
        }
        ctx.setLineDash([5, 4]);
        for (const nk of naked) {
          if (nk.fromIndex > api.to) continue;
          const y = Math.round(api.yOfPrice(nk.price)) + 0.5;
          ctx.strokeStyle = C.naked; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(Math.max(0, api.xOfIndex(nk.fromIndex)), y); ctx.lineTo(api.pane.width, y); ctx.stroke();
          api.axisLabel(y, "nPOC", C.naked);
        }
        ctx.restore();
      },
    };
  }, [summary, settings.period, settings.valueArea, settings.naked]);

  const markers: Marker[] = useMemo(() => {
    if (!summary || summary.status !== "ok" || !settings.events) return [];
    const pal = colorBlind ? EVENT_CB : EVENT;
    return summary.events.slice(-120).map((e) => ({ index: e.index, text: EVENT_TEXT[e.kind], color: pal[e.kind], position: e.kind === "climax-down" || e.kind === "dry-up" ? "below" : "above" }));
  }, [summary, settings.events, colorBlind]);

  return { summary, layer, markers };
}
