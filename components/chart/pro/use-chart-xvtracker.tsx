"use client";

import { useEffect, useMemo, useState } from "react";
import type { EngineLayer, Marker } from "../engine";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { trackerPeriod, xvtracker, type TestStats, type XVTrackerResult, type ZoneState } from "@/lib/xchart-pro/studies/xvtracker";

type Bar = { t: number; o: number; h: number; l: number; c: number; v?: number };
export type XVTrackerSettings = { minConcentration: number; maxGap: number };
export const DEFAULT_XVTRACKER: XVTrackerSettings = { minConcentration: 1.3, maxGap: 2 };

function palette(colorBlind: boolean): Record<ZoneState, string> {
  return colorBlind
    ? { forming: "#94a3b8", confirmed: "#3b82f6", tested: "#f59e0b", weakened: "#a855f7", invalidated: "#64748b" }
    : { forming: "#94a3b8", confirmed: "#0ea5e9", tested: "#22c55e", weakened: "#f59e0b", invalidated: "#64748b" };
}

/**
 * XVolume Tracker on the chart (B.55), from completed bars only (it is causal, so it also runs during replay on the
 * replayed bars). OI comes from XInterest when that is on (daily bars of an F&O underlying). Footprint imbalances need
 * a loaded trades file and are not taken from the chart.
 */
export function useChartXVTracker(o: { enabled: boolean; bars: readonly Bar[]; tf: string; settings: XVTrackerSettings; colorBlind: boolean; oi: readonly number[] | null }) {
  const { enabled, bars, tf, settings, colorBlind, oi } = o;
  const lastT = bars[bars.length - 1]?.t;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000)));
  }, [lastT, enabled]);

  const period = trackerPeriod(tf);
  const result: XVTrackerResult | null = useMemo(() => {
    if (!enabled) return null;
    if (!period) return { status: "unavailable", reason: "Use an intraday or daily timeframe (zones are built from session or monthly profiles)." };
    const n = completedCount(bars.map((b) => b.t), tf, now);
    const done = bars.slice(0, n).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? NaN }));
    return xvtracker(done, { period, oi: oi && oi.length >= n ? oi.slice(0, n) : null }, { minConcentration: settings.minConcentration, maxGap: settings.maxGap });
  }, [enabled, period, bars, tf, now, oi, settings.minConcentration, settings.maxGap]);

  const pal = palette(colorBlind);
  const ok = result?.status === "ok" ? result : null;

  const markers: Marker[] = useMemo(() => {
    if (!ok) return [];
    const out: Marker[] = [];
    for (const z of ok.zones.slice(-60)) {
      for (const e of z.exhaustion) out.push({ index: e.index, text: `Z${z.id} exh`, color: pal.weakened, position: e.kind === "climax-up" ? "above" : "below" });
      if (z.accumulationAt !== null) out.push({ index: z.accumulationAt, text: `Z${z.id} acc`, color: pal.confirmed, position: "below" });
    }
    return out;
  }, [ok, pal]);

  const layer: EngineLayer | null = useMemo(() => {
    if (!ok || (!ok.zones.length && !ok.untestedPocs.length)) return null;
    const zones = ok.zones.slice(-60), last = ok.bars - 1;
    return {
      pane: "main",
      z: "below",
      draw(api) {
        const { ctx } = api;
        ctx.save();
        ctx.lineWidth = 1;
        for (const z of zones) {
          const end = z.invalidatedAt ?? last;
          if (end < api.from || z.formedAt > api.to) continue;
          // The band follows the zone's latest cluster: draw each member's band from when it was known.
          z.members.forEach((m, k) => {
            const x0 = api.xOfIndex(Math.max(m.knownAt, z.formedAt)), next = z.members[k + 1];
            const x1 = api.xOfIndex(next ? next.knownAt : end);
            const y0 = api.yOfPrice(m.hi), y1 = api.yOfPrice(m.lo);
            ctx.globalAlpha = z.state === "invalidated" ? 0.08 : 0.16;
            ctx.fillStyle = pal[z.state];
            ctx.fillRect(x0, Math.min(y0, y1), Math.max(1, x1 - x0), Math.abs(y1 - y0));
            ctx.globalAlpha = 0.7;
            ctx.strokeStyle = pal[z.state];
            ctx.setLineDash(z.state === "invalidated" ? [3, 3] : []);
            ctx.strokeRect(x0 + 0.5, Math.min(y0, y1) + 0.5, Math.max(1, x1 - x0), Math.abs(y1 - y0));
          });
        }
        ctx.globalAlpha = 0.8;
        ctx.setLineDash([1, 3]);
        ctx.strokeStyle = pal.tested;
        for (const p of ok.untestedPocs) {
          if (p.fromIndex > api.to) continue;
          const y = Math.round(api.yOfPrice(p.price)) + 0.5;
          ctx.beginPath(); ctx.moveTo(api.xOfIndex(p.fromIndex), y); ctx.lineTo(api.xOfIndex(last), y); ctx.stroke();
        }
        ctx.restore();
      },
    };
  }, [ok, pal]);

  return { result, markers, layer };
}

