"use client";

import { useEffect, useMemo, useState } from "react";
import type { EngineLayer, Marker } from "../engine";
import { completedCount, tfSeconds, type PatternDetection } from "@/lib/xchart-pro/pattern-markers";
import { AUTO_PATTERN_BY_ID, customType, type AutoPatternType } from "@/lib/xchart-pro/patterns/autodraw";
import {
  EMPTY_HISTORY, HIGHER_TF, applySettings, eligibility, replayCutoff, compactLabel, enginesNeeded, fromCustom, fromEngine, fromOi, fromSweeps, fromVolume, indexAtOrBefore, mergeHistory, chartPlacement, customFingerprint, scopeCustomHistory, shapesFor,
  zoomVisibility, type AutoDetection, type AutoSettings, type DetectionHistory, type FilterResult,
} from "@/lib/xchart-pro/patterns/autodraw-run";
import { volumeEvents } from "@/lib/xchart-pro/analytics/xvolume";
import { oiEvents } from "@/lib/xchart-pro/analytics/xinterest";
import { stopRunSweeps } from "@/lib/xchart-pro/liquidity/sweeps";
import { runPattern, type PatternSpec } from "@/lib/xchart-pro/patterns/xpattern";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type EngineState = { status: "off" | "loading" | "ok" | "unavailable"; reason?: string; bars?: number; source?: string; asOf?: number; from?: number };
export type AutoPatternsRun = FilterResult & {
  engines: Partial<Record<"candles" | "chart" | "mtf", EngineState>>;
  firstSeen: Record<string, number>;
  all: (AutoDetection & { retained?: boolean })[];
  /**
   * Every detection of the run (displayed and background detectors) that passes the analytical settings, for XSignal
   * Consensus; display-only filters (lookback, direction, status, history, maximum shown) are not applied.
   */
  detections: (AutoDetection & { retained?: boolean; undecided?: boolean })[];
  /** Earliest bar the engine detections cover. */
  sourceFrom?: number;
  /** Per custom pattern type: chart-bar indices it could not evaluate (missing volume or OI), for XSignal Consensus. */
  customUnknown: Record<string, number[]>;
  layer: EngineLayer | null;
  markers: Marker[];
  customTypes: AutoPatternType[];
};

/** Earliest first-bar time of the engine requests that answered (their lookback boundary). */
const earliest = (e: AutoPatternsRun["engines"]) => {
  const xs = [e.candles?.from, e.chart?.from].filter((x): x is number => typeof x === "number");
  return xs.length ? Math.min(...xs) : undefined;
};
const COLORS = { bullish: "#22c55e", bearish: "#ef4444", neutral: "#94a3b8" };
const COLORBLIND = { bullish: "#3b82f6", bearish: "#f59e0b", neutral: "#94a3b8" };
/** How many of the latest shown detections get level lines and point labels. */
export const RECENT_DETAIL = 8;
const LEVEL = { confirmation: "#a78bfa", invalidation: "#f43f5e", target: "#38bdf8" };

async function fetchKind(symbol: string, tf: string, kind: "candles" | "chart", s: AutoSettings, asOf: number | null, signal: AbortSignal): Promise<{ state: EngineState; dets: PatternDetection[] }> {
  const q = new URLSearchParams({ symbol, tf, kind, lookback: String(s.lookback) });
  if (kind === "chart") for (const k of ["swingBars", "tolerancePct", "minDepthPct", "minSwingPct"] as const) q.set(k, String(s[k]));
  if (asOf !== null) q.set("asOf", String(asOf));
  const r = await fetch(`/api/charts/patterns?${q}`, { signal, credentials: "same-origin" });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) return { state: { status: "unavailable", reason: r.status === 401 ? "Sign in to detect patterns." : typeof j.error === "string" ? j.error : `Pattern detection failed (${r.status}).` }, dets: [] };
  return { state: { status: "ok", bars: Number(j.bars), source: String(j.source ?? ""), asOf: Number(j.asOf), ...(Number.isFinite(Number(j.from)) ? { from: Number(j.from) } : {}) }, dets: (j.detections as PatternDetection[]) ?? [] };
}

