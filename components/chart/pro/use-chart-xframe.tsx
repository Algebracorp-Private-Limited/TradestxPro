"use client";

import { useEffect, useMemo, useState } from "react";
import type { EngineLayer, Marker } from "../engine";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { framePeriods, xframe, type Cell, type XFrameResult } from "@/lib/xchart-pro/studies/xframe";

type Bar = { t: number; o: number; h: number; l: number; c: number; v?: number };
export type XFrameSettings = { minSample: number; acceptBars: number };
export const DEFAULT_XFRAME: XFrameSettings = { minSample: 8, acceptBars: 2 };

const COL = { value: "#14b8a6", poc: "#f59e0b", band: "#8b5cf6", accept: "#3b82f6", reject: "#94a3b8" };

/**
 * XFrame Intelligence on the chart (B.52), from completed bars only, except that the developing period's first open
 * is used for its scenario (it is known at that bar). Intraday charts frame IST sessions (weeks as the higher frame);
 * daily charts frame weeks (months as the higher frame).
 */
export function useChartXFrame(o: { enabled: boolean; bars: readonly Bar[]; tf: string; settings: XFrameSettings }) {
  const { enabled, bars, tf, settings } = o;
  const lastT = bars[bars.length - 1]?.t;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000)));
  }, [lastT, enabled]);
  const fp = framePeriods(tf);
  const result: XFrameResult | null = useMemo(() => {
    if (!enabled) return null;
    if (!fp) return { status: "unavailable", reason: "Use an intraday or daily timeframe (sessions or weeks are framed)." };
    const n = completedCount(bars.map((b) => b.t), tf, now);
    const done = bars.slice(0, n).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? NaN }));
    return xframe(done, fp, { minSample: settings.minSample, acceptBars: settings.acceptBars });
  }, [enabled, fp, bars, tf, now, settings.minSample, settings.acceptBars]);
  const ok = result?.status === "ok" ? result : null;

  const markers: Marker[] = useMemo(() => {
    if (!ok) return [];
    const out: Marker[] = [];
    for (const f of ok.frames.slice(-40)) {
      if (f.vah.result === "accepted") out.push({ index: f.vah.index!, text: "acc▲", color: COL.accept, position: "above" });
      if (f.val.result === "accepted") out.push({ index: f.val.index!, text: "acc▼", color: COL.accept, position: "below" });
      if (f.vah.result === "rejected") out.push({ index: f.vah.index!, text: "rej▲", color: COL.reject, position: "above" });
      if (f.val.result === "rejected") out.push({ index: f.val.index!, text: "rej▼", color: COL.reject, position: "below" });
    }
    return out;
  }, [ok]);

  const layer: EngineLayer | null = useMemo(() => {
    if (!ok || !ok.frames.length) return null;
    const frames = ok.frames.slice(-40), sc = ok.scenario, lastIndex = bars.length - 1;
    return {
      pane: "main",
      z: "below",
      draw(api) {
        const { ctx } = api;
        ctx.save();
        const hline = (price: number, i0: number, i1: number, color: string, dash: number[], alpha: number) => {
          const y = Math.round(api.yOfPrice(price)) + 0.5;
          ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.setLineDash(dash);
          ctx.beginPath(); ctx.moveTo(api.xOfIndex(i0), y); ctx.lineTo(api.xOfIndex(i1), y); ctx.stroke();
        };
        // Each period is drawn against the previous period's value (its frame).
        for (const f of frames) {
          if (f.to < api.from || f.from > api.to) continue;
          const x0 = api.xOfIndex(f.from), x1 = api.xOfIndex(f.to);
          const y0 = api.yOfPrice(f.prev.vah), y1 = api.yOfPrice(f.prev.val);
          ctx.globalAlpha = 0.07; ctx.fillStyle = COL.value;
          ctx.fillRect(x0, Math.min(y0, y1), Math.max(1, x1 - x0), Math.abs(y1 - y0));
          hline(f.prev.vah, f.from, f.to, COL.value, [], 0.7);
          hline(f.prev.val, f.from, f.to, COL.value, [], 0.7);
          hline(f.prev.poc, f.from, f.to, COL.poc, [4, 3], 0.7);
        }
        if (sc) {
          const end = Math.max(lastIndex, sc.from + 1);
          hline(sc.prev.vah, sc.from, end, COL.value, [], 0.9);
          hline(sc.prev.val, sc.from, end, COL.value, [], 0.9);
          hline(sc.prev.poc, sc.from, end, COL.poc, [4, 3], 0.9);
          if (sc.prices) for (const p of [sc.prices.q10, sc.prices.q50, sc.prices.q90]) hline(p, sc.from, end, COL.band, [2, 3], 0.9);
        }
        ctx.restore();
      },
    };
  }, [ok, bars.length]);

  return { result, markers, layer };
}

