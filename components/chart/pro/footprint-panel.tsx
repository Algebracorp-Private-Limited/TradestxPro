"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { footprintFromIntervals, footprintFromMinutes, footprintFromTrades, type Footprint, type FootprintBar } from "@/lib/xchart-pro/flow/footprint";
import type { FlowMinute } from "@/lib/xchart-pro/microstructure/tick-flow";
import { loadRecordedFlow, type RecorderReport } from "./recorded-flow";
import { MAX_IMPORT_BYTES, parseRecording, parseTradesCsv, type RecordingImport, type TradesImport } from "@/lib/xchart-pro/flow/import";
import { inferFlowFromSnapshots } from "@/lib/xchart-pro/microstructure/trades";
import { deltaSeries, type CvdReset, type DeltaSeries } from "@/lib/xchart-pro/flow/delta";
import { flowEvents, type FlowEvents } from "@/lib/xchart-pro/flow/absorption";
import { ORDER_FLOW_STRATEGIES, runFlowStrategy } from "@/lib/xchart-pro/strategy/order-flow";
import { flowBacktest, flowWalkForward, type FlowWalkForward } from "@/lib/xchart-pro/strategy/flow-backtest";
import type { StrategySpec } from "@/lib/xchart-pro/strategy/spec";
import { MicroConsensusView } from "./micro-consensus";
import { FlowMomentumView } from "./flow-momentum-view";
import { eventsFromIntervals, eventsFromTrades } from "@/lib/xchart-pro/studies/xflowmom";

/**
 * XFlow → Footprint (B.34). Builds a footprint from a file the user loads: a trades CSV (true footprint, side as
 * the file gives it or by tick rule) or a B.33 recording (approximate footprint from snapshots). The file is read
 * in this browser only — it is not uploaded, stored or shared. No live feed is connected (see Data capability).
 */
export type FootprintView = "bidask" | "volume" | "delta" | "cvd" | "events" | "strategies" | "momentum" | "ai";
type Source =
  | { kind: "trades"; name: string; data: TradesImport }
  | { kind: "recording"; name: string; data: RecordingImport }
  | { kind: "feed"; name: string; minutes: FlowMinute[]; provider: string; source: string; note: string | null; fetchedAt: number };
type FeedInfo = { series: string | null; note: string | null; recorder: RecorderReport[] };

const TIMEFRAMES = [[60, "1 min"], [180, "3 min"], [300, "5 min"], [900, "15 min"], [1800, "30 min"], [3600, "1 hour"]] as const;
const MAX_BARS = 120;
const MAX_ROWS = 600;

