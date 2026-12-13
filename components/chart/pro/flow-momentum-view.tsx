"use client";

import { useMemo, useState } from "react";
import type { DepthSnapshot } from "@/lib/xchart-pro/contracts/market-data";
import type { Footprint } from "@/lib/xchart-pro/flow/footprint";
import { momentumBacktest, xflowmom, type FlowBasis, type FlowEvent, type OutcomeStats, type XFlowMomResult } from "@/lib/xchart-pro/studies/xflowmom";

const ist = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(11, 19);
const num = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(d));

function share(s: OutcomeStats): string {
  const d = s.continued + s.reversed;
  if (!d) return `${s.n} case${s.n === 1 ? "" : "s"}, none decided`;
  return `continued ${s.continued}/${d} (${Math.round(100 * s.share!)}%, 95% interval ${Math.round(100 * s.ci![0])}–${Math.round(100 * s.ci![1])}%)`;
}

/** Velocity bars with momentum episodes shaded (last 240 final windows). */
function VelocityChart({ r }: { r: Extract<XFlowMomResult, { status: "ok" }> }) {
  const fin = r.windows.filter((w) => w.final);
  const from = Math.max(0, fin.length - 240), xs = fin.slice(from);
  const W = 960, H = 140, mid = H / 2, bw = W / Math.max(1, xs.length);
  const max = Math.max(1e-9, ...xs.map((w) => Math.abs(w.velocity)));
  return (
    <svg data-testid="xflowmom-chart" viewBox={`0 0 ${W} ${H}`} className="h-36 w-full rounded border border-line bg-panel-2" role="img"
      aria-label={`Delta velocity of the last ${xs.length} windows with ${r.episodes.length} momentum episodes shaded`}>
      {r.episodes.filter((e) => (e.end ?? fin.length - 1) >= from).map((e, i) => (
        <rect key={i} x={(Math.max(e.start, from) - from) * bw} y={0} width={((e.end ?? fin.length - 1) - Math.max(e.start, from) + 1) * bw} height={H}
          fill={e.side === "buy" ? "var(--color-up, #16a34a)" : "var(--color-down, #dc2626)"} opacity={0.12} />
      ))}
      <line x1={0} x2={W} y1={mid} y2={mid} stroke="currentColor" opacity={0.25} />
      {xs.map((w, i) => {
        const h = (Math.abs(w.velocity) / max) * (mid - 4);
        return <rect key={w.index} x={i * bw + 0.5} width={Math.max(1, bw - 1)} y={w.velocity >= 0 ? mid - h : mid} height={h}
          fill={w.velocity >= 0 ? "var(--color-up, #16a34a)" : "var(--color-down, #dc2626)"} opacity={0.85} />;
      })}
    </svg>
  );
}