const pct = (x: number | null) => (x === null ? "—" : `${Math.round(100 * x)}%`);
const ci = (c: [number, number] | null) => (c ? ` (95% ${Math.round(100 * c[0])}–${Math.round(100 * c[1])}%)` : "");
function cellText(c: Cell): string {
  if (c.hidden) return `${c.state}: n=${c.n}, hidden (below minimum)`;
  return `${c.state}: n=${c.n}, up ${pct(c.upShare)}${ci(c.ci)}, return 10/50/90% ${c.q10!.toFixed(2)}/${c.q50!.toFixed(2)}/${c.q90!.toFixed(2)}%, median range ${c.rangeAtr ?? "—"}×ATR`;
}

/** Summary strip under the chart. */
export function XFrameStrip({ result, settings, onSettings, onClose }: { result: XFrameResult | null; settings: XFrameSettings; onSettings(s: XFrameSettings): void; onClose(): void }) {
  const sel = "h-6 rounded border border-line bg-panel-2 px-1 text-[11px]";
  const ok = result?.status === "ok" ? result : null;
  const unit = ok?.period === "session" ? "session" : "week";
  const last = ok?.frames[ok.frames.length - 1] ?? null;
  const sc = ok?.scenario ?? null;
  return (
    <div data-testid="xframe-strip" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-3 py-1.5 text-[11px]">
      <span className="font-semibold">XFrame Intelligence</span>
      <label className="inline-flex items-center gap-1 text-muted">Minimum sample
        <select aria-label="Minimum sample per state" className={sel} value={settings.minSample} onChange={(e) => onSettings({ ...settings, minSample: Number(e.target.value) })}>
          {[5, 8, 12, 20].map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      </label>
      <label className="inline-flex items-center gap-1 text-muted">Acceptance
        <select aria-label="Closes beyond a level for acceptance" className={sel} value={settings.acceptBars} onChange={(e) => onSettings({ ...settings, acceptBars: Number(e.target.value) })}>
          {[1, 2, 3, 4].map((v) => <option key={v} value={v}>{v} close{v > 1 ? "s" : ""}</option>)}
        </select>
      </label>
      {ok ? (
        <>
          {sc ? (
            <span data-testid="xframe-scenario" className="text-soft">
              Current {unit} {sc.key}: opened {sc.openLocation} (previous {unit}: VAL {sc.prev.val.toFixed(2)} · POC {sc.prev.poc.toFixed(2)} · VAH {sc.prev.vah.toFixed(2)}){sc.higher ? `; ${sc.higher} of the previous ${ok.higher}` : ""}{sc.composite ? `; ${sc.composite} of the ${ok.options.compositeN}-${unit} composite` : ""}.{" "}
              {sc.prices ? `Past ${unit}s that opened ${sc.openLocation} (n=${sc.cell.n}): up ${pct(sc.cell.upShare)}${ci(sc.cell.ci)}; from this open the 10/50/90% outcomes are ${sc.prices.q10} / ${sc.prices.q50} / ${sc.prices.q90}.` : `Fewer than ${ok.options.minSample} past ${unit}s opened ${sc.openLocation} (n=${sc.cell.n}): no distribution shown.`}
              {sc.levels.up ? ` ATR levels: ${sc.levels.down![1].toFixed(2)} / ${sc.levels.down![0].toFixed(2)} · ${sc.levels.up[0].toFixed(2)} / ${sc.levels.up[1].toFixed(2)}.` : ""}
            </span>
          ) : <span className="text-muted">No developing {unit} after a profiled one.</span>}
          {last && (
            <span data-testid="xframe-last" className="text-soft">
              Last completed {last.key}: opened {last.openLocation}, VAH {last.vah.result}, VAL {last.val.result}, value {last.migration}, {last.direction} {last.ret.toFixed(2)}%{last.oos?.bias ? `; walk-forward bias was ${last.oos.bias} (${last.oos.hit === null ? "flat" : last.oos.hit ? "matched" : "missed"})` : ""}.
            </span>
          )}
          <span data-testid="xframe-table" className="text-muted">By opening location ({ok.frames.length} {unit}s): {ok.table.map(cellText).join(" · ")}</span>
          <span data-testid="xframe-validation" className="text-soft">
            Walk-forward: bias side matched {ok.validation.hits}/{ok.validation.scored} ({pct(ok.validation.hitShare)}{ci(ok.validation.hitCi)}) against an up-{unit} base rate of {pct(ok.validation.baseUpShare)}; 10–90% interval covered {pct(ok.validation.coverage)} (nominal 80%); direction repeated {ok.persistence.same}/{ok.persistence.pairs} ({pct(ok.persistence.share)}{ci(ok.persistence.ci)}).
          </span>
          <span className="text-muted">Unavailable: {ok.components.filter((c) => !c.available).map((c) => `${c.label} (${c.reason})`).join("; ") || "none"}.</span>
        </>
      ) : <span className="text-muted">{result?.status === "unavailable" ? result.reason : "Waiting for bars."}</span>}
      <span className="text-muted">Original TradestXPro study. {ok?.label ?? ""} Bands: previous {unit}&apos;s value area (POC dashed); violet dotted: conditional 10/50/90% outcomes.</span>
      <button onClick={onClose} aria-label="Close XFrame" className="ml-auto text-muted hover:text-white">✕</button>
    </div>
  );
}
