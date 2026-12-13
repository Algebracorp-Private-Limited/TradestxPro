"use client";

import { useEffect, useMemo, useState } from "react";
import type { EngineLayer, Marker } from "../engine";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { FAMILY_LABEL, xsmartzones, zonePeriod, type SnapshotFactor, type TestStats, type XSZResult, type ZoneState } from "@/lib/xchart-pro/studies/xsmartzones";

type Bar = { t: number; o: number; h: number; l: number; c: number; v?: number };
export type XSmartZonesSettings = { minGroups: number; tolAtr: number; showEnded: boolean };
export const DEFAULT_XSMARTZONES: XSmartZonesSettings = { minGroups: 2, tolAtr: 0.25, showEnded: false };

function palette(colorBlind: boolean): Record<ZoneState, string> {
  return colorBlind
    ? { forming: "#94a3b8", active: "#3b82f6", tested: "#f59e0b", invalidated: "#64748b", expired: "#94a3b8" }
    : { forming: "#94a3b8", active: "#14b8a6", tested: "#22c55e", invalidated: "#64748b", expired: "#94a3b8" };
}

/**
 * XSmart Zones on the chart (B.57), from completed bars only. Strike OI (XInterest, daily) and modelled gamma levels
 * (Gamma Exposure) join as snapshot factors at the last bar when those modules are on. Footprint imbalances and resting
 * liquidity need a loaded file and are not taken from the chart.
 */
export function useChartXSmartZones(o: { enabled: boolean; bars: readonly Bar[]; tf: string; settings: XSmartZonesSettings; colorBlind: boolean; snapshots: readonly SnapshotFactor[] }) {
  const { enabled, bars, tf, settings, colorBlind, snapshots } = o;
  const lastT = bars[bars.length - 1]?.t;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000)));
  }, [lastT, enabled]);

  const period = zonePeriod(tf);
  const result: XSZResult | null = useMemo(() => {
    if (!enabled) return null;
    if (!period) return { status: "unavailable", reason: "Use an intraday or daily timeframe (period levels come from IST sessions or months)." };
    const n = completedCount(bars.map((b) => b.t), tf, now);
    const done = bars.slice(0, n).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? NaN }));
    return xsmartzones(done, { period, snapshots: snapshots.map((s) => ({ ...s, index: n - 1 })) }, { minGroups: settings.minGroups, tolAtr: settings.tolAtr });
  }, [enabled, period, bars, tf, now, snapshots, settings.minGroups, settings.tolAtr]);

  const pal = palette(colorBlind);
  const ok = result?.status === "ok" ? result : null;
  const shown = useMemo(() => (ok ? ok.zones.filter((z) => settings.showEnded || z.endedAt === null).slice(-40) : []), [ok, settings.showEnded]);

  const markers: Marker[] = useMemo(() => {
    const out: Marker[] = [];
    for (const z of shown) {
      if (z.activeAt !== null) out.push({ index: z.activeAt, text: `S${z.id} ${z.score}`, color: pal.active, position: z.role === "resistance" ? "above" : "below" });
      if (z.endedAt !== null && z.state === "invalidated") out.push({ index: z.endedAt, text: `S${z.id} ✕`, color: pal.invalidated, position: z.role === "resistance" ? "above" : "below" });
    }
    return out;
  }, [shown, pal]);

  const layer: EngineLayer | null = useMemo(() => {
    if (!ok || !shown.length) return null;
    const last = ok.bars - 1;
    return {
      pane: "main",
      z: "below",
      draw(api) {
        const { ctx } = api;
        ctx.save();
        ctx.lineWidth = 1;
        for (const z of shown) {
          const start = z.activeAt ?? z.formedAt, end = z.endedAt ?? last;
          if (end < api.from || start > api.to) continue;
          const col = pal[z.state];
          // The band can widen as factors join: draw each band from the bar it was known.
          const bands = z.bands.filter((b, k) => (z.bands[k + 1]?.from ?? Infinity) > start);
          bands.forEach((b, k) => {
            const x0 = api.xOfIndex(Math.max(b.from, start)), x1 = api.xOfIndex(bands[k + 1] ? bands[k + 1].from : end);
            const y0 = api.yOfPrice(b.hi), y1 = api.yOfPrice(b.lo);
            ctx.globalAlpha = z.endedAt !== null ? 0.07 : 0.08 + 0.2 * (z.score / 100);
            ctx.fillStyle = col;
            ctx.fillRect(x0, Math.min(y0, y1), Math.max(1, x1 - x0), Math.abs(y1 - y0));
            ctx.globalAlpha = 0.75;
            ctx.strokeStyle = col;
            ctx.setLineDash(z.endedAt !== null ? [3, 3] : []);
            ctx.strokeRect(x0 + 0.5, Math.min(y0, y1) + 0.5, Math.max(1, x1 - x0), Math.abs(y1 - y0));
          });
        }
        ctx.restore();
      },
    };
  }, [ok, shown, pal]);

  return { result, markers, layer };
}

