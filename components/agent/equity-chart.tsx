"use client";

import Link from "next/link";
import type { StockAnalysis } from "@/lib/agent/equity/service";
import { chartHref } from "@/lib/options/chart-links";

// Price chart for the Equity Agent: last ~12 months of closes with the 50/200-day averages, the buy
// zone, stop-loss, targets and the 52-week high. Plain SVG (no chart library).

const W = 820;
const H = 320;
const PAD = { l: 8, r: 92, t: 12, b: 24 };

export function EquityChart({ a }: { a: StockAnalysis }) {
  const pts = a.chart;
  if (pts.length < 2) return null;
  const p = a.plan;
  const levels: { v: number; label: string; cls: string; dash?: boolean }[] = [];
  if (p.target2) levels.push({ v: p.target2, label: `T2 ${p.target2}`, cls: "stroke-up text-up" });
  if (p.target1) levels.push({ v: p.target1, label: `T1 ${p.target1}`, cls: "stroke-up text-up" });
  if (p.stopLoss) levels.push({ v: p.stopLoss, label: `SL ${p.stopLoss}`, cls: "stroke-down text-down" });
  levels.push({ v: a.metrics.high52, label: `52w H ${a.metrics.high52}`, cls: "stroke-muted text-muted", dash: true });
  const vals = [...pts.flatMap((x) => [x.c, x.dma50 ?? x.c, x.dma200 ?? x.c]), ...levels.map((l) => l.v), p.entryLow ?? a.price, p.entryHigh ?? a.price];
  const lo = Math.min(...vals) * 0.98;
  const hi = Math.max(...vals) * 1.02;
  const x = (i: number) => PAD.l + (i / (pts.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const path = (k: "c" | "dma50" | "dma200") =>
    pts.reduce((s, pt, i) => (pt[k] === null ? s : `${s}${s ? "L" : "M"}${x(i).toFixed(1)},${y(pt[k] as number).toFixed(1)}`), "");
  const months = pts.map((pt, i) => ({ i, d: new Date(pt.t * 1000) })).filter((m, j, arr) => j > 0 && m.d.getUTCMonth() !== arr[j - 1].d.getUTCMonth());
  return (
    <figure className="space-y-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${a.symbol} price chart with moving averages and plan levels`}>
        {p.entryLow && p.entryHigh && (
          <rect x={PAD.l} width={W - PAD.l - PAD.r} y={y(p.entryHigh)} height={Math.max(2, y(p.entryLow) - y(p.entryHigh))} className="fill-accent/15" />
        )}
        {months.map((m) => (
          <g key={m.i}>
            <line x1={x(m.i)} x2={x(m.i)} y1={PAD.t} y2={H - PAD.b} className="stroke-line" strokeWidth={0.5} />
            <text x={x(m.i) + 2} y={H - 8} className="fill-muted text-[10px]">{m.d.toLocaleString("en-IN", { month: "short", timeZone: "UTC" })}</text>
          </g>
        ))}
        {levels.map((l) => (
          <g key={l.label} className={l.cls}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(l.v)} y2={y(l.v)} strokeWidth={1} strokeDasharray={l.dash ? "4 4" : "6 3"} />
            <text x={W - PAD.r + 4} y={y(l.v) + 3} className="fill-current text-[10px] font-mono">{l.label}</text>
          </g>
        ))}
        <path d={path("dma200")} fill="none" strokeWidth={1.5} className="stroke-accent" opacity={0.8} />
        <path d={path("dma50")} fill="none" strokeWidth={1.5} className="stroke-gold" opacity={0.9} />
        <path d={path("c")} fill="none" strokeWidth={1.8} className="stroke-soft" />
        <circle cx={x(pts.length - 1)} cy={y(pts[pts.length - 1].c)} r={3} className="fill-soft" />
      </svg>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span><span className="mr-1 inline-block h-0.5 w-4 bg-soft align-middle" />Price</span>
        <span><span className="mr-1 inline-block h-0.5 w-4 bg-gold align-middle" />50-day average</span>
        <span><span className="mr-1 inline-block h-0.5 w-4 bg-accent align-middle" />200-day average</span>
        {p.entryLow && <span><span className="mr-1 inline-block h-2 w-4 bg-accent/25 align-middle" />Buy zone</span>}
        <span className="text-up">— Targets</span><span className="text-down">— Stop-loss</span>
        <Link href={chartHref(`NSE:${a.symbol}`, "1D", "agent:equity")} className="ml-auto text-sky-500 hover:underline">Open in full XChart →</Link>
      </figcaption>
    </figure>
  );
}
