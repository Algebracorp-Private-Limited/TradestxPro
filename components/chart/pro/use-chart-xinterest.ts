"use client";

import { useEffect, useMemo, useState } from "react";
import type { EngineLayer, Marker } from "../engine";
import type { XResult } from "@/lib/xscript/xscript";
import type { OiData } from "@/lib/xchart-pro/oi-store";
import { xinterestSummary, type XInterestSummary } from "@/lib/xchart-pro/analytics/xinterest";

export type XInterestSettings = { oiPane: boolean; changePane: boolean; pcrPane: boolean; profile: "off" | "oi" | "change"; expiry: string | null; events: boolean };
export const DEFAULT_XINTEREST: XInterestSettings = { oiPane: true, changePane: false, pcrPane: false, profile: "oi", expiry: null, events: true };

const COL = { oi: "#D97706", up: "#22c55e", down: "#ef4444", pcr: "#a78bfa", ce: "rgba(239,68,68,0.55)", pe: "rgba(34,197,94,0.55)", ceCb: "rgba(245,158,11,0.6)", peCb: "rgba(59,130,246,0.6)", mp: "#a78bfa" };
const pane = (title: string, plots: XResult["plots"], hlines: XResult["hlines"] = []): XResult => ({ title, overlay: false, plots, hlines, markers: [], inputs: [], last: 0, ms: 0 });

/**
 * XInterest on the chart (B.24): daily open-interest panes (futures OI, OI change, put-call OI ratio), OI-event markers
 * and the latest-session strike OI profile drawn at strike prices. Data comes from /api/charts/oi (end-of-day NSE F&O
 * bhavcopy); nothing is estimated or interpolated.
 */