function share(s: TestStats): string {
  const d = s.held + s.broken;
  if (!d) return `${s.n} test${s.n === 1 ? "" : "s"}, none decided`;
  return `held ${s.held}/${d} (${Math.round(100 * s.heldShare!)}%, 95% interval ${Math.round(100 * s.ci![0])}–${Math.round(100 * s.ci![1])}%)`;
}

/** Summary strip under the chart. */
export function XSmartZonesStrip({ result, settings, onSettings, onClose, lastClose }: { result: XSZResult | null; settings: XSmartZonesSettings; onSettings(s: XSmartZonesSettings): void; onClose(): void; lastClose: number | null }) {
  const sel = "h-6 rounded border border-line bg-panel-2 px-1 text-[11px]";
  const ok = result?.status === "ok" ? result : null;
  const live = ok ? ok.zones.filter((z) => z.endedAt === null) : [];
  const near = lastClose === null ? live.slice(-3) : [...live].sort((a, b) => Math.abs((a.lo + a.hi) / 2 - lastClose) - Math.abs((b.lo + b.hi) / 2 - lastClose)).slice(0, 3);
  const states = ok ? (["active", "tested", "invalidated", "expired"] as ZoneState[]).map((s) => `${ok.zones.filter((z) => z.state === s).length} ${s}`).join(" · ") : "";
  return (
    <div data-testid="xsmartzones-strip" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-3 py-1.5 text-[11px]">
      <span className="font-semibold">XSmart Zones</span>
      <label className="inline-flex items-center gap-1 text-muted">Factor groups ≥
        <select aria-label="Minimum factor groups" className={sel} value={settings.minGroups} onChange={(e) => onSettings({ ...settings, minGroups: Number(e.target.value) })}>
          {[2, 3, 4].map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      </label>
      <label className="inline-flex items-center gap-1 text-muted">Merge within
        <select aria-label="Merge tolerance" className={sel} value={settings.tolAtr} onChange={(e) => onSettings({ ...settings, tolAtr: Number(e.target.value) })}>
          {[0.1, 0.25, 0.5].map((v) => <option key={v} value={v}>{v}×ATR</option>)}
        </select>
      </label>
      <label className="inline-flex items-center gap-1 text-muted">
        <input type="checkbox" aria-label="Show ended zones" checked={settings.showEnded} onChange={(e) => onSettings({ ...settings, showEnded: e.target.checked })} /> ended zones
      </label>
      {ok ? (
        <>
          <span data-testid="xsmartzones-summary" className="text-soft">
            {ok.zones.length} zone{ok.zones.length === 1 ? "" : "s"} from {ok.factors} factors: {states} · zone tests {share(ok.stats.zones)} · random-level controls {share(ok.stats.controls)}
          </span>
          {near.length > 0 && (
            <span data-testid="xsmartzones-nearest" className="text-soft">Nearest live: {near.map((z) => `S${z.id} ${z.lo.toFixed(2)}–${z.hi.toFixed(2)} ${z.role ?? "undecided"} ${z.state}, strength ${z.score} (${z.groups.join(", ")}${z.mtfAt !== null ? ", higher timeframe" : ""}); ends on ${z.invalidation}`).join(" | ")}</span>
          )}
          <span data-testid="xsmartzones-components" className="text-muted">
            Factors: {ok.components.map((c) => `${c.label} ${c.available ? c.count : "—"}`).join(" · ")}
          </span>
          <span className="text-muted">Unavailable: {ok.components.filter((c) => !c.available).map((c) => `${FAMILY_LABEL[c.id]} (${c.reason})`).join("; ") || "none"}.</span>
        </>
      ) : <span className="text-muted">{result?.status === "unavailable" ? result.reason : "Waiting for bars."}</span>}
      <span className="text-muted">Original TradestXPro study. {ok?.label ?? ""} Shaded bands: zones (colour = state, opacity = strength, dashed = ended).</span>
      <button onClick={onClose} aria-label="Close XSmart Zones" className="ml-auto text-muted hover:text-white">✕</button>
    </div>
  );
}
