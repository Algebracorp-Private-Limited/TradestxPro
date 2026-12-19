"use client";

import { useEffect, useMemo, useState } from "react";
import { fmtPrice, type EngineLayer, type Marker } from "../engine";
import {
  optionVisionLevels, tradeVisionOverlay, type OptionVisionData, type OptionVisionLayers, type TradeVisionData, type VisionLevel, type VisionZone,
} from "@/lib/xchart-pro/vision";

type Fetched<T> = { key: string; data: T | null; error: string | null };

/** GET a JSON route once per key; the route's error message is shown as-is (flags, rate limits, missing data). */
export function useJson<T>(url: string | null): { data: T | null; error: string | null; loading: boolean } {
  const [state, setState] = useState<Fetched<T> | null>(null);
  useEffect(() => {
    if (!url || state?.key === url) return;
    let gone = false;
    fetch(url)
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok || j.ok === false) throw new Error(j.error ?? "Unavailable right now."); return j as T; })
      .then((data) => { if (!gone) setState({ key: url, data, error: null }); })
      .catch((e: Error) => { if (!gone) setState({ key: url, data: null, error: e.message }); });
    return () => { gone = true; };
  }, [url, state?.key]);
  const current = url && state?.key === url ? state : null;
  return { data: current?.data ?? null, error: current?.error ?? null, loading: !!url && !current };
}

/** Horizontal levels across the price pane (label on the axis) and zones between two bars. */
function visionLayer(levels: readonly VisionLevel[], zones: readonly VisionZone[], fromIndex: number | null): EngineLayer | null {
  if (!levels.length && !zones.length) return null;
  return {
    pane: "main",
    z: "below",
    draw(api) {
      const { ctx } = api;
      ctx.save();
      for (const z of zones) {
        const x0 = api.xOfIndex(z.from) - api.spacing / 2, x1 = z.extendRight ? api.pane.width : api.xOfIndex(z.to) + api.spacing / 2;
        const y0 = api.yOfPrice(z.high), y1 = api.yOfPrice(z.low);
        ctx.fillStyle = z.color; ctx.globalAlpha = 0.12; ctx.fillRect(x0, Math.min(y0, y1), Math.max(1, x1 - x0), Math.abs(y1 - y0));
        ctx.globalAlpha = 0.6; ctx.strokeStyle = z.color; ctx.strokeRect(x0 + 0.5, Math.min(y0, y1) + 0.5, Math.max(1, x1 - x0) - 1, Math.abs(y1 - y0));
        ctx.globalAlpha = 0.9; ctx.fillStyle = z.color; ctx.font = "10px ui-sans-serif, system-ui"; ctx.fillText(z.label, x0 + 4, Math.min(y0, y1) + 11);
      }
      ctx.globalAlpha = 1;
      const x0 = fromIndex === null ? 0 : Math.max(0, api.xOfIndex(fromIndex));
      ctx.font = "10px ui-sans-serif, system-ui"; ctx.textAlign = "right";
      const labelled: number[] = [];
      for (const l of levels) {
        const y = Math.round(api.yOfPrice(l.price)) + 0.5;
        if (y < 0 || y > api.pane.height) continue;
        // Near-white roles (last close) use the theme's strong text colour so they stay visible on light backgrounds.
        const color = l.color.toLowerCase() === "#e2e8f0" ? api.theme.strong : l.color;
        ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash(l.dashed ? [4, 3] : []);
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(api.pane.width, y); ctx.stroke();
        ctx.setLineDash([]);
        // Full label on the line; the price axis gets the price, so tags never truncate.
        // Skip a label that would overlap one already drawn (the line and its price tag stay).
        if (labelled.every((v) => Math.abs(v - y) >= 12)) { ctx.fillStyle = color; ctx.fillText(l.label, api.pane.width - 6, y - 3); labelled.push(y); }
        api.axisLabel(y, fmtPrice(l.price), color);
      }
      ctx.textAlign = "left";
      ctx.restore();
    },
  };
}

/**
 * OptionVision on the chart (B.28): the existing chain-analytics route, one request per underlying/expiry. Levels
 * start at the last bar, since the chain describes the current session only.
 */
export function useChartOptionVision(o: { enabled: boolean; underlying: string | null; expiry: string | null; layers: OptionVisionLayers; lastIndex: number }) {
  const url = o.enabled && o.underlying ? `/api/intelligence/option-chain/analyze?u=${encodeURIComponent(o.underlying)}${o.expiry ? `&expiry=${o.expiry}` : ""}` : null;
  const { data, error, loading } = useJson<OptionVisionData>(url);
  const levels = useMemo(() => (data ? optionVisionLevels(data, o.layers) : []), [data, o.layers]);
  const layer = useMemo(() => visionLayer(levels, [], Math.max(0, o.lastIndex)), [levels, o.lastIndex]);
  return { data, error, loading, levels, layer };
}

/**
 * TradeVision on the chart (B.28): the existing validated spec route. `signals` (S.07) lists the chart's enabled signal
 * rule ids; the route evaluates them on its own bars and adds them to the AI facts. `annotate` requests the AI annotation once per
 * explicit click (the route caches and rate-limits it); accepted AI levels are drawn with the engine elements.
 */
export function useChartTradeVision(o: { enabled: boolean; code: string | null; horizon: string; signals?: string; annotate: boolean; visible: Record<string, boolean>; times: readonly number[] }) {
  const url = o.enabled && o.code ? `/api/intelligence/tradevision?symbol=${encodeURIComponent(o.code)}&horizon=${o.horizon}${o.signals ? `&signals=${encodeURIComponent(o.signals)}` : ""}${o.annotate ? "&annotate=1" : ""}` : null;
  const { data, error, loading } = useJson<TradeVisionData>(url);
  const overlay = useMemo(() => {
    if (!data?.spec) return null;
    const elements = [...data.spec.elements, ...(data.annotation?.levels ?? [])];
    return tradeVisionOverlay(elements, o.times, o.visible);
  }, [data, o.times, o.visible]);
  const layer = useMemo(() => (overlay ? visionLayer(overlay.levels, overlay.zones, null) : null), [overlay]);
  const markers: Marker[] = useMemo(() => (overlay ? overlay.markers.map((m) => ({ index: m.index, text: m.text, color: m.color, position: m.position })) : []), [overlay]);
  return { data, error, loading, overlay, layer, markers };
}

/**
 * Multi-AI readings (B.29): requested only by an explicit click (`run` holds the symbol|horizon the user asked for),
 * through the same TradeVision route with consensus=1. The route rate-limits it and each provider client caches.
 */
export function useChartConsensus(o: { enabled: boolean; code: string | null; horizon: string; signals?: string; run: string | null }) {
  // The chart's signal list is part of the key: changing the signals asks for a new click, never a silent AI request.
  const key = o.code ? `${o.code}|${o.horizon}|${o.signals ?? ""}` : null;
  const requested = o.enabled && !!key && o.run === key;
  const url = requested ? `/api/intelligence/tradevision?symbol=${encodeURIComponent(o.code!)}&horizon=${o.horizon}${o.signals ? `&signals=${encodeURIComponent(o.signals)}` : ""}&consensus=1` : null;
  const { data, error, loading } = useJson<TradeVisionData>(url);
  return { requested, key, data, consensus: data?.consensus ?? null, allowed: data ? data.consensusAllowed !== false : true, error, loading };
}
