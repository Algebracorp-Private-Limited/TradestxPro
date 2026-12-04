"use client";

import { useMemo, useState } from "react";
import type { TradeMath } from "@/lib/agent/payoff";

// Trade-math card: payoff chart, breakevens, Greeks explained for this trade, P&L attribution and scenarios.

export const rupee = (v: number | null | undefined) =>
  v === null || v === undefined ? "–" : `${v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const tone = (v: number | null | undefined) => (v === null || v === undefined || v === 0 ? "" : v > 0 ? "text-up" : "text-down");

function niceTicks(a: number, b: number, n: number) {
  const raw = (b - a) / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  const st = [1, 2, 5, 10].map((m) => m * p).find((m) => (b - a) / m <= n) ?? p * 10;
  const out: number[] = [];
  for (let v = Math.ceil(a / st) * st; v <= b; v += st) out.push(v);
  return out;
}

function PayoffChart({ tm }: { tm: TradeMath }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 760, H = 300, L = 66, R = 12, T = 14, B = 34;
  const c = tm.curve;
  const geo = useMemo(() => {
    const ys = c.flatMap((p) => [p.expiry, p.exit, p.now]);
    let ymin = Math.min(...ys), ymax = Math.max(...ys);
    const pad = (ymax - ymin) * 0.08 || 1;
    ymin -= pad; ymax += pad;
    const x0 = c[0].spot, x1 = c[c.length - 1].spot;
    const X = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
    const Y = (v: number) => T + ((ymax - v) / (ymax - ymin)) * (H - T - B);
    return { ymin, ymax, x0, x1, X, Y };
  }, [c]);
  const { X, Y, x0, x1 } = geo;
  const path = (k: "expiry" | "exit" | "now") => c.map((p, i) => `${i ? "L" : "M"}${X(p.spot).toFixed(1)},${Y(p[k]).toFixed(1)}`).join("");
  const area = `M${X(x0)},${Y(0)} ${c.map((p) => `L${X(p.spot).toFixed(1)},${Y(p.exit).toFixed(1)}`).join("")} L${X(x1)},${Y(0)} Z`;
  const y0 = Math.max(T, Math.min(H - B, Y(0)));
  const lv = tm.levels;
  const marks = ([
    [lv.spot, "Spot", "var(--color-soft)", ""], [lv.beExpiry, "BE expiry", "var(--color-gold)", ""], [lv.beExit, "BE exit", "var(--color-gold)", "4 3"],
    [lv.underlyingStop, "Spot SL", "var(--color-down)", "4 3"], [lv.t1Spot, "T1", "var(--color-up)", "4 3"], [lv.strike, "Strike", "var(--color-muted)", "2 3"],
    [lv.support, "Support", "var(--color-up)", "1 4"], [lv.resistance, "Resist.", "var(--color-down)", "1 4"],
  ] as [number | null, string, string, string][]).filter((m): m is [number, string, string, string] => m[0] !== null && m[0] >= x0 && m[0] <= x1).sort((a, b) => a[0] - b[0]);
  const rowEnd: number[] = [];
  const placed = marks.map(([v, label, col, dash]) => {
    const x = X(v), w = label.length * 5.6 + 6;
    let row = rowEnd.findIndex((e) => x > e);
    if (row < 0) row = rowEnd.length;
    rowEnd[row] = x + w;
    return { x, w, row, label, col, dash };
  });
  const hp = hover === null ? null : c[hover];
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    if (x < L || x > W - R) return setHover(null);
    const spot = x0 + ((x - L) / (W - L - R)) * (x1 - x0);
    let best = 0;
    c.forEach((p, i) => { if (Math.abs(p.spot - spot) < Math.abs(c[best].spot - spot)) best = i; });
    setHover(best);
  };
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-xl border border-line bg-ink" onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={`Payoff chart for ${tm.symbol} ${tm.strike} ${tm.right}`}>
        <defs>
          <clipPath id="pf-up"><rect x="0" y="0" width={W} height={y0} /></clipPath>
          <clipPath id="pf-dn"><rect x="0" y={y0} width={W} height={H} /></clipPath>
        </defs>
        {niceTicks(geo.ymin, geo.ymax, 6).map((v) => (
          <g key={`y${v}`}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--color-line)" /><text x={L - 6} y={Y(v) + 3} textAnchor="end" fontSize="10" fill="var(--color-muted)">{rupee(v)}</text></g>
        ))}
        {niceTicks(x0, x1, 7).map((v) => <text key={`x${v}`} x={X(v)} y={H - B + 14} textAnchor="middle" fontSize="10" fill="var(--color-muted)">{v.toLocaleString("en-IN")}</text>)}
        <path d={area} fill="var(--color-up)" opacity=".15" clipPath="url(#pf-up)" />
        <path d={area} fill="var(--color-down)" opacity=".15" clipPath="url(#pf-dn)" />
        <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} stroke="var(--color-muted)" />
        {placed.map((m) => (
          <g key={m.label}>
            <line x1={m.x} x2={m.x} y1={T} y2={H - B} stroke={m.col} strokeDasharray={m.dash} opacity=".85" />
            <rect x={m.x + 1} y={T + 1 + m.row * 12} width={m.w} height={11} fill="var(--color-ink)" opacity=".85" />
            <text x={m.x + 3} y={T + 10 + m.row * 12} fontSize="10" fill={m.col}>{m.label}</text>
          </g>
        ))}
        <path d={path("expiry")} fill="none" stroke="var(--color-muted)" strokeWidth="1.5" strokeDasharray="6 4" />
        <path d={path("now")} fill="none" stroke="#a78bfa" strokeWidth="1.3" />
        <path d={path("exit")} fill="none" stroke="var(--color-accent)" strokeWidth="2.4" />
        <text x={W / 2} y={H - 4} textAnchor="middle" fontSize="10" fill="var(--color-muted)">{tm.symbol} price</text>
        {hp && (() => {
          const x = X(hp.spot), bx = x > W - 210 ? x - 198 : x + 8;
          const chg = ((hp.spot / tm.spot - 1) * 100).toFixed(2);
          return (
            <g>
              <line x1={x} x2={x} y1={T} y2={H - B} stroke="var(--color-soft)" opacity=".4" />
              <rect x={bx} y={18} width={190} height={58} rx={6} fill="var(--color-panel)" stroke="var(--color-line)" />
              <text fontSize="11" fill="var(--color-soft)"><tspan x={bx + 8} y={34}>{tm.symbol} {hp.spot.toLocaleString("en-IN")} ({Number(chg) > 0 ? "+" : ""}{chg}%)</tspan></text>
              <text fontSize="11" fill="var(--color-accent)"><tspan x={bx + 8} y={49}>At exit: {rupee(hp.exit)}</tspan></text>
              <text fontSize="11" fill="#a78bfa"><tspan x={bx + 8} y={64}>Now: {rupee(hp.now)} · Expiry: {rupee(hp.expiry)}</tspan></text>
            </g>
          );
        })()}
      </svg>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span><i className="mr-1 inline-block h-0.5 w-4 bg-accent align-middle" />P&amp;L at your exit ({tm.exitLabel})</span>
        <span><i className="mr-1 inline-block h-0.5 w-4 align-middle" style={{ background: "#a78bfa" }} />P&amp;L right now</span>
        <span><i className="mr-1 inline-block w-4 border-t border-dashed border-muted align-middle" />P&amp;L at expiry</span>
        <span>per {tm.lotSize ? `lot of ${tm.lotSize}` : "unit"} · hover the chart</span>
      </div>
    </div>
  );
}

function AttrBar({ label, v, mx, bold }: { label: string; v: number; mx: number; bold?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,13rem)_1fr_5.5rem] items-center gap-2 text-sm">
      <span className={bold ? "font-semibold" : ""}>{label}</span>
      <div className="relative h-3 rounded bg-ink">
        <div className="absolute inset-y-[-2px] left-1/2 w-px bg-muted" />
        <div className={`absolute inset-y-0 rounded ${v >= 0 ? "left-1/2 bg-up" : "right-1/2 bg-down"}`} style={{ width: `${((Math.abs(v) / mx) * 50).toFixed(1)}%` }} />
      </div>
      <span className={`text-right font-mono font-semibold ${tone(v)}`}>{rupee(v)}</span>
    </div>
  );
}

const TAG = { helps: ["helps you", "border-up text-up"], hurts: ["works against you", "border-down text-down"], mixed: ["can go either way", "border-gold text-gold"] } as const;

export function TradeMathCard({ tm, title, extra }: { tm: TradeMath; title: string; extra?: React.ReactNode }) {
  const a = tm.attribution;
  const bars = a ? ([["Delta (direction)", a.perLot.delta], ["Gamma (acceleration)", a.perLot.gamma], ["Theta (time decay to exit)", a.perLot.theta], ["Vega (if IV falls 2 pts)", a.perLot.vegaIfIvDown2]] as [string, number][]) : [];
  const mx = Math.max(1, ...bars.map((b) => Math.abs(b[1])), Math.abs(a?.modelTotalPerLot ?? 0));
  const scenMax = Math.max(1, ...tm.scenarios.rows.flatMap((r) => r.pnl.map(Math.abs)));
  const stat = (label: string, value: React.ReactNode, cls = "") => (
    <div className="rounded-lg border border-line bg-ink px-3 py-2"><p className="text-[11px] uppercase tracking-wide text-muted">{label}</p><p className={`font-mono text-base font-semibold ${cls}`}>{value}</p></div>
  );
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-panel p-5">
      <h3 className="font-semibold">{title}: {tm.side === "SELL" ? "SELL " : ""}{tm.symbol} {tm.strike.toLocaleString("en-IN")} {tm.right} @ ₹{tm.premium}</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {stat("Lot size", tm.lotSize ?? "unknown")}
        {stat("Max loss", tm.maxLossText ?? rupee(tm.maxLoss), "text-down")}
        {stat("Breakeven (expiry)", tm.breakevenExpiry.toLocaleString("en-IN"), "text-gold")}
        {stat("Breakeven (by exit)", tm.breakevenExit ? tm.breakevenExit.toLocaleString("en-IN") : "–", "text-gold")}
        {stat("IV", `${tm.iv}%`)}
        {stat(tm.side === "SELL" ? "Chance of profit*" : "Chance beyond BE*", tm.probProfitExpiry !== null ? `${tm.probProfitExpiry}%` : "–")}
      </div>
      <PayoffChart tm={tm} />
      <ul className="list-disc space-y-1 pl-5 text-sm">{tm.summary.map((s) => <li key={s}>{s}</li>)}</ul>
      {extra}
      <div>
        <h4 className="mb-2 text-sm font-semibold">The Greeks on this trade</h4>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {(["delta", "gamma", "theta", "vega"] as const).map((k) => {
            const e = tm.explain[k];
            const [label, cls] = TAG[e.effect];
            return (
              <div key={k} className="space-y-1.5 rounded-xl border border-line bg-ink p-3 text-sm">
                <div className="flex items-center justify-between gap-2"><b className="capitalize">{k} <span className="font-mono font-normal text-muted">{e.value}</span></b><span className={`rounded-full border px-2 text-[11px] ${cls}`}>{label}</span></div>
                <p className="text-xs text-muted">{e.what}</p>
                <p>{e.here}</p>
                <p className="text-xs text-muted">{e.tip}</p>
              </div>
            );
          })}
        </div>
      </div>
      {a && (
        <div className="space-y-1.5">
          <h4 className="text-sm font-semibold">Where the profit comes from if {tm.symbol} reaches {a.toSpot.toLocaleString("en-IN")} ({a.movePts > 0 ? "+" : ""}{a.movePts} pts) by your exit</h4>
          {bars.map(([l, v]) => <AttrBar key={l} label={l} v={v} mx={mx} />)}
          <AttrBar label="Model P&L (IV unchanged)" v={a.modelTotalPerLot} mx={mx} bold />
          <p className="text-xs text-muted">Delta and gamma add profit as the price moves your way; theta takes money every hour you wait; an IV drop (vega) can take more. Per {tm.lotSize ? "lot" : "unit"}.</p>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="overflow-x-auto">
          <h4 className="mb-2 text-sm font-semibold">P&amp;L scenarios <span className="font-normal text-muted">(1 daily σ ≈ {tm.scenarios.dailySdPts} pts, IV unchanged)</span></h4>
          <table className="w-full text-center font-mono text-xs">
            <thead><tr className="text-muted"><th className="p-1.5 text-left font-normal">{tm.symbol} move</th>{tm.scenarios.times.map((t) => <th key={t} className="p-1.5 font-normal">{t}</th>)}</tr></thead>
            <tbody>
              {tm.scenarios.rows.map((r) => (
                <tr key={r.movePts}>
                  <td className="p-1.5 text-left">{r.movePts > 0 ? "+" : ""}{r.movePts} ({r.movePct > 0 ? "+" : ""}{r.movePct}%)</td>
                  {r.pnl.map((v, i) => (
                    <td key={i} className="p-1.5" style={{ background: `color-mix(in srgb, var(--color-${v >= 0 ? "up" : "down"}) ${Math.round((Math.abs(v) / scenMax) * 40 + 4)}%, transparent)` }}>{rupee(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="overflow-x-auto">
          <h4 className="mb-2 text-sm font-semibold">Implied volatility effect at exit</h4>
          <table className="w-full text-center font-mono text-xs">
            <thead><tr className="text-muted"><th className="p-1.5 font-normal">IV change</th><th className="p-1.5 font-normal">IV</th><th className="p-1.5 font-normal">No price move</th>{tm.side !== "SELL" && <th className="p-1.5 font-normal">Price at T1 level</th>}</tr></thead>
            <tbody>
              {tm.ivSensitivity.map((r) => (
                <tr key={r.ivChange} className="border-t border-line">
                  <td className="p-1.5">{r.ivChange > 0 ? "+" : ""}{r.ivChange} pts</td><td className="p-1.5">{r.iv}%</td>
                  <td className={`p-1.5 ${tone(r.flat)}`}>{rupee(r.flat)}</td>{tm.side !== "SELL" && <td className={`p-1.5 ${tone(r.atT1)}`}>{rupee(r.atT1)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-xs text-muted">*Black-Scholes model at current IV: a guide to how the position behaves, not a forecast.</p>
    </section>
  );
}