const compact = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e7) return `${(v / 1e7).toFixed(a >= 1e8 ? 0 : 1)}Cr`;
  if (a >= 1e5) return `${(v / 1e5).toFixed(a >= 1e6 ? 0 : 1)}L`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(0)}k`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};
const ist = (t: number) => { const d = new Date((t + 19_800) * 1000); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
const istDate = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(0, 10);

function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (k: string, f: string) => cs.getPropertyValue(k).trim() || f;
  return { text: v("--color-white", "#fff"), muted: v("--color-muted", "#8b95a7"), line: v("--color-line", "rgba(255,255,255,.09)"), up: v("--color-up", "#22c55e"), down: v("--color-down", "#f43f5e"), accent: v("--color-accent", "#38bdf8"), panel: v("--color-panel", "#0b0f17"), gold: v("--color-gold", "#f5c451") };
}
const alpha = (c: string, a: number) => (c.startsWith("#") && c.length === 7 ? c + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0") : c);

type Geo = { rows: number[]; bars: FootprintBar[]; colW: number; rowH: number; axisW: number; headH: number; footH: number; width: number; height: number };

function layout(fp: Footprint, view: FootprintView): Geo | { error: string } {
  const bars = fp.bars.slice(-MAX_BARS);
  if (!bars.length) return { error: "No bars" };
  let hi = -Infinity, lo = Infinity;
  for (const b of bars) for (const c of b.cells) { hi = Math.max(hi, c.price); lo = Math.min(lo, c.price); }
  if (view === "events") { hi += fp.rowSize; lo -= fp.rowSize; }
  const n = Math.round((hi - lo) / fp.rowSize) + 1;
  if (n > MAX_ROWS) return { error: `${n} price rows at this row size; increase "Row size" to show fewer, larger rows.` };
  const rows = Array.from({ length: n }, (_, i) => Number((hi - i * fp.rowSize).toFixed(8)));
  const colW = view === "bidask" || view === "events" ? 104 : 64 /* cvd uses its own chart */, rowH = 17, axisW = 64, headH = 34, footH = 3 * 17 + 6;
  return { rows, bars, colW, rowH, axisW, headH, footH, width: axisW + bars.length * colW + 8, height: headH + n * rowH + footH };
}

function draw(cv: HTMLCanvasElement, fp: Footprint, g: Geo, view: FootprintView, fe: FlowEvents | null) {
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.ceil(g.width * dpr); cv.height = Math.ceil(g.height * dpr);
  cv.style.width = `${g.width}px`; cv.style.height = `${g.height}px`;
  const x = cv.getContext("2d");
  if (!x) return;
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const C = themeColors();
  x.clearRect(0, 0, g.width, g.height);
  x.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
  x.textBaseline = "middle";
  const dp = Math.max(0, (String(fp.rowSize).split(".")[1] ?? "").length);
  const rowIdx = new Map(g.rows.map((p, i) => [p.toFixed(8), i]));
  const yOf = (i: number) => g.headH + i * g.rowH;
  // Price axis.
  x.fillStyle = C.muted; x.textAlign = "right";
  g.rows.forEach((p, i) => { if (g.rows.length <= 60 || i % Math.ceil(g.rows.length / 60) === 0) x.fillText(p.toFixed(dp), g.axisW - 8, yOf(i) + g.rowH / 2); });
  g.bars.forEach((b, j) => {
    const x0 = g.axisW + j * g.colW;
    // Header: time, and an "in progress" mark for a bar that has not closed.
    x.textAlign = "center"; x.fillStyle = b.final ? C.muted : C.gold;
    x.fillText(ist(b.t0) + (b.final ? "" : " •"), x0 + g.colW / 2, 10);
    x.fillStyle = b.delta >= 0 ? C.up : C.down;
    x.fillText(`Δ ${b.delta > 0 ? "+" : ""}${compact(b.delta)}`, x0 + g.colW / 2, 24);
    const maxV = Math.max(1, ...b.cells.map((c) => c.volume));
    const maxD = Math.max(1, ...b.cells.map((c) => Math.abs(c.delta)));
    // Candle body range guide (open–close) on the left edge.
    const iO = rowIdx.get(b.cells.length ? (b.cells.find((c) => c.price <= b.open + 1e-9)?.price ?? b.cells[b.cells.length - 1].price).toFixed(8) : "");
    const iC = rowIdx.get(b.cells.length ? (b.cells.find((c) => c.price <= b.close + 1e-9)?.price ?? b.cells[b.cells.length - 1].price).toFixed(8) : "");
    if (iO !== undefined && iC !== undefined) {
      x.fillStyle = b.close >= b.open ? C.up : C.down;
      x.fillRect(x0 + 1, yOf(Math.min(iO, iC)) + 1, 3, (Math.abs(iO - iC) + 1) * g.rowH - 2);
    }
    for (const c of b.cells) {
      const i = rowIdx.get(c.price.toFixed(8));
      if (i === undefined) continue;
      const y = yOf(i), cx = x0 + 6, w = g.colW - 10;
      if (view === "delta") x.fillStyle = alpha(c.delta >= 0 ? C.up : C.down, 0.12 + 0.55 * Math.abs(c.delta) / maxD);
      else x.fillStyle = alpha(C.accent, 0.06 + 0.4 * c.volume / maxV);
      x.fillRect(cx, y + 1, w, g.rowH - 2);
      if (c.price === b.poc) { x.strokeStyle = C.gold; x.lineWidth = 1.5; x.strokeRect(cx + 0.75, y + 1.75, w - 1.5, g.rowH - 3.5); }
      if (c.unknown > 0) { x.fillStyle = C.muted; x.fillRect(cx + w - 3, y + 3, 2, g.rowH - 6); }
      x.textAlign = "center";
      if (view === "bidask" || view === "events") {
        const mid = cx + w / 2;
        x.textAlign = "right"; x.font = `${c.sellImbalance ? "bold " : ""}11px ui-monospace, SFMono-Regular, Menlo, monospace`;
        x.fillStyle = c.sellImbalance ? C.down : C.text; x.fillText(compact(c.bid), mid - 6, y + g.rowH / 2);
        x.textAlign = "center"; x.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace"; x.fillStyle = C.muted; x.fillText("×", mid, y + g.rowH / 2);
        x.textAlign = "left"; x.font = `${c.buyImbalance ? "bold " : ""}11px ui-monospace, SFMono-Regular, Menlo, monospace`;
        x.fillStyle = c.buyImbalance ? C.up : C.text; x.fillText(compact(c.ask), mid + 6, y + g.rowH / 2);
        x.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
      } else {
        x.fillStyle = C.text;
        x.fillText(view === "delta" ? `${c.delta > 0 ? "+" : ""}${compact(c.delta)}` : compact(c.volume), cx + w / 2, y + g.rowH / 2);
      }
    }
    // Stacked imbalances: bars on the right edge of the column (outer = buy, inner = sell); the left edge shows open–close.
    for (const s of b.stacked) {
      const iTop = rowIdx.get(s.to.toFixed(8)), iBot = rowIdx.get(s.from.toFixed(8));
      if (iTop === undefined || iBot === undefined) continue;
      x.fillStyle = s.side === "buy" ? C.up : C.down;
      x.fillRect(s.side === "buy" ? x0 + g.colW - 3 : x0 + g.colW - 7, yOf(iTop) + 1, 3, (iBot - iTop + 1) * g.rowH - 2);
    }
    // Footer: volume, delta, delta %.
    const fy = g.headH + g.rows.length * g.rowH + 6;
    x.textAlign = "center"; x.fillStyle = C.text;
    x.fillText(compact(b.volume), x0 + g.colW / 2, fy + g.rowH / 2);
    x.fillStyle = b.delta >= 0 ? C.up : C.down;
    x.fillText(`${b.delta > 0 ? "+" : ""}${compact(b.delta)}`, x0 + g.colW / 2, fy + g.rowH * 1.5);
    x.fillText(b.deltaPct === null ? "—" : `${(b.deltaPct * 100).toFixed(1)}%`, x0 + g.colW / 2, fy + g.rowH * 2.5);
  });
  if (view === "events" && fe) drawEvents(x, fp, g, fe, rowIdx, yOf, C);
  const fy = g.headH + g.rows.length * g.rowH + 6;
  x.strokeStyle = C.line; x.lineWidth = 1; x.beginPath(); x.moveTo(0, fy - 3); x.lineTo(g.width, fy - 3); x.stroke();
  x.textAlign = "right"; x.fillStyle = C.muted;
  ["Volume", "Delta", "Delta %"].forEach((l, k) => x.fillText(l, g.axisW - 8, fy + g.rowH * (k + 0.5)));
}

/* ---- Delta and cumulative volume delta (B.35): price candles, CVD candles and a delta histogram. ---- */
type CvdGeo = { n: number; colW: number; axisW: number; width: number; height: number; paneH: number; histH: number; gap: number; headH: number; footH: number };
function cvdLayout(s: DeltaSeries): CvdGeo {
  const n = Math.min(s.bars.length, MAX_BARS * 2);
  const colW = 14, axisW = 70, paneH = 170, histH = 90, gap = 22, headH = 18, footH = 20;
  return { n, colW, axisW, width: 6 + n * colW + axisW, height: headH + paneH + gap + paneH + gap + histH + footH, paneH, histH, gap, headH, footH };
}
function drawCvd(cv: HTMLCanvasElement, s: DeltaSeries, g: CvdGeo) {
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.ceil(g.width * dpr); cv.height = Math.ceil(g.height * dpr);
  cv.style.width = `${g.width}px`; cv.style.height = `${g.height}px`;
  const x = cv.getContext("2d");
  if (!x) return;
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const C = themeColors();
  x.clearRect(0, 0, g.width, g.height);
  x.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace"; x.textBaseline = "middle";
  const bars = s.bars.slice(-g.n);
  // The value axis is on the right edge, which stays in view when the chart scrolls to the newest bar.
  const plotR = 6 + g.n * g.colW, ax = plotR + 6;
  const xc = (j: number) => 6 + j * g.colW + g.colW / 2;
  const pane = (top: number, h: number, title: string, rows: { o: number; h: number; l: number; c: number }[], fmt: (v: number) => string) => {
    let hi = -Infinity, lo = Infinity;
    for (const r of rows) { hi = Math.max(hi, r.h); lo = Math.min(lo, r.l); }
    if (hi === lo) { hi += 1; lo -= 1; }
    const pad = (hi - lo) * 0.06; hi += pad; lo -= pad;
    const y = (v: number) => top + ((hi - v) / (hi - lo)) * h;
    x.strokeStyle = C.line; x.lineWidth = 1; x.strokeRect(0.5, top + 0.5, plotR, h);
    x.fillStyle = C.muted; x.textAlign = "left";
    for (let k = 0; k <= 4; k++) { const v = lo + ((hi - lo) * k) / 4; x.fillText(fmt(v), ax, Math.min(top + h - 6, Math.max(top + 7, y(v)))); }
    x.fillStyle = C.text; x.fillText(title, ax, top - 9);
    rows.forEach((r, j) => {
      const col = r.c >= r.o ? C.up : C.down;
      x.strokeStyle = col; x.fillStyle = col; x.lineWidth = 1;
      x.beginPath(); x.moveTo(xc(j) + 0.5, y(r.h)); x.lineTo(xc(j) + 0.5, y(r.l)); x.stroke();
      const top2 = y(Math.max(r.o, r.c)), bh = Math.max(1, Math.abs(y(r.o) - y(r.c)));
      x.fillRect(xc(j) - g.colW * 0.3, top2, g.colW * 0.6, bh);
    });
    return y;
  };
  const pTop = g.headH, cTop = pTop + g.paneH + g.gap, hTop = cTop + g.paneH + g.gap;
  const yP = pane(pTop, g.paneH, "Price", bars.map((b) => ({ o: b.open, h: b.high, l: b.low, c: b.close })), (v) => v.toFixed(2));
  const yC = pane(cTop, g.paneH, "CVD", bars.map((b) => ({ o: b.cvdOpen, h: b.cvdHigh, l: b.cvdLow, c: b.cvdClose })), (v) => compact(Math.round(v)));
  // Session boundaries.
  x.setLineDash([3, 3]); x.strokeStyle = C.muted;
  bars.forEach((b, j) => { if (j > 0 && b.session !== bars[j - 1].session) { const xx = 6 + j * g.colW; x.beginPath(); x.moveTo(xx + 0.5, pTop); x.lineTo(xx + 0.5, hTop + g.histH); x.stroke(); } });
  x.setLineDash([]);
  // Delta histogram.
  const maxD = Math.max(1, ...bars.map((b) => Math.abs(b.delta)));
  const mid = hTop + g.histH / 2;
  x.strokeStyle = C.line; x.strokeRect(0.5, hTop + 0.5, plotR, g.histH);
  x.beginPath(); x.moveTo(0, mid + 0.5); x.lineTo(plotR, mid + 0.5); x.stroke();
  x.fillStyle = C.muted; x.textAlign = "left";
  x.fillText(`+${compact(maxD)}`, ax, hTop + 7); x.fillText("0", ax, mid); x.fillText(`−${compact(maxD)}`, ax, hTop + g.histH - 6);
  x.fillStyle = C.text; x.fillText("Delta", ax, hTop - 9);
  bars.forEach((b, j) => {
    const h = (Math.abs(b.delta) / maxD) * (g.histH / 2 - 4);
    x.fillStyle = alpha(b.delta >= 0 ? C.up : C.down, b.final ? 0.85 : 0.45);
    x.fillRect(xc(j) - g.colW * 0.3, b.delta >= 0 ? mid - h : mid, g.colW * 0.6, Math.max(1, h));
  });
  // Divergence markers: filled triangle = CVD did not confirm a new closing high/low; hollow circle = bar delta against the candle.
  bars.forEach((b, j) => {
    for (const d of b.divergences) {
      const col = d.side === "bearish" ? C.down : C.up;
      x.fillStyle = col; x.strokeStyle = col; x.lineWidth = 1.5;
      if (d.kind === "bar") { const yy = d.side === "bearish" ? yP(b.high) - 7 : yP(b.low) + 7; x.beginPath(); x.arc(xc(j) + 0.5, yy, 3, 0, Math.PI * 2); x.stroke(); }
      else {
        const up = d.kind === "cvd-low", yy = up ? yC(b.cvdLow) + 9 : yC(b.cvdHigh) - 9;
        x.beginPath(); x.moveTo(xc(j) + 0.5, up ? yy - 5 : yy + 5); x.lineTo(xc(j) - 4, up ? yy + 3 : yy - 3); x.lineTo(xc(j) + 5, up ? yy + 3 : yy - 3); x.closePath(); x.fill();
      }
    }
  });
  // Time axis.
  x.fillStyle = C.muted; x.textAlign = "center";
  const every = Math.max(1, Math.ceil(60 / g.colW));
  bars.forEach((b, j) => { if (j % every === 0) { x.textAlign = j === 0 ? "left" : "center"; x.fillText(ist(b.t0), j === 0 ? 2 : xc(j), g.height - g.footH / 2); } });
}

function CvdChart({ fp, reset, thr, themeTick }: { fp: Footprint; reset: CvdReset; thr: number; themeTick: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const s = useMemo(() => deltaSeries(fp, { reset, divergencePct: thr }), [fp, reset, thr]);
  const g = useMemo(() => cvdLayout(s), [s]);
  useEffect(() => { if (ref.current && g.n) drawCvd(ref.current, s, g); }, [s, g, themeTick]);
  useEffect(() => { if (wrap.current) wrap.current.scrollLeft = wrap.current.scrollWidth; }, [g]);
  const last = s.bars.at(-1);
  const count = (k: string) => s.bars.reduce((a, b) => a + b.divergences.filter((d) => d.kind === k || (k === "cvd" && d.kind !== "bar")).length, 0);
  if (!g.n) return <p className="text-xs text-muted">No bars.</p>;
  return (
    <div className="space-y-2">
      <p data-testid="cvd-summary" className="text-[11px] text-muted">
        Known side {(s.coverage * 100).toFixed(1)}% of volume · CVD {s.reset === "session" ? "resets at each IST session" : "continuous"} · last CVD <b className={last && last.cvdClose >= 0 ? "text-up" : "text-down"}>{last ? `${last.cvdClose > 0 ? "+" : ""}${compact(last.cvdClose)}` : "—"}</b>
        {" "}· divergences: {count("cvd")} CVD, {count("bar")} bar{s.bars.length > g.n ? ` · last ${g.n} bars shown` : ""}
      </p>
      <div ref={wrap} className="overflow-x-auto rounded-lg border border-line">
        <canvas ref={ref} role="img" aria-label={last ? `Cumulative delta, ${s.bars.length} bars. Last bar ${ist(last.t0)} IST: delta ${last.delta}, cumulative delta ${last.cvdClose}.` : "Cumulative delta"} />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <span>Delta = buy-aggressor − sell-aggressor volume; unknown-side volume is left out and counted in “known side”.</span>
        <span><span className="text-down">▼</span>/<span className="text-up">▲</span> new closing high/low that cumulative delta did not confirm</span>
        <span><span className="text-down">○</span>/<span className="text-up">○</span> bar delta against the candle (≥ {Math.round(thr * 100)}% of volume)</span>
        <span>Divergences describe the data; they are not trade signals.</span>
      </div>
    </div>
  );
}

/* ---- Absorption, exhaustion and imbalance zones (B.36), drawn over the bid × ask grid. ---- */
function drawEvents(x: CanvasRenderingContext2D, fp: Footprint, g: Geo, fe: FlowEvents, rowIdx: Map<string, number>, yOf: (i: number) => number, C: ReturnType<typeof themeColors>) {
  const off = fp.bars.length - g.bars.length;
  const colX = (bar: number) => g.axisW + (bar - off) * g.colW;
  const row = (p: number) => rowIdx.get(p.toFixed(8));
  const right = g.axisW + g.bars.length * g.colW;
  // Imbalance zones: a band from the bar that formed the zone until the first bar that traded into it (or the end).
  for (const z of fe.zones) {
    const iTop = row(z.to), iBot = row(z.from);
    if (iTop === undefined || iBot === undefined || z.bar < off) continue;
    const x0 = colX(z.bar) + g.colW, x1 = z.testedAt === null ? right : colX(z.testedAt) + g.colW / 2;
    if (x1 <= x0) continue;
    const col = z.side === "buy" ? C.up : C.down;
    x.fillStyle = alpha(col, z.testedAt === null ? 0.16 : 0.07);
    x.fillRect(x0, yOf(iTop) + 1, x1 - x0, (iBot - iTop + 1) * g.rowH - 2);
    x.strokeStyle = alpha(col, 0.7); x.lineWidth = 1; x.setLineDash(z.testedAt === null ? [] : [3, 3]);
    x.strokeRect(x0 + 0.5, yOf(iTop) + 1.5, x1 - x0 - 1, (iBot - iTop + 1) * g.rowH - 3);
    x.setLineDash([]);
  }
  const marks = new Map<string, { labels: string[]; ctx: Set<string> }>();
  const mark = (k: string, l: string, c: string) => { const m = marks.get(k) ?? { labels: [], ctx: new Set<string>() }; if (!m.labels.includes(l)) m.labels.push(l); m.ctx.add(c); marks.set(k, m); };
  for (const e of fe.events) {
    if (e.bar < off) continue;
    const x0 = colX(e.bar), col = e.context === "bullish" ? C.up : C.down;
    const b = fp.bars[e.bar];
    if (e.kind === "absorption" && e.rule === "extreme") {
      const i = row(e.price);
      if (i === undefined) continue;
      x.strokeStyle = col; x.lineWidth = 2.5; x.strokeRect(x0 + 5, yOf(i) + 1, g.colW - 10, g.rowH - 2);
    } else if (e.kind === "absorption") {
      const iH = row(b.cells[0]?.price ?? NaN), iL = row(b.cells[b.cells.length - 1]?.price ?? NaN);
      if (iH === undefined || iL === undefined) continue;
      x.strokeStyle = col; x.lineWidth = 1.5; x.setLineDash([4, 3]);
      x.strokeRect(x0 + 3, yOf(iH) - 1, g.colW - 6, (iL - iH + 1) * g.rowH + 2); x.setLineDash([]);
      mark(`${e.bar}:${b.cells[b.cells.length - 1].price}:below`, "effort", e.context);
    } else {
      mark(`${e.bar}:${e.price}:${e.rule === "high" ? "above" : "below"}`, e.kind === "exhaustion" ? "exhaust" : "unfinished", e.context);
    }
  }
  // Text marks in the empty row just above the high or below the low.
  x.font = "10px ui-sans-serif, system-ui, sans-serif"; x.textAlign = "center";
  for (const [k, m] of marks) {
    const [bar, price, where] = k.split(":");
    const i = row(Number(price)), j = Number(bar);
    if (i === undefined) continue;
    const y = yOf(where === "above" ? i - 1 : i + 1) + g.rowH / 2;
    x.fillStyle = m.ctx.size > 1 ? C.muted : m.ctx.has("bullish") ? C.up : C.down;
    x.fillText(m.labels.join(" · "), colX(j) + g.colW / 2, y);
  }
  x.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
}

const KIND_LABEL: Record<string, string> = { "absorption:extreme": "Absorption at extreme", "absorption:effort": "Effort without result", exhaustion: "Exhaustion", "unfinished-auction": "Unfinished auction" };
function EventList({ fe, fp }: { fe: FlowEvents; fp: Footprint }) {
  const count = (f: (e: FlowEvents["events"][number]) => boolean) => fe.events.filter(f).length;
  const active = fe.zones.filter((z) => z.testedAt === null).length;
  const rows = fe.events.slice(-200).reverse();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <span><span className="inline-block h-2.5 w-3 border-2 border-up align-middle" /> absorption at the low (selling absorbed) · <span className="inline-block h-2.5 w-3 border-2 border-down align-middle" /> at the high (buying absorbed)</span>
        <span><span className="inline-block h-2.5 w-3 border border-dashed border-soft align-middle" /> effort without result (whole bar)</span>
        <span>“exhaust” = thin volume at the extreme · “unfinished” = both sides traded at the extreme</span>
        <span><span className="inline-block h-2.5 w-4 bg-up/20 align-middle" />/<span className="inline-block h-2.5 w-4 bg-down/20 align-middle" /> imbalance zone, solid until a later bar trades into it</span>
      </div>
      <p data-testid="flow-summary" className="text-[11px] text-soft">
        {count((e) => e.kind === "absorption" && e.rule === "extreme")} absorption at extremes · {count((e) => e.rule === "effort")} effort without result · {count((e) => e.kind === "exhaustion")} exhaustion · {count((e) => e.kind === "unfinished-auction")} unfinished auctions ({count((e) => e.kind === "unfinished-auction" && e.revisitedAt != null)} revisited) · {fe.zones.length} imbalance zones ({active} untested)
      </p>
      <p className="text-[11px] text-muted">These describe what the bars contain. They are not trade signals or probabilities and do not identify who traded.</p>
      {rows.length > 0 && (
        <div className="max-h-56 overflow-auto rounded-lg border border-line">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 bg-panel text-muted"><tr><th className="px-2 py-1 font-medium">Time (IST)</th><th className="px-2 py-1 font-medium">Event</th><th className="hidden px-2 py-1 font-medium sm:table-cell">Price</th><th className="px-2 py-1 font-medium">Detail</th></tr></thead>
            <tbody>
              {rows.map((e, k) => (
                <tr key={k} className="border-t border-line align-top">
                  <td className="whitespace-nowrap px-2 py-1 text-muted">{ist(fp.bars[e.bar].t0)}{e.provisional ? " •" : ""}</td>
                  <td className={`whitespace-nowrap px-2 py-1 ${e.context === "bullish" ? "text-up" : "text-down"}`}>{KIND_LABEL[`${e.kind}:${e.rule}`] ?? KIND_LABEL[e.kind]}{e.kind === "unfinished-auction" ? ` (${e.rule})` : ""}</td>
                  <td className="hidden px-2 py-1 font-mono sm:table-cell">{e.price}</td>
                  <td className="px-2 py-1 text-soft">{e.note}{e.kind === "unfinished-auction" ? (e.revisitedAt != null ? ` — revisited ${ist(fp.bars[e.revisitedAt].t0)}` : " — not revisited yet") : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);

/** B.47: run an order-flow strategy on the loaded footprint. Results are a simulation on this sample only. */
function FlowStrategies({ fp }: { fp: Footprint }) {
  const [id, setId] = useState(ORDER_FLOW_STRATEGIES[0].id);
  const [cost, setCost] = useState(0.03);
  const [slip, setSlip] = useState(0.02);
  const [allowApprox, setAllowApprox] = useState(false);
  const spec = ORDER_FLOW_STRATEGIES.find((s) => s.id === id) ?? ORDER_FLOW_STRATEGIES[0];
  const r = useMemo(() => runFlowStrategy(spec, fp, { costPct: cost, slippagePct: slip, allowApproximate: allowApprox }), [spec, fp, cost, slip, allowApprox]);
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const st = r.status === "ok" ? r.stats : null;
  return (
    <div data-testid="flow-strategies" className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1 text-muted">Strategy
          <select aria-label="Order-flow strategy" className={`${sel} max-w-[16rem]`} value={id} onChange={(e) => setId(e.target.value)}>{ORDER_FLOW_STRATEGIES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </label>
        <label className="inline-flex items-center gap-1 text-muted">Cost/side
          <select aria-label="Cost per side" className={sel} value={cost} onChange={(e) => setCost(Number(e.target.value))}>{[0, 0.01, 0.03, 0.05, 0.1].map((k) => <option key={k} value={k}>{k}%</option>)}</select>
        </label>
        <label className="inline-flex items-center gap-1 text-muted">Slippage
          <select aria-label="Slippage per fill" className={sel} value={slip} onChange={(e) => setSlip(Number(e.target.value))}>{[0, 0.01, 0.02, 0.05, 0.1].map((k) => <option key={k} value={k}>{k}%</option>)}</select>
        </label>
        {fp.basis === "snapshot-approximation" && (
          <label className="inline-flex items-center gap-1 text-gold"><input type="checkbox" checked={allowApprox} onChange={(e) => setAllowApprox(e.target.checked)} /> Run on the approximation</label>
        )}
      </div>
      <p className="text-[11px] text-soft">{spec.description}</p>
      {r.status !== "ok" ? (
        <p role="status" className="rounded-md border border-line bg-panel-2 px-3 py-2 text-soft">{r.reason}</p>
      ) : (<>
        {r.flow.approximate && <p className="rounded-md border border-gold/40 bg-gold/10 px-3 py-2 text-gold">Approximate: built from quote snapshots, which do not see every trade. Treat these results as indicative only.</p>}
        <div data-testid="flow-strategy-stats" className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {([
            ["Closed trades", String(st?.trades ?? 0)],
            ["Win rate", st?.winRatePct == null ? "—" : `${st.winRatePct.toFixed(1)}%${st.winRateCi ? ` (${st.winRateCi[0].toFixed(0)}–${st.winRateCi[1].toFixed(0)})` : ""}`],
            ["Net return", pct(st?.totalReturnPct)],
            ["Max drawdown", st?.maxDrawdownPct == null ? "—" : `${st.maxDrawdownPct.toFixed(2)}%`],
            ["Profit factor", st?.profitFactor == null || !Number.isFinite(st.profitFactor) ? "—" : st.profitFactor.toFixed(2)],
            ["Bars used", `${r.flow.finalBars}${r.flow.formingBars ? ` (+${r.flow.formingBars} forming)` : ""}`],
            ["Unknown side", `${(r.flow.unknownShare * 100).toFixed(1)}%`],
          ] as const).map(([k, v]) => (
            <div key={k} className="rounded-md border border-line bg-panel-2 px-2 py-1.5"><div className="text-[10px] text-muted">{k}</div><div className="font-semibold tabular-nums">{v}</div></div>
          ))}
        </div>
        {r.next && <p className="text-[11px] text-soft">Pending at the next bar: {r.next.action} {r.next.side} — {r.next.note}</p>}
        {r.trades.length > 0 ? (
          <div className="max-h-56 overflow-auto rounded-lg border border-line">
            <table className="w-full text-left text-[11px] tabular-nums">
              <thead className="sticky top-0 bg-panel-2 text-muted"><tr><th className="px-2 py-1">Side</th><th className="px-2 py-1">Entry (IST)</th><th className="px-2 py-1">Entry</th><th className="px-2 py-1">Exit</th><th className="px-2 py-1">Reason</th><th className="px-2 py-1">Bars</th><th className="px-2 py-1">Net</th></tr></thead>
              <tbody>
                {r.trades.slice(-100).reverse().map((t) => (
                  <tr key={`${t.entryIndex}-${t.side}`} className="border-t border-line">
                    <td className={`px-2 py-1 font-medium ${t.side === "long" ? "text-up" : "text-down"}`}>{t.side}</td>
                    <td className="whitespace-nowrap px-2 py-1 text-muted">{istDate(t.entryTime)} {ist(t.entryTime)}</td>
                    <td className="px-2 py-1">{t.entryPrice.toFixed(2)}</td><td className="px-2 py-1">{t.exitPrice.toFixed(2)}</td>
                    <td className="px-2 py-1 text-soft">{t.exitReason}</td><td className="px-2 py-1">{t.barsHeld}</td>
                    <td className={`px-2 py-1 ${t.netPct >= 0 ? "text-up" : "text-down"}`}>{pct(t.netPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-soft">No closed trades on this sample.</p>}
        <FlowBacktestView key={`${spec.id}`} spec={spec} fp={fp} cost={cost} slip={slip} allowApprox={allowApprox} />
        <details className="text-[11px] text-muted"><summary className="cursor-pointer text-soft">Assumptions</summary><ul className="mt-1 list-disc space-y-0.5 pl-5">{r.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></details>
      </>)}
    </div>
  );
}

/** B.48: per-session results, cost sensitivity and a walk-forward overfitting check for the chosen strategy. */
function FlowBacktestView({ spec, fp, cost, slip, allowApprox }: { spec: StrategySpec; fp: Footprint; cost: number; slip: number; allowApprox: boolean }) {
  const [open, setOpen] = useState(false);
  const [wf, setWf] = useState<{ key: string; r: FlowWalkForward } | null>(null);
  const opts = { costPct: cost, slippagePct: slip, allowApproximate: allowApprox };
  const key = `${spec.id}|${cost}|${slip}|${allowApprox}|${fp.bars.length}|${fp.options.timeframeS}`;
  const bt = useMemo(() => (open ? flowBacktest(spec, fp, { costPct: cost, slippagePct: slip, allowApproximate: allowApprox }) : null), [open, spec, fp, cost, slip, allowApprox]);
  const w = wf && wf.key === key ? wf.r : null;
  const th = "px-2 py-1 font-medium", td = "px-2 py-1";
  return (
    <details data-testid="flow-backtest" className="rounded-lg border border-line" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer px-3 py-2 font-medium text-soft">Backtest detail: sessions, costs, walk-forward</summary>
      {bt && bt.status !== "ok" && <p className="px-3 pb-3 text-soft">{bt.reason}</p>}
      {bt && bt.status === "ok" && (
        <div className="space-y-3 px-3 pb-3">
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="overflow-x-auto rounded-md border border-line">
              <table className="w-full text-left text-[11px] tabular-nums" aria-label="Results by session">
                <thead className="bg-panel-2 text-muted"><tr><th className={th}>Session (IST)</th><th className={th}>Bars</th><th className={th}>Trades</th><th className={th}>Wins</th><th className={th}>Net</th><th className={th}>Known side</th></tr></thead>
                <tbody>{bt.sessions.map((r) => (
                  <tr key={r.session} className="border-t border-line">
                    <td className={`${td} whitespace-nowrap`}>{r.session}</td><td className={td}>{r.bars}</td><td className={td}>{r.trades}</td><td className={td}>{r.wins}</td>
                    <td className={`${td} ${(r.netReturnPct ?? 0) >= 0 ? "text-up" : "text-down"}`}>{pct(r.netReturnPct)}</td>
                    <td className={`${td} ${(r.knownSidePct ?? 100) < 80 ? "text-gold" : ""}`}>{r.knownSidePct === null ? "—" : `${r.knownSidePct}%`}</td>
                  </tr>))}</tbody>
              </table>
            </div>
            <div className="overflow-x-auto rounded-md border border-line">
              <table className="w-full text-left text-[11px] tabular-nums" aria-label="Cost sensitivity">
                <thead className="bg-panel-2 text-muted"><tr><th className={th}>Cost/side</th><th className={th}>Trades</th><th className={th}>Net</th><th className={th}>Win rate</th><th className={th}>Profit factor</th></tr></thead>
                <tbody>{bt.costs.map((c) => (
                  <tr key={c.costPct} className={`border-t border-line ${c.costPct === cost ? "font-semibold" : ""}`}>
                    <td className={td}>{c.costPct}%</td><td className={td}>{c.trades}</td>
                    <td className={`${td} ${(c.netReturnPct ?? 0) >= 0 ? "text-up" : "text-down"}`}>{pct(c.netReturnPct)}</td>
                    <td className={td}>{c.winRatePct == null ? "—" : `${c.winRatePct.toFixed(1)}%`}</td><td className={td}>{c.profitFactor == null ? "—" : c.profitFactor.toFixed(2)}</td>
                  </tr>))}</tbody>
              </table>
              <p className="border-t border-line px-2 py-1 text-[11px] text-soft">Break-even cost per side: <b>{bt.breakEvenCostPct === null ? "—" : `${bt.breakEvenCostPct.toFixed(3)}%`}</b>{bt.breakEvenCostPct !== null && bt.breakEvenCostPct <= 0 ? " — the trades lose before any cost" : ""}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            <span>Excursions: avg MFE {pct(bt.report.excursions.avgMfePct, 3)}, avg MAE {pct(bt.report.excursions.avgMaePct, 3)}</span>
            <span>· longest losing streak {bt.report.streaks.maxLosses}</span>
            {bt.report.warnings.map((x) => <span key={x} className="text-gold">· {x}</span>)}
          </div>
          <div className="space-y-1">
            <button onClick={() => setWf({ key, r: flowWalkForward(spec, fp, { ...opts, folds: 4, cscvBlocks: 6, minTrades: 10 }) })} className="rounded-md border border-line px-2 py-1 text-xs text-soft hover:border-accent">
              {w ? "Re-run walk-forward check" : "Run walk-forward check"}
            </button>
            {w && w.status !== "ok" && <p className="text-soft">{w.reason}</p>}
            {w && w.status === "ok" && (
              <div data-testid="flow-walkforward" className="rounded-md border border-line bg-panel-2 px-3 py-2 text-[11px] text-soft">
                <p>{w.result.combos} combinations of {w.ranges.map((r) => `${spec.params.find((p) => p.key === r.key)?.label ?? r.key} ${r.from}–${r.to}`).join(", ")}; parameters chosen on earlier blocks, judged on the next.</p>
                <p className="mt-1 font-medium">Out of sample: {w.result.walkForward.trades} trades, net {pct(w.result.walkForward.stats.totalReturnPct)}, win rate {w.result.walkForward.stats.winRatePct == null ? "—" : `${w.result.walkForward.stats.winRatePct.toFixed(1)}%`}
                  {w.result.pbo ? ` · PBO ${w.result.pbo.pbo}% of ${w.result.pbo.splits} splits` : " · PBO needs at least two combinations with trades"}</p>
                <p className="mt-1 text-muted">PBO is the share of splits where the in-sample best ranked in the bottom half out of sample: a frequency over this sample, not a probability of future loss.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </details>
  );
}

function toCsv(fp: Footprint): string {
  const out = [`# ${fp.label}`, `# basis=${fp.basis} instrument=${fp.instrument} rowSize=${fp.rowSize} timeframeS=${fp.options.timeframeS} version=${fp.version}`, "bar_start_utc,price,bid,ask,unknown,volume,delta,buy_imbalance,sell_imbalance,poc,bar_final"];
  for (const b of fp.bars) for (const c of b.cells) out.push([new Date(b.t0 * 1000).toISOString(), c.price, c.bid, c.ask, c.unknown, c.volume, c.delta, c.buyImbalance ? 1 : 0, c.sellImbalance ? 1 : 0, c.price === b.poc ? 1 : 0, b.final ? 1 : 0].join(","));
  return out.join("\n") + "\n";
}