/**
 * XPattern AutoDraw (S.03): runs the selected detectors and turns their detections into overlays on the price chart.
 * Engine detectors (candlestick, chart, harmonic, structure, Elliott) are fetched from /api/charts/patterns; volume, OI,
 * liquidity and custom detectors run in the browser on completed bars. Overlays are view-only analytical layers (B.03),
 * separate from manual drawings; a detection becomes a drawing only when the user copies it.
 */
export function useAutoPatterns(o: {
  enabled: boolean; selected: readonly string[];
  /** Further detectors to run without drawing them (the pattern conditions of enabled XSignal Consensus rules, S.04). */
  extraRun?: readonly string[];
  settings: AutoSettings; symbol: string; tf: string; bars: readonly Bar[]; barsKey: string | undefined;
  oi: readonly number[] | null; colorBlind: boolean; asOf: number | null; userPatterns: readonly PatternSpec[];
}): AutoPatternsRun {
  const { enabled, selected: shownSel, extraRun, settings, symbol, tf, bars, barsKey, oi, colorBlind, asOf, userPatterns } = o;
  // Detectors that run: the displayed selection plus the background ones. Only the displayed selection is drawn.
  const runKey = JSON.stringify([...new Set([...shownSel, ...(extraRun ?? [])])].sort());
  const selected = useMemo(() => JSON.parse(runKey) as string[], [runKey]);
  const need = useMemo(() => enginesNeeded(selected), [selected]);
  const wantCandles = enabled && need.has("candles"), wantChart = enabled && need.has("chart");
  const detectTf = settings.detectTf === "chart" ? tf : settings.detectTf;
  const htf = HIGHER_TF[detectTf];
  const [remote, setRemote] = useState<{ key: string; engines: AutoPatternsRun["engines"]; candles: PatternDetection[]; chart: PatternDetection[]; htf: AutoDetection[] }>({ key: "", engines: {}, candles: [], chart: [], htf: [] });
  const lastT = bars[bars.length - 1]?.t;
  // In replay the engine sees only bars of the requested timeframe that had closed by the close of the cursor bar. The
  // route filters by bar opening time, so the cut-off is moved back by one bar of that timeframe.
  const asOfFor = (x: string) => (asOf === null ? null : x === tf ? asOf : replayCutoff(asOf, tfSeconds(tf), tfSeconds(x)));
  const fetchKey = JSON.stringify([symbol, detectTf, wantCandles, wantChart, settings.mtfConfirm && htf, settings.lookback, settings.swingBars, settings.tolerancePct, settings.minDepthPct, settings.minSwingPct, asOf ?? lastT]);
  useEffect(() => {
    if (!wantCandles && !wantChart) return;
    // Replay without a known cut-off for a timeframe would fetch unfiltered (future) bars: report it instead.
    if (asOf !== null && (asOfFor(detectTf) === null || (settings.mtfConfirm && htf && asOfFor(htf) === null))) {
      const reason = "Replay cannot limit this detection timeframe to closed bars; use the chart timeframe while replaying.";
      Promise.resolve().then(() => setRemote({ key: fetchKey, candles: [], chart: [], htf: [], engines: { ...(wantCandles ? { candles: { status: "unavailable", reason } } : {}), ...(wantChart ? { chart: { status: "unavailable", reason } } : {}) } }));
      return;
    }
    const ctl = new AbortController();
    Promise.resolve().then(() => setRemote({ key: fetchKey, candles: [], chart: [], htf: [], engines: { ...(wantCandles ? { candles: { status: "loading" } } : {}), ...(wantChart ? { chart: { status: "loading" } } : {}) } }));
    (async () => {
      const kinds = [...(wantCandles ? ["candles" as const] : []), ...(wantChart ? ["chart" as const] : [])];
      const res = await Promise.all(kinds.map((k) => fetchKind(symbol, detectTf, k, settings, asOfFor(detectTf), ctl.signal)));
      let htfDets: AutoDetection[] = [];
      let mtf: EngineState | undefined;
      if (settings.mtfConfirm && htf) {
        const hr = await Promise.all(kinds.map((k) => fetchKind(symbol, htf, k, settings, asOfFor(htf), ctl.signal)));
        mtf = hr.every((x) => x.state.status === "ok") ? { status: "ok" } : { status: "unavailable", reason: hr.find((x) => x.state.status !== "ok")?.state.reason };
        htfDets = hr.flatMap((x, i) => x.dets.map((d) => fromEngine(d, kinds[i])).filter((d): d is AutoDetection => !!d));
      }
      const engines: AutoPatternsRun["engines"] = {};
      kinds.forEach((k, i) => { engines[k] = res[i].state; });
      if (mtf) engines.mtf = mtf;
      setRemote({ key: fetchKey, engines, candles: wantCandles ? res[kinds.indexOf("candles")].dets : [], chart: wantChart ? res[kinds.indexOf("chart")].dets : [], htf: htfDets });
    })().catch((e: unknown) => {
      if ((e as { name?: string }).name !== "AbortError") setRemote((r) => ({ ...r, key: fetchKey, candles: [], chart: [], htf: [], engines: { ...(wantCandles ? { candles: { status: "unavailable", reason: "Pattern detection is unavailable right now." } } : {}), ...(wantChart ? { chart: { status: "unavailable", reason: "Pattern detection is unavailable right now." } } : {}) } }));
    });
    return () => ctl.abort();
  }, [fetchKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Completed bars only, judged at the arrival time of this snapshot (as for signals, S.02).
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000))); }, [bars]);
  const [history, setHistory] = useState<Record<string, DetectionHistory>>({});
  const customTypes = useMemo(() => userPatterns.map(customType), [userPatterns]);

  // History is kept per detector configuration: changing engine-side settings starts a fresh bucket, so a detection the
  // new settings exclude is never restored from the old one. Ordinary bar updates keep the same bucket.
  const hk = `${symbol}|${tf}|${detectTf}|${settings.swingBars}|${settings.tolerancePct}|${settings.minDepthPct}|${settings.minSwingPct}`;
  const raw = useMemo(() => {
    if (!enabled || !bars.length || barsKey !== `${symbol}|${tf}`) return null;
    const n = completedCount(bars.map((b) => b.t), tf, now);
    const done = bars.slice(0, n);
    const sel = new Set(selected);
    const dets: AutoDetection[] = [];
    if (remote.key === fetchKey) {
      for (const d of remote.candles) { const x = fromEngine(d, "candles"); if (x && sel.has(x.typeId)) dets.push(x); }
      for (const d of remote.chart) { const x = fromEngine(d, "chart"); if (x && sel.has(x.typeId)) dets.push(x); }
    }
    const hasVolume = done.some((b) => b.v > 0);
    if ([...sel].some((id) => id.startsWith("volume:")) && hasVolume) dets.push(...fromVolume(volumeEvents(done), done).filter((d) => sel.has(d.typeId)));
    if ([...sel].some((id) => id.startsWith("oi:")) && oi && oi.length === bars.length) dets.push(...fromOi(oiEvents(done, oi.slice(0, n)), done).filter((d) => sel.has(d.typeId)));
    if ([...sel].some((id) => id.startsWith("liquidity:")) && done.length > 30) dets.push(...fromSweeps(stopRunSweeps(done).sweeps, done).filter((d) => sel.has(d.typeId)));
    const customUnknown: Record<string, number[]> = {};
    for (const spec of userPatterns) {
      const t = customTypes.find((c) => c.key === spec.id);
      if (!t || !sel.has(t.id)) continue;
      const r = runPattern(spec, done, { oi: oi && oi.length === bars.length ? oi.slice(0, n) : null });
      if (r.status === "ok") { dets.push(...fromCustom(t, r.matches, done, spec.bars)); customUnknown[t.id] = r.unknown ?? []; }
    }
    // Each detection carries the bar length of the series it came from: engine patterns use the detection timeframe,
    // browser detectors the chart's bars. Higher-timeframe confirmation times each one from its own bar close.
    const engSec = tfSeconds(detectTf) ?? undefined, chartSec = tfSeconds(tf) ?? undefined;
    const tagged = dets.map((d) => ({ ...d, tfSec: d.engine === "candles" || d.engine === "chart" ? engSec : chartSec }));
    return { dets: tagged, done, n, customUnknown };
  }, [enabled, bars, barsKey, symbol, tf, detectTf, now, selected, remote, fetchKey, oi, userPatterns, customTypes]);

  // Detection history (first-seen times, confirmed detections kept): computed purely, then stored for later runs.
  // Replay never uses kept history: later snapshots could otherwise supply a pattern's future status or direction.
  // Kept custom-pattern detections are tied to the definition that produced them: editing or deleting the pattern drops them.
  const customDefs = useMemo(() => Object.fromEntries(userPatterns.map((p) => [customType(p).id, customFingerprint(p)])), [userPatterns]);
  const merged = useMemo(() => {
    if (!raw) return null;
    const stored = history[hk] ?? EMPTY_HISTORY;
    if (asOf !== null) return { history: stored, detections: raw.dets, changed: false };
    const base = scopeCustomHistory(stored, customDefs);
    const m = mergeHistory(base, raw.dets, now);
    return { ...m, changed: m.changed || base !== stored };
  }, [raw, history, hk, now, asOf, customDefs]);
  // History is kept for every pattern, but only the current selection is shown.
  const visible = useMemo(() => { const sel = new Set(shownSel); return merged ? merged.detections.filter((d) => sel.has(d.typeId)) : []; }, [merged, shownSel]);
  useEffect(() => {
    if (!merged?.changed) return;
    Promise.resolve().then(() => setHistory((h) => ({ ...h, [hk]: merged.history })));
  }, [merged, history, hk]);

  return useMemo(() => {
    const empty: AutoPatternsRun = { shown: [], hidden: {}, confirmations: {}, engines: {}, firstSeen: {}, all: [], detections: [], customUnknown: {}, layer: null, markers: [], customTypes };
    if (!raw || !merged) return empty;
    const { done, n } = raw;
    const tfSec = tfSeconds(detectTf) ?? 86_400, htfSec = (htf && tfSeconds(htf)) || tfSec;
    const fctx = { bars: done, oi: oi ? oi.slice(0, n) : null, htf: settings.mtfConfirm && remote.key === fetchKey ? remote.htf : null, tfSec, htfSec, chartSec: tfSeconds(tf) ?? tfSec,
      sourceFrom: remote.key === fetchKey ? earliest(remote.engines) : undefined };
    const f = applySettings(visible, settings, fctx);
    const doneTimes = done.map((b) => b.t);
    const eligible = merged.detections.flatMap((d) => { const e = eligibility(d, settings, fctx, doneTimes); return e.ok === false ? [] : e.ok === null ? [{ ...d, undecided: true }] : [d]; });
    const pal = colorBlind ? COLORBLIND : COLORS;
    const times = bars.map((b) => b.t);
    // Detections before the loaded chart history stay in the list but are not drawn (never clamped onto the first bar).
    const place = new Map(f.shown.map((d) => [d.key, chartPlacement(d, times)]));
    const markers: Marker[] = settings.labels ? f.shown.filter((d) => place.get(d.key)!.marker !== null).map((d) => ({
      index: place.get(d.key)!.marker!, text: compactLabel(d), color: pal[d.direction], position: d.direction === "bullish" ? "below" : "above",
      shape: d.points.length >= 2 ? "label" : "triangle", size: "s", hollow: d.status !== "confirmed", minTextSpacing: 1.5,
    })) : [];
    // Levels and point labels only for the most recent detections, so older history keeps its path and marker
    // without covering the candles with lines; every detection's levels stay in its information panel.
    const recent = new Set(f.shown.slice(-RECENT_DETAIL).map((d) => d.key));
    const shapes = f.shown.filter((d) => place.get(d.key)!.overlay).map((d) => ({ d, shapes: shapesFor(d, settings).filter((s) => recent.has(d.key) || s.kind === "path" || s.kind === "point"), detail: recent.has(d.key) }));
    const layer: EngineLayer | null = shapes.some((x) => x.shapes.length) ? {
      pane: "main", z: "above",
      draw(api) {
        const { ctx } = api;
        const vis = zoomVisibility(api.spacing);
        const ix = (t: number) => indexAtOrBefore(times, t);
        const taken: [number, number, number, number][] = [];
        const free = (x: number, y: number, w: number, h: number) => !taken.some(([a, b, c, e]) => x < c && x + w > a && y < e && y + h > b);
        const text = (s: string, x: number, y: number, color: string) => {
          const w = ctx.measureText(s).width + 4;
          if (!free(x - 2, y - 7, w, 12)) return;
          taken.push([x - 2, y - 7, x - 2 + w, y + 5]);
          ctx.fillStyle = color;
          ctx.fillText(s, x, y);
        };
        ctx.save();
        ctx.font = "10px ui-sans-serif, system-ui, sans-serif";
        ctx.textAlign = "left";
        for (const { d, shapes: list, detail } of shapes) {
          const col = pal[d.direction];
          for (const s of list) {
            if (s.kind === "path") {
              const pts = s.points.map((p) => [api.xOfIndex(ix(p.time)), api.yOfPrice(p.price)] as const);
              // Cull only when every anchor is beyond the same edge; a segment can cross the view with both ends outside it.
              if (pts.every(([x]) => x < 0) || pts.every(([x]) => x > api.pane.width)) continue;
              ctx.beginPath();
              pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
              if (s.fill) {
                ctx.globalAlpha = 0.08;
                ctx.fillStyle = col;
                ctx.closePath();
                ctx.fill();
                ctx.beginPath();
                pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
              }
              ctx.globalAlpha = 0.9;
              ctx.strokeStyle = col;
              ctx.lineWidth = 1.4;
              ctx.setLineDash(s.dashed ? [4, 3] : []);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.globalAlpha = 1;
            } else if (s.kind === "point" && vis.points) {
              const x = api.xOfIndex(ix(s.time)), y = api.yOfPrice(s.price);
              ctx.fillStyle = col;
              ctx.beginPath();
              ctx.arc(x, y, 2.5, 0, Math.PI * 2);
              ctx.fill();
              if (detail && s.label && s.label.length <= 12) text(s.label, x + 4, y - 6, col);
            } else if (s.kind === "ratio" && vis.ratios) {
              text(s.text, api.xOfIndex(ix(s.time)) + 6, api.yOfPrice(s.price) + 12, col);
            } else if (s.kind === "level") {
              const i0 = ix(s.from), x0 = api.xOfIndex(i0), x1 = api.xOfIndex(Math.min(api.barCount - 1, i0 + 30));
              const y = api.yOfPrice(s.price);
              ctx.strokeStyle = LEVEL[s.role];
              ctx.lineWidth = 1;
              ctx.setLineDash(s.role === "confirmation" ? [] : s.role === "invalidation" ? [5, 3] : [2, 3]);
              ctx.beginPath();
              ctx.moveTo(x0, y);
              ctx.lineTo(Math.max(x0 + 8, x1), y);
              ctx.stroke();
              ctx.setLineDash([]);
              if (vis.ratios) text(s.role === "confirmation" ? "conf." : s.role === "invalidation" ? "inval." : "target", Math.max(x0 + 8, x1) + 3, y + 3, LEVEL[s.role]);
            }
          }
        }
        ctx.restore();
      },
    } : null;
    const engines: AutoPatternsRun["engines"] = remote.key === fetchKey ? { ...remote.engines } : {};
    if (settings.mtfConfirm && htf && !wantCandles && !wantChart) engines.mtf = { status: "unavailable", reason: "Higher-timeframe confirmation compares engine pattern detections on the higher timeframe; select a candlestick or chart pattern as well. Until then no detection counts as confirmed." };
    return { ...f, engines, firstSeen: merged.history.firstSeen, all: visible, detections: eligible, customUnknown: raw.customUnknown, sourceFrom: remote.key === fetchKey ? earliest(remote.engines) : undefined, layer, markers, customTypes };
  }, [raw, merged, visible, wantCandles, wantChart, bars, remote, fetchKey, oi, customTypes, tf, detectTf, htf, settings, colorBlind]);
}

export { AUTO_PATTERN_BY_ID };