function share(s: TestStats): string {
  const decided = s.held + s.broken;
  if (!decided) return `${s.n} test${s.n === 1 ? "" : "s"}, none decided`;
  return `held ${s.held}/${decided} (${Math.round(100 * s.heldShare!)}%, 95% interval ${Math.round(100 * s.ci![0])}–${Math.round(100 * s.ci![1])}%)`;
}

/** Summary strip under the chart. */
export function XVTrackerStrip({ result, settings, onSettings, onClose, lastClose }: { result: XVTrackerResult | null; settings: XVTrackerSettings; onSettings(s: XVTrackerSettings): void; onClose(): void; lastClose: number | null }) {
  const sel = "h-6 rounded border border-line bg-panel-2 px-1 text-[11px]";
  const ok = result?.status === "ok" ? result : null;
  const live = ok ? ok.zones.filter((z) => z.invalidatedAt === null) : [];
  const near = lastClose === null ? live.slice(-3) : [...live].sort((a, b) => Math.abs((a.lo + a.hi) / 2 - lastClose) - Math.abs((b.lo + b.hi) / 2 - lastClose)).slice(0, 3);
  const states = ok ? (["forming", "confirmed", "tested", "weakened", "invalidated"] as ZoneState[]).map((s) => `${ok.zones.filter((z) => z.state === s).length} ${s}`).join(" · ") : "";
  return (
    <div data-testid="xvtracker-strip" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-3 py-1.5 text-[11px]">
      <span className="font-semibold">XVolume Tracker</span>
      <label className="inline-flex items-center gap-1 text-muted">Cluster concentration ≥
        <select aria-label="Minimum cluster concentration" className={sel} value={settings.minConcentration} onChange={(e) => onSettings({ ...settings, minConcentration: Number(e.target.value) })}>
          {[1.3, 1.6, 2].map((v) => <option key={v} value={v}>{v}×</option>)}
        </select>
      </label>
      <label className="inline-flex items-center gap-1 text-muted">Join within
        <select aria-label="Join gap" className={sel} value={settings.maxGap} onChange={(e) => onSettings({ ...settings, maxGap: Number(e.target.value) })}>
          {[1, 2, 3].map((v) => <option key={v} value={v}>{v} period{v === 1 ? "" : "s"}</option>)}
        </select>
      </label>
      {ok ? (
        <>
          <span data-testid="xvtracker-summary" className="text-soft">
            {ok.zones.length} zone{ok.zones.length === 1 ? "" : "s"} from {ok.clusters.length} cluster{ok.clusters.length === 1 ? "" : "s"} ({ok.period === "session" ? "session" : "monthly"} profiles): {states} · zone tests {share(ok.stats.zones)} · baseline bands {share(ok.stats.baseline)}
          </span>
          {near.length > 0 && (
            <span className="text-soft">Nearest live: {near.map((z) => `Z${z.id} ${z.lo.toFixed(2)}–${z.hi.toFixed(2)} ${z.state}, ${z.members.length} period${z.members.length === 1 ? "" : "s"}${z.drift ? `, drift ${z.drift > 0 ? "+" : ""}${z.drift}%` : ""}${z.mtf.length ? `, on ${z.mtf.join("/")}-bar composites` : ""}${z.oi ? (z.oi.confirmed ? ", OI rose in zone" : ", OI did not rise in zone") : ""}`).join("; ")}</span>
          )}
          <span data-testid="xvtracker-components" className="text-muted">
            Components: {ok.components.map((c) => `${c.label} ${c.available ? c.count : "—"}`).join(" · ")} · untested POCs {ok.untestedPocs.length}
          </span>
          <span className="text-muted">Unavailable: {ok.components.filter((c) => !c.available).map((c) => `${c.label} (${c.reason})`).join("; ") || "none"}.</span>
        </>
      ) : <span className="text-muted">{result?.status === "unavailable" ? result.reason : "Waiting for bars."}</span>}
      <span className="text-muted">Original TradestXPro study. {ok?.label ?? ""} Shaded bands: zones (colour = state, dashed = invalidated); dotted lines: untested POCs. OI does not show who traded.</span>
      <button onClick={onClose} aria-label="Close XVolume Tracker" className="ml-auto text-muted hover:text-white">✕</button>
    </div>
  );
}
