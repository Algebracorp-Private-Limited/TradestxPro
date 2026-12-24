"use client";
// XI.03 optional XIntelligence overlays: owner-only, all OFF by default, saved per workspace. The button and panel
// appear only when the owner-only API answers (everyone else gets a 404 from it and sees nothing).
import { useEffect, useMemo, useState } from "react";
import type { EngineLayer, LayerApi } from "../engine";
import {
  DEFAULT_OVERLAYS, anyOverlayOn, barIndexFor, barStep, lastBarEnd, type OverlayColor, type OverlayDef, type OverlayKey, type OverlayPrefs, type OverlayResult,
} from "@/lib/xchart-pro/xintel-overlays";

type Resp = { ok: true; ws: string; prefs: OverlayPrefs; overlays: OverlayDef[]; result: OverlayResult | null };

const PALETTE: Record<OverlayColor, (api: LayerApi) => string> = {
  up: (a) => a.theme.up, down: (a) => a.theme.down, warn: () => "#f59e0b", data: () => "#0ea5e9", ai: () => "#8b5cf6",
};

/** Index of the last bar at or before `t`, for level and region start points (they extend to the right). */
function barAt(times: number[], t: number): number {
  let lo = 0, hi = times.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

export function overlayLayer(result: OverlayResult | null, times: number[], tf = "1D"): EngineLayer | null {
  if (!result || (!result.markers.length && !result.levels.length && !result.regions.length) || !times.length) return null;
  return {
    pane: "main", z: "above",
    draw(api) {
      const step = barStep(times);
      const daily = step >= 0.9 * 86_400;
      const end = times.length ? lastBarEnd(times, tf) : 0;
      const { ctx } = api;
      const right = api.pane.width;
      ctx.save();
      for (const g of result.regions) {
        const i = barAt(times, g.fromT);
        const x0 = api.xOfIndex(Math.max(0, i));
        const y1 = api.yOfPrice(g.high), y2 = api.yOfPrice(g.low);
        ctx.globalAlpha = 0.12;
        ctx.fillStyle = g.color === "up" ? api.theme.up : api.theme.down;
        ctx.fillRect(x0, Math.min(y1, y2), right - x0, Math.abs(y2 - y1));
        ctx.globalAlpha = 1;
      }
      for (const l of result.levels) {
        const y = api.yOfPrice(l.price);
        const x0 = l.fromT !== undefined ? api.xOfIndex(Math.max(0, barAt(times, l.fromT))) : 0;
        const c = PALETTE[l.color](api);
        ctx.strokeStyle = c;
        ctx.lineWidth = 1;
        ctx.setLineDash(l.overlay === "trailing" ? [2, 3] : [6, 4]);
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(right, y); ctx.stroke();
        ctx.setLineDash([]);
        // Short tag at the right edge, on a background so it stays readable over candles.
        ctx.font = "10px ui-sans-serif, system-ui";
        const w = ctx.measureText(l.short).width + 6;
        ctx.fillStyle = api.theme.bg;
        ctx.fillRect(right - w - 2, y - 12, w, 12);
        ctx.fillStyle = c;
        ctx.fillText(l.short, right - w + 1, y - 3);
        api.axisLabel(y, l.price.toFixed(2), c);
      }
      for (const m of result.markers) {
        // Markers are drawn only inside a loaded candle's interval; session-only events (paper fills) only on daily charts.
        if (m.sessionOnly && !daily) continue;
        const i = barIndexFor(times, m.t, end);
        if (i < 0 || i < api.from || i > api.to) continue;
        const b = api.bar(i);
        if (!b) continue;
        const x = api.xOfIndex(i);
        // Without a price on this chart (an option entry seen on the underlying chart) the marker sits by the bar.
        const y = m.price !== null ? api.yOfPrice(m.price) : m.shape === "up" ? api.yOfPrice(b.l) + 10 : api.yOfPrice(b.h) - 10;
        const c = PALETTE[m.color](api);
        ctx.fillStyle = c;
        ctx.beginPath();
        if (m.shape === "up") { ctx.moveTo(x, y - 6); ctx.lineTo(x - 5, y + 4); ctx.lineTo(x + 5, y + 4); }
        else if (m.shape === "down") { ctx.moveTo(x, y + 6); ctx.lineTo(x - 5, y - 4); ctx.lineTo(x + 5, y - 4); }
        else ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.closePath(); ctx.fill();
        ctx.font = "10px ui-sans-serif, system-ui";
        ctx.fillText(m.short, x + 7, y + 3);
      }
      ctx.restore();
    },
  };
}

/** How often an open chart re-reads the agent's records while any overlay is on (positions, advice, scans change). */
export const OVERLAY_REFRESH_MS = 60_000;

/** Loads the owner's overlay settings and results for this chart. `available` is false for everyone else. */
export function useXIntelOverlays({ symbol, ws, times, tf, rec = null }: { symbol: string; ws: string; times: number[]; tf: string; rec?: number | null }) {
  const key = `${symbol}|${ws}|${rec ?? ""}`;
  // Results are keyed to the instrument and workspace they were fetched for, so a previous chart's results are
  // never drawn on another instrument while (or if) the new request is pending or fails.
  const [got, setGot] = useState<{ key: string; resp: Resp; stale: boolean } | null>(null);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const mine = got && got.key === key ? got : null;
  // A failed refresh keeps the saved preferences (so refresh keeps retrying) but never shows its old results.
  const resp = useMemo(() => (mine ? (mine.stale ? { ...mine.resp, result: null } : mine.resp) : null), [mine]);
  const anyOn = mine ? anyOverlayOn(mine.resp.prefs) : false;
  useEffect(() => {
    let live = true;
    const transient = () => setGot((g) => (g && g.key === key ? { ...g, stale: true } : null));
    fetch(`/api/agent/chart-overlays?ws=${encodeURIComponent(ws)}&symbol=${encodeURIComponent(symbol)}${rec ? `&rec=${rec}` : ""}`, { cache: "no-store" })
      .then(async (r) => {
        if (!live) return;
        // 401 / 403 / 404: not the owner, or agents are off — hide the control entirely.
        if (r.status === 401 || r.status === 403 || r.status === 404) { setAvailable(false); setGot(null); return; }
        if (!r.ok) { transient(); return; }
        const body = (await r.json()) as Resp;
        if (!live) return;
        setAvailable(true);
        setGot({ key, resp: body, stale: false });
      })
      .catch(() => { if (live) transient(); });
    return () => { live = false; };
  }, [symbol, ws, rec, key, tick]);
  // Re-read the records periodically while overlays are on, so a trailed stop or a closed position shows up.
  useEffect(() => {
    if (!anyOn) return;
    const id = setInterval(() => { if (document.visibilityState === "visible") setTick((n) => n + 1); }, OVERLAY_REFRESH_MS);
    return () => clearInterval(id);
  }, [anyOn, key]);
  const prefs = resp?.prefs ?? DEFAULT_OVERLAYS;
  const save = async (next: OverlayPrefs) => {
    setBusy(true);
    setGot((g) => (g && g.key === key ? { ...g, resp: { ...g.resp, prefs: next } } : g));
    try {
      await fetch("/api/agent/chart-overlays", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ws, prefs: next }) });
    } finally {
      setBusy(false);
      setTick((n) => n + 1);
    }
  };
  const layer = useMemo(
    () => (available && resp && anyOverlayOn(resp.prefs) ? overlayLayer(resp.result, times, tf) : null),
    [available, resp, times, tf],
  );
  return { available, prefs, overlays: resp?.overlays ?? [], result: resp?.result ?? null, stale: Boolean(mine?.stale), layer, save, busy };
}

