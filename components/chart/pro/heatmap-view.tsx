"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { DepthSnapshot } from "@/lib/xchart-pro/contracts/market-data";
import { autoBucket, cellQuantile, liquidityHeatmap, type Heatmap } from "@/lib/xchart-pro/liquidity/heatmap";

/**
 * Historical liquidity heatmap (B.40) for recorded depth snapshots: time across, price up, colour = time-weighted
 * displayed size (bids green, asks red). Cells a snapshot did not observe stay blank; buckets with no snapshot are
 * shaded as gaps. Read-only, drawn in this browser.
 */
const BUCKETS = [0, 1, 5, 15, 30, 60, 300, 900] as const; // 0 = auto
const istClock = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(11, 19);
const fmtQ = (v: number) => Math.round(v).toLocaleString("en-IN");

function colors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (k: string, f: string) => cs.getPropertyValue(k).trim() || f;
  return { muted: v("--color-muted", "#8b95a7"), line: v("--color-line", "rgba(127,127,127,.2)"), up: v("--color-up", "#22c55e"), down: v("--color-down", "#f43f5e"), accent: v("--color-accent", "#38bdf8") };
}
/** Hex colour with alpha; other colour formats are returned as they are and the alpha goes to globalAlpha. */
const hexA = (c: string, a: number) => (c.startsWith("#") && c.length === 7 ? c + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0") : c);

export function HeatmapView({ snaps, label }: { snaps: DepthSnapshot[]; label: string }) {
  const [bucketPick, setBucketPick] = useState<number>(0);
  const [side, setSide] = useState<"both" | "bid" | "ask">("both");
  const [hover, setHover] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const geo = useRef<{ x0: number; y0: number; pw: number; ph: number } | null>(null);

  useEffect(() => {
    const mo = new MutationObserver(() => setTick((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    const ro = new ResizeObserver(() => setTick((n) => n + 1));
    if (boxRef.current) ro.observe(boxRef.current);
    return () => { mo.disconnect(); ro.disconnect(); };
  }, []);

  const span = snaps.length > 1 ? snaps[snaps.length - 1].p.receiptTime - snaps[0].p.receiptTime : 0;
  const bucketS = bucketPick || autoBucket(span, 600);
  const res = useMemo((): { h: Heatmap; scale: number } | { error: string } | null => {
    if (!snaps.length) return null;
    try {
      const h = liquidityHeatmap(snaps, { bucketS, maxGapS: 30 });
      return { h, scale: cellQuantile(h, 0.995) || h.maxQty || 1 };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [snaps, bucketS]);

  useEffect(() => {
    const cv = cvRef.current, box = boxRef.current;
    if (!cv || !box || !res || "error" in res) return;
    const { h, scale } = res;
    const W = Math.max(280, box.clientWidth), H = 340, dpr = window.devicePixelRatio || 1;
    cv.width = Math.ceil(W * dpr); cv.height = Math.ceil(H * dpr); cv.style.width = `${W}px`; cv.style.height = `${H}px`;
    const x = cv.getContext("2d");
    if (!x) return;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, W, H);
    const C = colors();
    const x0 = 8, y0 = 8, pw = W - 72, ph = H - 30;
    geo.current = { x0, y0, pw, ph };
    const cols = h.times.length, rows = h.prices.length;
    const cw = pw / cols, rh = ph / rows;
    // Gaps: buckets with no observed time.
    x.fillStyle = hexA(C.muted, 0.12);
    // Integer pixel edges so neighbouring cells neither overlap (darker seams) nor leave gaps.
    const cx = (c: number) => Math.round(x0 + c * cw), ry = (r: number) => Math.round(y0 + ph - r * rh);
    for (let c = 0; c < cols; c++) if (h.coverage[c] === 0) x.fillRect(cx(c), y0, cx(c + 1) - cx(c), ph);
    const cell = (g: Float64Array, col: string) => {
      for (let r = 0; r < rows; r++) {
        const yTop = ry(r + 1), yH = ry(r) - yTop;
        for (let c = 0; c < cols; c++) {
          const v = g[r * cols + c];
          if (!(v > 0)) continue;
          const a = 0.06 + 0.94 * Math.min(1, v / scale); // linear, so large resting sizes stand out
          x.fillStyle = hexA(col, a);
          x.fillRect(cx(c), yTop, cx(c + 1) - cx(c), yH);
        }
      }
    };
    if (side !== "ask") cell(h.bid, C.up);
    if (side !== "bid") cell(h.ask, C.down);
    // Mid line.
    const lo = h.prices[0] - (h.tick * h.rowTicks) / 2, hi = h.prices[rows - 1] + (h.tick * h.rowTicks) / 2;
    const Y = (p: number) => y0 + ph - ((p - lo) / (hi - lo)) * ph;
    x.strokeStyle = C.accent; x.lineWidth = 1.25; x.beginPath();
    let pen = false;
    for (let c = 0; c < cols; c++) {
      const m = h.mid[c];
      if (m === null) { pen = false; continue; }
      const px = x0 + (c + 0.5) * cw;
      if (pen) x.lineTo(px, Y(m)); else x.moveTo(px, Y(m));
      pen = true;
    }
    x.stroke();
    // Frame and axes.
    x.strokeStyle = C.line; x.lineWidth = 1; x.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph);
    x.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace"; x.fillStyle = C.muted; x.textBaseline = "middle"; x.textAlign = "left";
    const nP = Math.min(6, rows);
    for (let k = 0; k < nP; k++) { const r = Math.min(rows - 1, Math.round(((k + 0.5) * rows) / nP - 0.5)); x.fillText(h.prices[r].toFixed(2), x0 + pw + 6, Y(h.prices[r])); }
    const nT = pw < 420 ? 2 : 4;
    for (let k = 0; k <= nT; k++) {
      const t = h.times[0] + ((cols * h.bucketS) * k) / nT;
      x.textAlign = k === 0 ? "left" : k === nT ? "right" : "center";
      x.fillText(istClock(t), x0 + (pw * k) / nT, H - 10);
    }
  }, [res, side, tick]);

  const onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const g = geo.current;
    if (!g || !res || "error" in res) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left - g.x0, py = e.clientY - rect.top - g.y0;
    const { h } = res, cols = h.times.length, rows = h.prices.length;
    if (px < 0 || py < 0 || px > g.pw || py > g.ph) { setHover(null); return; }
    const c = Math.min(cols - 1, Math.floor((px / g.pw) * cols)), r = Math.min(rows - 1, Math.floor(((g.ph - py) / g.ph) * rows));
    const b = h.bid[r * cols + c], a = h.ask[r * cols + c];
    const part = (v: number, s: string) => (Number.isNaN(v) ? `${s} not observed` : `${s} ${fmtQ(v)}`);
    setHover(`${istClock(h.times[c])} · ${h.prices[r].toFixed(2)} · ${part(b, "bid")} · ${part(a, "ask")} · ${Math.round(h.coverage[c] * 100)}% of the bucket observed`);
  };

  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  if (!snaps.length) return <p className="rounded-lg border border-dashed border-line p-3 text-xs text-muted">No depth snapshots yet. {label}</p>;
  if (!res) return null;
  if ("error" in res) return <p role="alert" className="text-xs text-down">{res.error}</p>;
  const { h, scale } = res;
  const avgCov = h.coverage.reduce((s, v) => s + v, 0) / Math.max(1, h.coverage.length);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="inline-flex items-center gap-1 text-muted">Bucket
          <select aria-label="Bucket" className={sel} value={bucketPick} onChange={(e) => setBucketPick(Number(e.target.value))}>
            {BUCKETS.map((b) => <option key={b} value={b}>{b === 0 ? `Auto (${bucketS < 60 ? `${bucketS} s` : `${bucketS / 60} min`})` : b < 60 ? `${b} s` : `${b / 60} min`}</option>)}
          </select>
        </label>
        <label className="inline-flex items-center gap-1 text-muted">Side
          <select aria-label="Heatmap side" className={sel} value={side} onChange={(e) => setSide(e.target.value as typeof side)}>
            <option value="both">Bids and asks</option><option value="bid">Bids</option><option value="ask">Asks</option>
          </select>
        </label>
      </div>
      <p data-testid="heatmap-summary" className="text-[11px] text-soft">
        {label} · {h.snapshots.toLocaleString("en-IN")} snapshots · {h.times.length} × {h.prices.length} cells{h.rowTicks > 1 ? ` (${h.rowTicks} ticks per row)` : ""} · {Math.round(avgCov * 100)}% of the time observed{h.gaps ? ` · ${h.gaps} gaps over 30 s` : ""}{h.rejected.length ? ` · ${h.rejected.length} snapshots rejected (${h.rejected[0].reason})` : ""}
      </p>
      <div ref={boxRef} className="rounded-lg border border-line">
        <canvas ref={cvRef} role="img" aria-label={`Liquidity heatmap: ${h.times.length} time buckets by ${h.prices.length} price rows`} onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
      </div>
      <p aria-live="polite" className="min-h-4 font-mono text-[11px] text-soft">{hover ?? "Point at a cell for its values."}</p>
      <p className="text-[11px] text-muted">
        Colour: average displayed size while the price was observed, bids <span className="text-up">green</span>, asks <span className="text-down">red</span>; full colour at {fmtQ(scale)} (99.5th percentile of the shown cells — a display scale only). The line is the mid. Blank cells were outside the levels the source sent; shaded columns had no snapshot. A snapshot counts only forward from when it was received, for at most 30 s. Sizes are resting orders, not traded volume, and a change does not show whether orders were filled or cancelled.
      </p>
    </div>
  );
}
