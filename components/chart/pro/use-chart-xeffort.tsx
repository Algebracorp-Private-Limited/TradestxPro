"use client";

import { useEffect, useMemo, useState } from "react";
import type { Marker } from "../engine";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { xeffort, type EffortBar, type XEffortResult } from "@/lib/xchart-pro/studies/xeffort";

type Bar = { t: number; o: number; h: number; l: number; c: number; v?: number };
export type XEffortSettings = { lookback: number; proxyVolPct: number };
export const DEFAULT_XEFFORT: XEffortSettings = { lookback: 50, proxyVolPct: 90 };

const COL = { proxy: "#A16207", efficient: "#14b8a6", inefficient: "#94a3b8" };

/**
 * XEffort Intelligence on the chart (B.58), from completed bars only. Futures OI (aligned to daily bars by XInterest)
 * adds OI-adjusted movement; delta efficiency and liquidity resistance need trade-level and depth files and are
 * reported as unavailable on OHLCV charts.
 */
export function useChartXEffort(o: { enabled: boolean; bars: readonly Bar[]; tf: string; settings: XEffortSettings; oi?: readonly number[] | null }) {
  const { enabled, bars, tf, settings, oi } = o;
  const lastT = bars[bars.length - 1]?.t;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000)));
  }, [lastT, enabled]);
  const result: XEffortResult | null = useMemo(() => {
    if (!enabled) return null;
    const n = completedCount(bars.map((b) => b.t), tf, now);
    const done = bars.slice(0, n).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? NaN }));
    const oiDone = oi && oi.length === bars.length ? oi.slice(0, n) : null;
    return xeffort(done, { oi: oiDone }, { lookback: settings.lookback, minSamples: Math.min(20, settings.lookback), proxyVolPct: settings.proxyVolPct });
  }, [enabled, bars, tf, now, oi, settings.lookback, settings.proxyVolPct]);
  const ok = result?.status === "ok" ? result : null;

  const markers: Marker[] = useMemo(() => {
    if (!ok) return [];
    return ok.proxies.slice(-40).map((p) => ({ index: p.index, text: "abs?", color: COL.proxy, position: "below" as const }));
  }, [ok]);

  return { result, markers, layer: null };
}

const num = (x: number | null, d = 2) => (x === null ? "—" : x.toFixed(d));
const sci = (x: number | null) => (x === null ? "—" : x.toExponential(2));
function barText(b: EffortBar): string {
  if (b.percentile === null) return `unavailable (${b.reason ?? "no ratio"})`;
  return `move ${num(b.move)} on volume ${b.volume.toLocaleString("en-IN")}: ${sci(b.raw)} per unit, ${num(b.efficiency)}× the median, percentile ${num(b.percentile, 1)} (${b.cls})`;
}

/** Summary strip under the chart. */
export function XEffortStrip({ result, settings, onSettings, onClose }: { result: XEffortResult | null; settings: XEffortSettings; onSettings(s: XEffortSettings): void; onClose(): void }) {
  const sel = "h-6 rounded border border-line bg-panel-2 px-1 text-[11px]";
  const ok = result?.status === "ok" ? result : null;
  const last = ok?.last ?? null;
  const lp = ok?.proxies[ok.proxies.length - 1] ?? null;
  return (
    <div data-testid="xeffort-strip" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-3 py-1.5 text-[11px]">
      <span className="font-semibold">XEffort Intelligence</span>
      <label className="inline-flex items-center gap-1 text-muted">Lookback
        <select aria-label="Lookback bars" className={sel} value={settings.lookback} onChange={(e) => onSettings({ ...settings, lookback: Number(e.target.value) })}>
          {[20, 50, 100, 250].map((v) => <option key={v} value={v}>{v} bars</option>)}
        </select>
      </label>
      <label className="inline-flex items-center gap-1 text-muted">Proxy volume
        <select aria-label="Proxy volume percentile" className={sel} value={settings.proxyVolPct} onChange={(e) => onSettings({ ...settings, proxyVolPct: Number(e.target.value) })}>
          {[80, 85, 90, 95].map((v) => <option key={v} value={v}>≥ p{v}</option>)}
        </select>
      </label>
      {ok ? (
        <>
          {last && <span data-testid="xeffort-last" className="text-soft">Last completed bar: {barText(last)}.{last.oiPct !== null ? ` OI-adjusted movement ${sci(last.oiMove)} per contract, percentile ${num(last.oiPct, 1)}.` : ""}</span>}
          <span data-testid="xeffort-summary" className="text-muted">
            {ok.summary.scored} bars ranked: {ok.summary.efficient} efficient (≥ p{ok.options.efficientPct}), {ok.summary.inefficient} inefficient (≤ p{ok.options.inefficientPct}, effort without result); {ok.summary.unavailable} bars unavailable (zero or thin volume).
          </span>
          <span data-testid="xeffort-proxies" className="text-soft">
            {ok.proxies.length} absorption proxies (OHLCV: volume ≥ p{ok.options.proxyVolPct}, range ≤ {ok.options.proxyRangeAtr}×ATR){lp ? `; latest bar ${lp.index}, volume p${num(lp.volumePct, 1)}, range ${num(lp.rangeAtr)}×ATR` : ""}. A proxy, not observed absorption.
          </span>
          <span className="text-muted">Unavailable: {ok.components.filter((c) => !c.available).map((c) => `${c.label} (${c.reason})`).join("; ") || "none"}.</span>
        </>
      ) : <span className="text-muted">{result?.status === "unavailable" ? result.reason : "Waiting for bars."}</span>}
      <span className="text-muted">Original TradestXPro study. {ok?.label ?? ""} Markers: abs? = absorption proxy.</span>
      <button onClick={onClose} aria-label="Close XEffort" className="ml-auto text-muted hover:text-white">✕</button>
    </div>
  );
}