export function useChartXInterest(o: { enabled: boolean; symbol: string; tf: string; bars: readonly { t: number; c: number }[]; settings: XInterestSettings; colorBlind: boolean; /** Bar replay (B.27): only sessions and chains dated before this IST date (exclusive). */ until?: string | null; /** Draw the max-pain axis label (default true). */ labels?: boolean }) {
  const { enabled, symbol, tf, bars, settings, colorBlind, until = null, labels = true } = o;
  const [data, setData] = useState<{ symbol: string; d: OiData } | null>(null);
  const [error, setError] = useState<{ symbol: string; msg: string } | null>(null);
  useEffect(() => {
    if (!enabled || !symbol || data?.symbol === symbol || error?.symbol === symbol) return;
    let gone = false;
    fetch(`/api/charts/oi?symbol=${encodeURIComponent(symbol)}`)
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Open-interest data is unavailable right now."); return j as OiData; })
      .then((d) => { if (!gone) { setData({ symbol, d }); setError(null); } })
      .catch((e: Error) => { if (!gone) setError({ symbol, msg: e.message }); });
    return () => { gone = true; };
  }, [enabled, symbol, data?.symbol, error?.symbol]);

  const summary: XInterestSummary | null = useMemo(() => {
    if (!enabled) return null;
    if (error?.symbol === symbol) return { status: "unavailable" as const, reason: error.msg };
    if (!data || data.symbol !== symbol) return null;
    if (data.d.status !== "ok") return { status: "unavailable" as const, reason: data.d.reason };
    const days = until ? data.d.days.filter((x) => x.d < until) : data.d.days;
    const chains = until ? data.d.chains.filter((c) => c.d < until) : data.d.chains;
    return xinterestSummary(bars, days, chains, tf, settings.expiry ?? undefined);
  }, [enabled, error, data, symbol, bars, tf, settings.expiry, until]);

  const panes: XResult[] = useMemo(() => {
    if (!summary || summary.status !== "ok") return [];
    const a = summary.aligned, out: XResult[] = [];
    if (settings.oiPane) out.push(pane("Futures OI", [{ title: "Futures OI", color: COL.oi, style: "line", values: a.futOi, pane: "separate" }]));
    if (settings.changePane) {
      const ch = summary.futChange.abs;
      out.push(pane("Futures OI change", [
        { title: "OI added", color: colorBlind ? "#3b82f6" : COL.up, style: "histogram", values: ch.map((x) => (x >= 0 ? x : NaN)), pane: "separate" },
        { title: "OI reduced", color: colorBlind ? "#f59e0b" : COL.down, style: "histogram", values: ch.map((x) => (x < 0 ? x : NaN)), pane: "separate" },
      ], [{ value: 0, title: "0", color: "#64748b" }]));
    }
    if (settings.pcrPane) out.push(pane("Put-call OI ratio", [{ title: "PCR (OI)", color: COL.pcr, style: "line", values: a.pcr, pane: "separate" }], [{ value: 1, title: "1", color: "#64748b" }]));
    return out;
  }, [summary, settings.oiPane, settings.changePane, settings.pcrPane, colorBlind]);

  const markers: Marker[] = useMemo(() => {
    if (!summary || summary.status !== "ok" || !settings.events) return [];
    return summary.events.slice(-80).map((e) => ({ index: e.index, text: e.kind === "expansion" ? "OI↑" : "OI↓", color: COL.oi, position: e.kind === "expansion" ? "above" : "below" }));
  }, [summary, settings.events]);

  const layer: EngineLayer | null = useMemo(() => {
    const p = summary?.status === "ok" ? summary.profile : null;
    if (!p || settings.profile === "off" || !p.strikes.length) return null;
    const mode = settings.profile;
    const ce = colorBlind ? COL.ceCb : COL.ce, pe = colorBlind ? COL.peCb : COL.pe;
    const val = (r: (typeof p.strikes)[number], side: "ce" | "pe") => (mode === "oi" ? (side === "ce" ? r.ceOi : r.peOi) : (side === "ce" ? r.ceChg : r.peChg));
    const step = p.strikes.length > 1 ? Math.min(...p.strikes.slice(1).map((r, k) => r.strike - p.strikes[k].strike).filter((x) => x > 0)) : 1;
    return {
      pane: "main",
      z: "below",
      draw(api) {
        const { ctx } = api;
        const top = api.priceOfY(0), bot = api.priceOfY(api.pane.height);
        const lo = Math.min(top, bot), hi = Math.max(top, bot);
        const vis = p.strikes.filter((r) => r.strike >= lo && r.strike <= hi);
        if (!vis.length) return;
        const maxV = Math.max(...vis.map((r) => Math.max(Math.abs(val(r, "ce")), Math.abs(val(r, "pe"))))) || 1;
        const span = api.pane.width * 0.22, right = api.pane.width - 4;
        const h = Math.max(1, Math.min(10, Math.abs(api.yOfPrice(0) - api.yOfPrice(step)) * 0.4));
        ctx.save();
        for (const r of vis) {
          const y = api.yOfPrice(r.strike);
          for (const [side, off, color] of [["ce", -h, ce], ["pe", 0, pe]] as const) {
            const v = val(r, side);
            if (!v) continue;
            const w = (Math.abs(v) / maxV) * span;
            ctx.fillStyle = color;
            ctx.globalAlpha = mode === "change" && v < 0 ? 0.45 : 1;
            ctx.fillRect(right - w, y + off, w, h);
            if (mode === "change" && v < 0) { ctx.strokeStyle = color; ctx.globalAlpha = 1; ctx.strokeRect(right - w + 0.5, y + off + 0.5, w - 1, h - 1); }
          }
        }
        ctx.globalAlpha = 1;
        if (p.maxPain !== null && p.maxPain >= lo && p.maxPain <= hi) {
          const y = Math.round(api.yOfPrice(p.maxPain)) + 0.5;
          ctx.strokeStyle = COL.mp; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(right - span, y); ctx.lineTo(right, y); ctx.stroke();
          if (labels) api.axisLabel(y, "Max pain", COL.mp);
        }
        ctx.restore();
      },
    };
  }, [summary, settings.profile, colorBlind, labels]);

  return { summary, panes, markers, layer, underlying: data?.d.status === "ok" ? data.d.underlying : null };
}