/** XFlow Momentum (B.56) on the events loaded in the Footprint panel. */
export function FlowMomentumView({ events, basis, depth, fp }: { events: FlowEvent[]; basis: FlowBasis; depth: DepthSnapshot[] | null; fp: Footprint }) {
  const [windowS, setWindowS] = useState(10);
  const [zStart, setZStart] = useState(2);
  const [maxWindows, setMaxWindows] = useState(6);
  const [cost, setCost] = useState(0.03);
  const [bt, setBt] = useState<ReturnType<typeof momentumBacktest> | null>(null);
  const r = useMemo(() => xflowmom(events, { basis, depth }, { windowS, zStart, maxWindows }), [events, basis, depth, windowS, zStart, maxWindows]);
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  if (r.status !== "ok") return <p className="text-xs text-muted">{r.reason}</p>;
  const fin = r.windows.filter((w) => w.final);
  const last = fin[fin.length - 1];
  const eps = r.episodes.slice(-12).reverse();
  return (
    <div data-testid="xflowmom" className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${basis === "classified-trades" ? "bg-up/15 text-up" : "bg-gold/15 text-gold"}`}>{basis === "classified-trades" ? "Trades" : "Approximation"}</span>
        <label className="inline-flex items-center gap-1 text-muted">Window
          <select aria-label="Momentum window" className={sel} value={windowS} onChange={(e) => setWindowS(Number(e.target.value))}>{[5, 10, 30, 60].map((v) => <option key={v} value={v}>{v} s</option>)}</select>
        </label>
        <label className="inline-flex items-center gap-1 text-muted">Start at abs(z) ≥
          <select aria-label="Momentum start z" className={sel} value={zStart} onChange={(e) => setZStart(Number(e.target.value))}>{[1.5, 2, 2.5, 3].map((v) => <option key={v} value={v}>{v}</option>)}</select>
        </label>
        <label className="inline-flex items-center gap-1 text-muted">Expire after
          <select aria-label="Time invalidation windows" className={sel} value={maxWindows} onChange={(e) => setMaxWindows(Number(e.target.value))}>{[3, 6, 12].map((v) => <option key={v} value={v}>{v} windows</option>)}</select>
        </label>
      </div>
      <p data-testid="xflowmom-summary" className="text-soft">
        {fin.length} windows · {r.episodes.length} momentum episode{r.episodes.length === 1 ? "" : "s"} ({r.episodes.filter((e) => e.reason === "reversal").length} reversed, {r.episodes.filter((e) => e.reason === "faded").length} faded, {r.episodes.filter((e) => e.reason === "expired").length} expired by time) · episodes {share(r.stats.episodes)} after {r.options.horizon} windows · every other window (baseline) {share(r.stats.baseline)}
      </p>
      <VelocityChart r={r} />
      {last && (
        <p data-testid="xflowmom-latest" className="text-muted">
          Latest window {ist(last.t0)} IST: {num(last.rate)} prints/s · buy {last.buy} · sell {last.sell}{last.unknown ? ` · unknown ${last.unknown}` : ""} · velocity {num(last.velocity)}/s · acceleration {num(last.acceleration, 3)}/s² · z {num(last.z)} · run {last.run} · persistence {last.persistence === null ? "—" : `${Math.round(100 * last.persistence)}%`} · impact {last.impact === null ? "—" : last.impact.toExponential(2)} per unit · realised vol {num(last.rvBps)} bp{last.spreadRatio !== null ? ` · spread ${num(last.spreadRatio)}× median` : ""}
        </p>
      )}
      <div className="overflow-x-auto">
        <table data-testid="xflowmom-episodes" className="w-full min-w-[640px] text-[11px]">
          <thead className="text-muted"><tr>
            <th className="px-2 py-1 text-left font-normal">Start (IST)</th><th className="px-2 py-1 text-left font-normal">Side</th><th className="px-2 py-1 text-right font-normal">Windows</th>
            <th className="px-2 py-1 text-right font-normal">Peak abs(z)</th><th className="px-2 py-1 text-right font-normal">Price start → extreme</th><th className="px-2 py-1 text-left font-normal">Ended</th>
            <th className="px-2 py-1 text-left font-normal">Context</th><th className="px-2 py-1 text-left font-normal">After {r.options.horizon} windows</th>
          </tr></thead>
          <tbody>
            {eps.map((e) => (
              <tr key={e.start} className="border-t border-line">
                <td className="px-2 py-1">{ist(fin[e.start].t0)}</td>
                <td className={`px-2 py-1 ${e.side === "buy" ? "text-up" : "text-down"}`}>{e.side === "buy" ? "Buying" : "Selling"}</td>
                <td className="px-2 py-1 text-right tabular-nums">{e.windows}</td>
                <td className="px-2 py-1 text-right tabular-nums">{num(e.peakZ, 1)}</td>
                <td className="px-2 py-1 text-right tabular-nums">{num(e.startPrice)} → {num(e.extreme)}</td>
                <td className="px-2 py-1">{e.reason === "open" ? "still open" : e.reason === "expired" ? "expired (no new extreme)" : e.reason}</td>
                <td className="px-2 py-1 text-muted">{[e.spreadExpansion ? "spread widened" : "", e.supportingWithdrawals ? `${e.supportingWithdrawals} withdrawal${e.supportingWithdrawals === 1 ? "" : "s"} ahead` : ""].filter(Boolean).join(", ") || "—"}</td>
                <td className="px-2 py-1">{e.outcome}{e.forwardMove !== null ? ` (${e.forwardMove > 0 ? "+" : ""}${num(e.forwardMove)})` : ""}</td>
              </tr>
            ))}
            {!eps.length && <tr><td colSpan={8} className="px-2 py-2 text-muted">No momentum episode at these settings.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
        <span className="font-medium text-soft">Rules backtest</span>
        <span className="text-muted">delta z ≥ {zStart} with price following, exit on an opposing z of 1 or after {maxWindows} bars; footprint bars of {fp.options.timeframeS / 60} min, next-bar-open fills</span>
        <label className="inline-flex items-center gap-1 text-muted">Cost per side
          <select aria-label="Momentum backtest cost" className={sel} value={cost} onChange={(e) => setCost(Number(e.target.value))}>{[0, 0.01, 0.03, 0.05, 0.1].map((v) => <option key={v} value={v}>{v}%</option>)}</select>
        </label>
        <button onClick={() => setBt(momentumBacktest(fp, { z: zStart, hold: maxWindows, costPct: cost, allowApproximate: true }))} className="h-7 rounded-md bg-accent px-3 font-medium text-white">Run</button>
      </div>
      {bt && (bt.status === "ok" ? (
        <p data-testid="xflowmom-backtest" className="text-soft">
          {bt.report.stats.trades} trades · net {num(bt.report.stats.totalReturnPct)}% · win rate {num(bt.report.stats.winRatePct, 1)}% · profit factor {num(bt.report.stats.profitFactor)} · break-even cost {num(bt.breakEvenCostPct, 3)}% per side{bt.flow.approximate ? " · APPROXIMATE (quote snapshots)" : ""}. {bt.notes[0]}
        </p>
      ) : <p data-testid="xflowmom-backtest" className="text-muted">{bt.reason}</p>)}
      <p className="text-muted">Original TradestXPro study (B.56). {r.label} Velocity = delta per second; impact = price change per unit of signed volume (least squares over {r.options.lookback} windows). Outcomes are frequencies on this file, not probabilities. Unavailable: {r.components.filter((c) => !c.available).map((c) => `${c.label} (${c.reason})`).join("; ") || "none"}.</p>
    </div>
  );
}