const GROUP_COLOR: Partial<Record<OverlayKey, string>> = {
  recommendations: "text-violet-500", reasoning: "text-violet-500", entries: "text-sky-500", actual: "text-sky-500", exits: "text-sky-500",
  stops: "text-down", targets: "text-up", trailing: "text-gold", partials: "text-gold", reversals: "text-gold", followups: "text-gold",
  pnl: "text-up", simulated: "text-violet-500", historical: "text-muted", history: "text-muted",
};

/** Toggle panel plus the notes of the overlays that are on. */
export function XIntelOverlayPanel({ o, replay = false, onClose }: { o: ReturnType<typeof useXIntelOverlays>; replay?: boolean; onClose: () => void }) {
  const on = anyOverlayOn(o.prefs);
  const set = (k: OverlayKey, v: boolean) => o.save({ ...o.prefs, [k]: v });
  return (
    <div data-testid="xintel-overlays" className="rounded-lg border border-line bg-panel p-3 text-xs shadow-lg">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <div className="font-semibold">XIntelligence overlays <span className="font-normal text-muted">· owner only</span></div>
          <div className="text-[11px] text-muted">All off by default. Turning them off never stops agent research or position monitoring.</div>
        </div>
        <div className="flex gap-1">
          {on && <button type="button" className="rounded border border-line px-2 py-0.5 hover:border-white/25" onClick={() => o.save({ ...DEFAULT_OVERLAYS })}>Clean chart</button>}
          <button type="button" aria-label="Close overlays" className="rounded border border-line px-2 py-0.5 hover:border-white/25" onClick={onClose}>✕</button>
        </div>
      </div>
      <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {o.overlays.map((d) => (
          <li key={d.key}>
            <label className="flex cursor-pointer items-start gap-2" title={d.source}>
              <input type="checkbox" className="mt-0.5" checked={o.prefs[d.key]} disabled={o.busy} onChange={(e) => set(d.key, e.target.checked)} />
              <span><span className={GROUP_COLOR[d.key] ?? ""}>{d.label}</span>{d.needsArchive && <span className="text-muted"> (needs XI.20 archive)</span>}</span>
            </label>
          </li>
        ))}
      </ul>
      {o.stale && <p className="mt-2 text-gold">Could not refresh the agent&apos;s records; retrying. Nothing is shown until they load.</p>}
      {/* During replay the notes (latest scan, advice, warnings) could postdate the cursor, so they are withheld too. */}
      {replay && on && <p className="mt-2 text-muted">Overlays and their notes are hidden during replay.</p>}
      {!replay && o.result && (o.result.notes.length > 0 || o.result.empty.length > 0) && (
        <div className="mt-3 space-y-1 border-t border-line pt-2">
          {o.result.notes.map((n, i) => (
            <p key={`n${i}`}><span className={`font-medium ${GROUP_COLOR[n.overlay] ?? ""}`}>{n.title}:</span> {n.text}</p>
          ))}
          {o.result.empty.map((e) => (
            <p key={`e${e.overlay}`} className="text-muted">{o.overlays.find((d) => d.key === e.overlay)?.label}: {e.reason}</p>
          ))}
        </div>
      )}
    </div>
  );
}