export function FootprintPanel({ onClose, initialView = "bidask", instrument }: { onClose(): void; initialView?: FootprintView; instrument: string }) {
  const [src, setSrc] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<FootprintView>(initialView);
  const [tf, setTf] = useState(60);
  const [tick, setTick] = useState("0.05");
  const [rowTicks, setRowTicks] = useState(1);
  const [ratio, setRatio] = useState(3);
  const [stack, setStack] = useState(3);
  const [pick, setPick] = useState("");
  const [reset, setReset] = useState<CvdReset>("session");
  const [thr, setThr] = useState(0.2);
  const [absorbMult, setAbsorbMult] = useState(2.5);
  const [exhaustPct, setExhaustPct] = useState(0.1);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [themeTick, setThemeTick] = useState(0);
  const [feedDate, setFeedDate] = useState("");
  const [feed, setFeed] = useState<FeedInfo | null>(null);

  // The owner's recorded broker feed for this chart (owner only; anyone else gets 404 and keeps the file loader).
  useEffect(() => {
    if (!instrument) return;
    let live = true;
    void loadRecordedFlow(instrument, feedDate).then((d) => {
      if (!d || !live) return;
      setFeed({ series: d.series, note: d.note, recorder: d.recorder });
      if (d.minutes.length) {
        if (d.tick && d.tick > 0) setTick(String(d.tick));
        setSrc((cur) => (cur && cur.kind !== "feed" ? cur : { kind: "feed", name: d.series ?? instrument, minutes: d.minutes, provider: d.provider, source: d.source, note: d.note, fetchedAt: d.fetchedAt }));
      } else setSrc((cur) => (cur?.kind === "feed" ? null : cur));
    });
    return () => { live = false; };
  }, [instrument, feedDate]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const mo = new MutationObserver(() => setThemeTick((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => { window.removeEventListener("keydown", onKey); mo.disconnect(); };
  }, [onClose]);

  const load = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (f.size > MAX_IMPORT_BYTES) { setError("The file is larger than 50 MB."); return; }
    const text = await f.text();
    if (text.trimStart().startsWith("{")) {
      const r = parseRecording(text);
      if ("error" in r) { setError(r.error); return; }
      if (!r.quotes.size) { setError("The recording has no quote snapshots."); return; }
      setPick([...r.quotes.keys()][0]);
      setSrc({ kind: "recording", name: f.name, data: r });
    } else {
      const r = parseTradesCsv(text, instrument || "file", f.name);
      if ("error" in r) { setError(r.error); return; }
      if (!r.trades.length) { setError(`No valid trades (${r.rejected.length} rows rejected; first: ${r.rejected[0]?.reason ?? "—"}).`); return; }
      setSrc({ kind: "trades", name: f.name, data: r });
    }
  };

  const built = useMemo((): { fp: Footprint } | { error: string } | null => {
    if (!src) return null;
    const t = Number(tick);
    if (!(t > 0)) return { error: "Tick size must be a positive number." };
    const opts = { timeframeS: tf, tick: t, rowTicks, imbalanceRatio: ratio, stackedRows: stack };
    try {
      if (src.kind === "trades") return { fp: footprintFromTrades(src.data.trades, opts) };
      if (src.kind === "feed") return { fp: footprintFromMinutes(src.minutes, opts, { provider: src.provider, source: src.source }, src.fetchedAt) };
      const quotes = src.data.quotes.get(pick) ?? [];
      return { fp: footprintFromIntervals(inferFlowFromSnapshots(quotes).intervals, opts) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [src, tf, tick, rowTicks, ratio, stack, pick]);

  const fp = built && "fp" in built ? built.fp : null;
  const geo = useMemo(() => (fp && view !== "cvd" && view !== "strategies" && view !== "momentum" && view !== "ai" ? layout(fp, view) : null), [fp, view]);
  // XFlow Momentum (B.56) reads the loaded events directly: identified trades, or inferred snapshot intervals.
  const mom = useMemo(() => {
    if (!src || view !== "momentum" || src.kind === "feed") return null;
    if (src.kind === "trades") return { events: eventsFromTrades(src.data.trades), basis: "classified-trades" as const, depth: null };
    return { events: eventsFromIntervals(inferFlowFromSnapshots(src.data.quotes.get(pick) ?? []).intervals), basis: "snapshot-approximation" as const, depth: src.data.depth.get(pick) ?? null };
  }, [src, view, pick]);
  const fe = useMemo(() => (fp && view === "events" ? flowEvents(fp, { absorbMult, exhaustPct }) : null), [fp, view, absorbMult, exhaustPct]);
  useEffect(() => {
    if (cvRef.current && fp && geo && !("error" in geo)) draw(cvRef.current, fp, geo, view, fe);
  }, [fp, geo, view, fe, themeTick]);
  // On a new footprint, bring the latest bar and its close into view (the newest data is on the right).
  useEffect(() => {
    const body = bodyRef.current, wrap = wrapRef.current, cv = cvRef.current;
    if (!body || !wrap || !cv || !geo || "error" in geo) return;
    const lastBar = geo.bars[geo.bars.length - 1];
    const i = geo.rows.findIndex((p) => p <= lastBar.close + 1e-9);
    wrap.scrollLeft = wrap.scrollWidth;
    const y = cv.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop + geo.headH + Math.max(0, i) * geo.rowH;
    body.scrollTop = Math.max(0, y - body.clientHeight / 2);
  }, [geo]);

  const approx = fp?.basis !== "classified-trades";
  const seen = feed?.recorder.find((x) => x.source === "dhan-feed");
  const sideTotal = fp ? Object.values(fp.sideMethods).reduce((a, b) => a + b, 0) : 0;
  const last = fp?.bars.at(-1);
  const download = () => {
    if (!fp) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([toCsv(fp)], { type: "text/csv" }));
    a.download = `footprint-${fp.instrument.replace(/[^\w.-]+/g, "_")}-${fp.options.timeframeS}s.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const viewBtn = (id: FootprintView, label: string) => (
    <button key={id} onClick={() => setView(id)} aria-pressed={view === id}
      className={`h-7 whitespace-nowrap px-2.5 text-xs ${view === id ? "bg-accent/15 font-medium text-accent" : "text-muted hover:text-white"}`}>{label}</button>
  );

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Footprint" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">Footprint</h2>
            <p className="text-xs text-muted">Volume at each price inside each bar, split into bid (sell-initiated) and ask (buy-initiated). The CVD view adds cumulative delta and delta per bar; Strategies runs the order-flow strategy library on the loaded trades; Momentum measures how fast and how persistently aggressive flow arrives and when it fades (XFlow Momentum); Multi-AI asks each configured AI provider to read the same computed summary. Built from the owner&apos;s recorded broker feed when one exists for this chart, or from a file you load (a file stays in this browser).</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-xs">
          <label className="inline-flex h-7 cursor-pointer items-center rounded-md border border-line bg-panel-2 px-2.5 font-medium hover:border-accent">
            {src ? "Load another file" : "Load file"}
            <input type="file" accept=".csv,.txt,.jsonl" className="sr-only" aria-label="Load trades CSV or recording" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {feed && (
            <label className="inline-flex items-center gap-1 text-muted">Recorded day
              <input type="date" aria-label="Recorded day" className={sel} value={feedDate} onChange={(e) => setFeedDate(e.target.value)} />
            </label>
          )}
          {src?.kind === "recording" && src.data.quotes.size > 1 && (
            <select aria-label="Instrument" className={sel} value={pick} onChange={(e) => setPick(e.target.value)}>
              {[...src.data.quotes.keys()].map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          )}
          <select aria-label="Bar length" className={sel} value={tf} onChange={(e) => setTf(Number(e.target.value))}>{TIMEFRAMES.map(([s, l]) => <option key={s} value={s}>{l}</option>)}</select>
          <label className="inline-flex items-center gap-1 text-muted">Tick <input aria-label="Tick size" inputMode="decimal" className={`${sel} w-16`} value={tick} onChange={(e) => setTick(e.target.value)} /></label>
          <label className="inline-flex items-center gap-1 text-muted">Row size
            <select aria-label="Row size in ticks" className={sel} value={rowTicks} onChange={(e) => setRowTicks(Number(e.target.value))}>{[1, 2, 4, 5, 10, 20, 50].map((k) => <option key={k} value={k}>{k} tick{k > 1 ? "s" : ""}</option>)}</select>
          </label>
          <label className="inline-flex items-center gap-1 text-muted">Imbalance
            <select aria-label="Imbalance ratio" className={sel} value={ratio} onChange={(e) => setRatio(Number(e.target.value))}>{[1.5, 2, 2.5, 3, 4, 5].map((k) => <option key={k} value={k}>{k * 100}%</option>)}</select>
          </label>
          <label className="inline-flex items-center gap-1 text-muted">Stack
            <select aria-label="Stacked imbalance rows" className={sel} value={stack} onChange={(e) => setStack(Number(e.target.value))}>{[2, 3, 4, 5].map((k) => <option key={k} value={k}>{k} rows</option>)}</select>
          </label>
          {view === "cvd" && (<>
            <label className="inline-flex items-center gap-1 text-muted">CVD
              <select aria-label="Cumulative delta reset" className={sel} value={reset} onChange={(e) => setReset(e.target.value as CvdReset)}><option value="session">Session reset</option><option value="none">Continuous</option></select>
            </label>
            <label className="inline-flex items-center gap-1 text-muted">Divergence
              <select aria-label="Bar divergence threshold" className={sel} value={thr} onChange={(e) => setThr(Number(e.target.value))}>{[0, 0.1, 0.2, 0.3, 0.5].map((k) => <option key={k} value={k}>≥ {k * 100}%</option>)}</select>
            </label>
          </>)}
          {view === "events" && (<>
            <label className="inline-flex items-center gap-1 text-muted">Absorption
              <select aria-label="Absorption multiple of mean row volume" className={sel} value={absorbMult} onChange={(e) => setAbsorbMult(Number(e.target.value))}>{[2, 2.5, 3, 4, 5].map((k) => <option key={k} value={k}>≥ {k}× row</option>)}</select>
            </label>
            <label className="inline-flex items-center gap-1 text-muted">Exhaustion
              <select aria-label="Exhaustion share of mean row volume" className={sel} value={exhaustPct} onChange={(e) => setExhaustPct(Number(e.target.value))}>{[0.05, 0.1, 0.2, 0.3].map((k) => <option key={k} value={k}>≤ {k * 100}%</option>)}</select>
            </label>
          </>)}
          <div role="group" aria-label="Cell view" className="ml-auto inline-flex overflow-hidden rounded-md border border-line">
            {viewBtn("bidask", "Bid × Ask")}{viewBtn("volume", "Volume")}{viewBtn("delta", "Delta")}{viewBtn("cvd", "CVD")}{viewBtn("events", "Absorption")}{viewBtn("strategies", "Strategies")}{viewBtn("momentum", "Momentum")}{viewBtn("ai", "Multi-AI")}
          </div>
        </div>

        <div ref={bodyRef} className="min-h-0 flex-1 overflow-auto">
          {error && <p role="alert" className="m-4 rounded-md border border-down/40 bg-down/10 px-3 py-2 text-xs text-down">{error}</p>}
          {!src && !error && (
            <div className="space-y-3 p-4 text-xs text-muted">
              {feed ? (
                <p className="text-sm text-soft" data-testid="footprint-feed-empty">
                  No recorded order flow for {feedDate || "the latest day"} on this chart yet. {feed.note ?? ""}
                  {seen ? ` The recorder last reported ${new Date(seen.seenAt).toLocaleString("en-IN")} (${seen.info.state ?? "unknown"}${seen.info.note ? `: ${seen.info.note}` : ""}).` : " The recorder has not reported yet: it runs on your server during market hours (see Operations → Feed recorder)."}
                </p>
              ) : (
                <p className="text-sm text-soft">No footprint yet. The live order flow is recorded from the owner&apos;s broker feed; on this account it is not available, so load one of these files:</p>
              )}
              <p>Or load a file:</p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li><b className="text-soft">Trades CSV</b> — one row per executed trade with columns <code>time, price, qty, trade_id</code> and optionally <code>side</code> (B/S). This gives a true footprint. A side column is used as given (marked “file-supplied”); without one the tick rule is applied.</li>
                <li><b className="text-soft">TradestXPro recording</b> (<code>txp-microstructure-v1</code>) — quote snapshots. This gives an <b className="text-soft">approximate</b> footprint: each interval&apos;s volume is placed at its last price on one side.</li>
              </ul>
              <p>Times without a zone are read as IST. Only load data you are entitled to use. Nothing is uploaded.</p>
            </div>
          )}
          {built && "error" in built && <p role="alert" className="m-4 text-xs text-down">{built.error}</p>}
          {fp && (
            <div className="space-y-2 p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span data-testid="footprint-basis" className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${approx ? "bg-gold/15 text-gold" : "bg-up/15 text-up"}`}>{fp.basis === "broker-ticks" ? "Broker feed" : approx ? "Approximation" : "Trades"}</span>
                <span className="text-soft">{fp.label}</span>
                {src?.kind === "feed" && src.note && <span className="text-gold">{src.note}</span>}
              </div>
              <p className="text-[11px] text-muted">
                {fp.instrument} · {fp.bars.length} bar{fp.bars.length === 1 ? "" : "s"}{view !== "cvd" && view !== "strategies" && view !== "momentum" && view !== "ai" && fp.bars.length > MAX_BARS ? ` (last ${MAX_BARS} shown)` : ""}
                {fp.bars[0] ? ` · ${istDate(fp.bars[0].t0)} IST` : ""} · row {fp.rowSize}
                {src?.kind === "trades" && src.data.rejected.length > 0 ? ` · ${src.data.rejected.length} rows rejected (first: row ${src.data.rejected[0].row}, ${src.data.rejected[0].reason})` : ""}
                {fp.rejected.length > 0 ? ` · ${fp.rejected.length} events rejected` : ""}
                {sideTotal > 0 ? ` · side: ${Object.entries(fp.sideMethods).map(([k, v]) => `${k} ${Math.round((100 * v) / sideTotal)}%`).join(", ")}` : ""}
              </p>
              {view === "ai" ? <MicroConsensusView fp={fp} /> : view === "momentum" && src?.kind === "feed" ? <p className="text-xs text-muted">Momentum needs the individual updates: load the day&apos;s raw recording file (data/YEAR/DATE.jsonl on your server) for this view.</p> : view === "momentum" && mom ? <FlowMomentumView events={mom.events} basis={mom.basis} depth={mom.depth} fp={fp} /> : view === "strategies" ? <FlowStrategies fp={fp} /> : view === "cvd" ? <CvdChart fp={fp} reset={reset} thr={thr} themeTick={themeTick} /> : (<>
                {geo && "error" in geo ? <p role="alert" className="text-xs text-down">{geo.error}</p> : (
                  <div ref={wrapRef} className="overflow-x-auto rounded-lg border border-line">
                    <canvas ref={cvRef} role="img" aria-label={last ? `Footprint, ${fp.bars.length} bars. Last bar ${ist(last.t0)} IST: volume ${last.volume}, delta ${last.delta}, point of control ${last.poc}.` : "Footprint"} />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
                  <span><b className="text-up">bold green</b> ask = buy imbalance; <b className="text-down">bold red</b> bid = sell imbalance (diagonal, {ratio * 100}%)</span>
                  <span><span className="inline-block h-2 w-2 border border-gold align-middle" /> point of control</span>
                  <span>right-edge bars = stacked imbalance, ≥ {stack} rows (outer green buy, inner red sell); left edge = bar open–close</span>
                  <span>grey tick = volume with unknown side</span>
                  <span className="text-gold">•</span><span className="-ml-3">bar still forming</span>
                  <button onClick={download} className="ml-auto rounded-md border border-line px-2 py-1 text-xs text-soft hover:border-accent">Download CSV</button>
                </div>
                {view === "events" && fe && <EventList fe={fe} fp={fp} />}
              </>)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
