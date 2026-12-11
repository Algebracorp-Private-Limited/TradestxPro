"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { resolveStrategy, type StrategySpec } from "@/lib/xchart-pro/strategy/spec";
import { runStrategy, seriesSource } from "@/lib/xchart-pro/strategy/engine";
import type { StrategyBars } from "@/lib/xchart-pro/strategy/indicators";
import {
  MAX_COMBOS, OBJECTIVES, analyseCombos, paramGrid, runCombos, testReport, type ComboRun, type Objective, type OptimiseResult, type ParamRange,
} from "@/lib/xchart-pro/strategy/tester";
import { MAX_COMPARE_STRATEGIES, compareStrategies, type CompareEntry } from "@/lib/xchart-pro/strategy/compare";

const inputCls = "rounded border border-line bg-transparent px-1.5 py-1 text-xs";
const btnCls = "rounded border border-line px-2 py-1 text-xs hover:bg-white/5 disabled:opacity-40";
const pct = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "–" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const num = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "–" : v.toFixed(d));
const day = (t: number | null | undefined) => (t ? new Date((t + 19800) * 1000).toISOString().slice(0, 10) : "–");
const ci = (c: [number, number] | null | undefined) => (c ? ` (95% interval ${c[0]}–${c[1]}%)` : "");

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-line px-2.5 py-2" title={hint}>
      <p className="text-[10px] uppercase tracking-wide text-muted">{label}</p>
      <p className="font-mono text-sm">{value}</p>
    </div>
  );
}

/** Equity (line) and drawdown (area) by closed trade, in a small inline SVG. */
function EquityChart({ equity, drawdown }: { equity: { equityPct: number }[]; drawdown: { ddPct: number }[] }) {
  if (equity.length < 2) return <p className="text-[11px] text-muted">Not enough closed trades to draw a curve.</p>;
  const W = 600, H = 120, D = 50, n = equity.length;
  const ys = equity.map((e) => e.equityPct), lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), span = hi - lo || 1;
  const x = (i: number) => (i / (n - 1)) * W, y = (v: number) => H - ((v - lo) / span) * H;
  const dlo = Math.min(-0.01, ...drawdown.map((d) => d.ddPct)), dy = (v: number) => (v / dlo) * D;
  return (
    <svg viewBox={`0 0 ${W} ${H + D + 8}`} preserveAspectRatio="none" className="h-36 w-full" role="img" aria-label="Equity and drawdown by closed trade">
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity={0.2} vectorEffect="non-scaling-stroke" />
      <polyline fill="none" stroke="var(--color-accent, #0ea5e9)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" points={ys.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
      <g transform={`translate(0 ${H + 8})`}>
        <polygon fill="#ef4444" fillOpacity={0.35} points={`0,0 ${drawdown.map((d, i) => `${x(i)},${dy(d.ddPct)}`).join(" ")} ${W},0`} />
      </g>
    </svg>
  );
}

function ReportTab({ spec, params, bars, intraday }: { spec: StrategySpec; params: Record<string, number>; bars: StrategyBars; intraday: boolean }) {
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const run = useMemo(() => {
    const r = resolveStrategy(spec, params);
    return r.ok ? runStrategy(r.value, bars, { intraday }) : null;
  }, [spec, params, bars, intraday]);
  const toT = (s: string, end: boolean) => (s ? Date.parse(`${s}T${end ? "23:59:59" : "00:00:00"}+05:30`) / 1000 : undefined);
  const rep = useMemo(() => (run?.status === "ok" ? testReport(run.trades, bars, run.firstEvaluatedIndex, { fromTime: toT(from, false), toTime: toT(to, true) }) : null), [run, bars, from, to]);
  if (!run) return <p className="text-gold">The strategy settings are not valid.</p>;
  if (run.status !== "ok") return <p className="text-gold">Unavailable: {run.reason}</p>;
  if (!rep) return null;
  const st = rep.stats;
  const csv = () => {
    const head = "side,entry_time,entry_price,exit_time,exit_price,exit_reason,bars_held,gross_pct,net_pct,mfe_pct,mae_pct";
    const rows = rep.trades.map((t, i) => [t.side, new Date(t.entryTime * 1000).toISOString(), t.entryPrice, new Date(t.exitTime * 1000).toISOString(), t.exitPrice, t.exitReason, t.barsHeld, t.grossPct, t.netPct, rep.excursions.perTrade[i].mfePct, rep.excursions.perTrade[i].maePct].join(","));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([[head, ...rows].join("\n")], { type: "text/csv" }));
    a.download = `${spec.id}-trades.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1 text-muted">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} /></label>
        <label className="flex items-center gap-1 text-muted">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} /></label>
        <span className="text-[11px] text-muted">{rep.window.bars} bars, {day(rep.window.fromTime)} – {day(rep.window.toTime)} · trades counted by entry date · indicators warm up on earlier bars</span>
        <button type="button" className={`${btnCls} ml-auto`} onClick={csv} disabled={!rep.trades.length}>Download trades (CSV)</button>
      </div>
      {rep.warnings.map((w) => <p key={w} className="text-[11px] text-gold">{w}</p>)}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        <Tile label="Closed trades" value={String(st.trades)} />
        <Tile label="Won" value={st.winRatePct === null ? "–" : `${st.winRatePct}%`} hint={`${st.wins} of ${st.trades}${ci(st.winRateCi)}`} />
        <Tile label="Net return" value={pct(st.totalReturnPct)} hint="Compounded, after costs and slippage" />
        <Tile label="Max drawdown" value={st.maxDrawdownPct === null ? "–" : `${st.maxDrawdownPct}%`} hint="Peak to trough of closed-trade equity" />
        <Tile label="Profit factor" value={num(st.profitFactor)} />
        <Tile label="Average trade" value={pct(st.avgNetPct, 3)} />
        <Tile label="Avg MFE / MAE" value={`${pct(rep.excursions.avgMfePct)} / ${pct(rep.excursions.avgMaePct)}`} hint="Best and worst open move per trade, from prices the trade was exposed to" />
        <Tile label="Edge ratio" value={num(rep.excursions.edgeRatio)} hint="Average MFE / average |MAE|" />
        <Tile label="Target hit" value={rep.targetHit.pct === null ? "–" : `${rep.targetHit.pct}%`} hint={`${rep.targetHit.hits} of ${rep.targetHit.n} trades with a target${ci(rep.targetHit.ci)}`} />
        <Tile label="Stop hit" value={rep.stopHit.pct === null ? "–" : `${rep.stopHit.pct}%`} hint={`${rep.stopHit.hits} of ${rep.stopHit.n} trades with a stop${ci(rep.stopHit.ci)}`} />
        <Tile label="Per-trade Sharpe" value={num(rep.perTradeSharpe, 3)} hint="Mean / SD of per-trade net returns, not annualised" />
        <Tile label="Buy and hold" value={pct(st.buyHoldPct)} hint="Same window, no costs" />
      </div>
      <p className="text-[11px] text-muted">Won{ci(st.winRateCi)} · streaks: {rep.streaks.maxWins} wins, {rep.streaks.maxLosses} losses · longest drawdown {rep.streaks.longestDrawdownTrades} trades · exposure {st.exposurePct ?? "–"}%</p>
      <EquityChart equity={st.equity} drawdown={rep.drawdown} />
      <div className="grid gap-3 lg:grid-cols-2">
        <table className="w-full text-[11px]">
          <caption className="text-left text-muted">By side and exit</caption>
          <thead className="text-muted"><tr><th className="text-left font-normal">Group</th><th className="text-right font-normal">Trades</th><th className="text-right font-normal">Won</th><th className="text-right font-normal">Avg</th><th className="text-right font-normal">Net</th></tr></thead>
          <tbody className="font-mono">
            {([["long", rep.bySide.long], ["short", rep.bySide.short], ...Object.entries(rep.byExit).map(([k, v]) => [`exit: ${k}`, v])] as [string, typeof rep.bySide.long][]).filter(([, v]) => v.trades).map(([k, v]) => (
              <tr key={k} className="border-t border-line/60"><td className="font-sans">{k}</td><td className="text-right">{v.trades}</td><td className="text-right">{v.winRatePct ?? "–"}%</td><td className="text-right">{pct(v.avgNetPct, 3)}</td><td className="text-right">{pct(v.totalReturnPct)}</td></tr>
            ))}
          </tbody>
        </table>
        <div>
          <p className="text-[11px] text-muted">Monthly (IST, by exit)</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {rep.monthly.map((m) => (
              <span key={m.month} title={`${m.trades} trade(s)`} className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${(m.returnPct ?? 0) >= 0 ? "bg-up/15" : "bg-red-500/15"}`}>{m.month} {pct(m.returnPct, 1)}</span>
            ))}
          </div>
        </div>
      </div>
      <details>
        <summary className="cursor-pointer text-[11px] text-muted">Trades ({rep.trades.length}{rep.trades.length > 200 ? ", latest 200 shown" : ""})</summary>
        <div className="max-h-60 overflow-auto">
          <table className="w-full font-mono text-[11px]">
            <thead className="sticky top-0 bg-panel font-sans text-muted"><tr>{["Side", "Entry", "Exit", "Reason", "Bars", "Net", "MFE", "MAE"].map((h) => <th key={h} className="text-left font-normal">{h}</th>)}</tr></thead>
            <tbody>
              {rep.trades.slice(-200).map((t, i, arr) => { const e = rep.excursions.perTrade[rep.trades.length - arr.length + i]; return (
                <tr key={`${t.entryIndex}-${t.side}`} className="border-t border-line/60"><td>{t.side}</td><td>{day(t.entryTime)}</td><td>{day(t.exitTime)}</td><td>{t.exitReason}</td><td>{t.barsHeld}</td><td>{pct(t.netPct)}</td><td>{pct(e.mfePct)}</td><td>{pct(e.maePct)}</td></tr>
              ); })}
            </tbody>
          </table>
        </div>
      </details>
      <p className="text-[11px] text-muted">{run.assumptions.join(" ")}</p>
    </div>
  );
}

const defaultRange = (p: StrategySpec["params"][number], value: number): ParamRange => {
  const from = Math.max(p.min, p.integer ? Math.round(value * 0.5) : +(value * 0.5).toFixed(3));
  const to = Math.min(p.max, p.integer ? Math.round(value * 1.5) : +(value * 1.5).toFixed(3));
  const step = p.integer ? Math.max(1, Math.round((to - from) / 4)) : +((to - from) / 4).toFixed(3) || 0.1;
  return { key: p.key, from, to, step };
};

function OptimiseTab({ spec, params, bars, intraday, onApply }: { spec: StrategySpec; params: Record<string, number>; bars: StrategyBars; intraday: boolean; onApply(p: Record<string, number>): void }) {
  const [ranges, setRanges] = useState<Record<string, ParamRange | null>>(() => Object.fromEntries(spec.params.slice(0, 2).map((p) => [p.key, defaultRange(p, params[p.key] ?? p.default)])));
  const [objective, setObjective] = useState<Objective>("returnOverDrawdown");
  const [minTrades, setMinTrades] = useState(10), [folds, setFolds] = useState(5);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<OptimiseResult | null>(null);
  const cancel = useRef(false);
  useEffect(() => () => { cancel.current = true; }, []);
  const active = useMemo(() => Object.values(ranges).filter((r): r is ParamRange => !!r), [ranges]);
  const grid = useMemo(() => paramGrid(spec, active), [spec, active]);
  const fixed = Object.fromEntries(Object.entries(params).filter(([k]) => !ranges[k]));

  const start = async () => {
    if (!grid.ok) return;
    cancel.current = false; setResult(null); setProgress(0);
    const combos = grid.combos.map((c) => ({ ...fixed, ...c })), source = seriesSource(bars), runs: ComboRun[] = [];
    for (let i = 0; i < combos.length; i += 10) {
      if (cancel.current) { setProgress(null); return; }
      runs.push(...runCombos(spec, bars, combos.slice(i, i + 10), { intraday }, source));
      setProgress(runs.length / combos.length);
      await new Promise((r) => setTimeout(r, 0));
    }
    setResult(analyseCombos(runs, bars, { objective, minTrades, folds, cscvBlocks: 8 }));
    setProgress(null);
  };

  if (!spec.params.length) return <p className="text-muted">This strategy has no parameters to optimise. Add parameters in the strategy builder.</p>;
  const wf = result?.walkForward;
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        {spec.params.map((p) => {
          const r = ranges[p.key];
          const set = (patch: Partial<ParamRange>) => setRanges((x) => ({ ...x, [p.key]: { ...(x[p.key] as ParamRange), ...patch } }));
          const n = (k: "from" | "to" | "step") => <label className="inline-flex items-center gap-1 text-muted">{k}<input aria-label={`${p.label} ${k}`} type="number" step="any" value={r ? r[k] : ""} onChange={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && Number.isFinite(v)) set({ [k]: v }); }} className={`${inputCls} w-20`} /></label>;
          return (
            <div key={p.key} className="flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex w-40 items-center gap-1.5"><input type="checkbox" checked={!!r} onChange={(e) => setRanges((x) => ({ ...x, [p.key]: e.target.checked ? defaultRange(p, params[p.key] ?? p.default) : null }))} />{p.label}</label>
              {r ? <>{n("from")}{n("to")}{n("step")}<span className="text-[11px] text-muted">allowed {p.min}–{p.max}</span></> : <span className="text-[11px] text-muted">fixed at {params[p.key] ?? p.default}</span>}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1 text-muted">Rank by<select value={objective} onChange={(e) => setObjective(e.target.value as Objective)} className={inputCls}>{OBJECTIVES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
        <label className="flex items-center gap-1 text-muted">Min trades<input type="number" min={1} max={500} value={minTrades} onChange={(e) => setMinTrades(Math.max(1, Math.trunc(Number(e.target.value)) || 1))} className={`${inputCls} w-16`} /></label>
        <label className="flex items-center gap-1 text-muted" title="Walk-forward blocks; parameters are chosen on earlier blocks and judged on the next">Walk-forward blocks<input type="number" min={3} max={10} value={folds} onChange={(e) => setFolds(Math.min(10, Math.max(3, Math.trunc(Number(e.target.value)) || 5)))} className={`${inputCls} w-14`} /></label>
        <span className="text-[11px] text-muted">{grid.ok ? `${grid.combos.length} combination(s), at most ${MAX_COMBOS}` : grid.errors.join("; ")}</span>
        {progress === null
          ? <button type="button" className={`${btnCls} ml-auto border-accent/60 text-accent`} disabled={!grid.ok || !active.length} onClick={start}>Run optimisation</button>
          : <button type="button" className={`${btnCls} ml-auto`} onClick={() => { cancel.current = true; }}>Cancel ({Math.round(progress * 100)}%)</button>}
      </div>
      {progress !== null && <div className="h-1 overflow-hidden rounded bg-line" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-accent" style={{ width: `${progress * 100}%` }} /></div>}
      {result && wf && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Tile label="Walk-forward net (out of sample)" value={pct(wf.stats.totalReturnPct)} hint={`${wf.trades} out-of-sample trades`} />
            <Tile label="Walk-forward max drawdown" value={wf.stats.maxDrawdownPct === null ? "–" : `${wf.stats.maxDrawdownPct}%`} />
            <Tile label="Best in-sample net" value={pct(result.top[0]?.stats.totalReturnPct)} hint="Full sample after searching every combination; biased upward" />
            <Tile label="Overfitting (PBO)" value={result.pbo ? `${result.pbo.pbo}%` : "–"} hint={result.pbo ? `${result.pbo.splits} CSCV splits over ${result.pbo.blocks} blocks and ${result.pbo.combos} combinations` : "Needs at least two combinations with trades"} />
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-[11px] text-muted">{result.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          {result.unavailable > 0 && <p className="text-[11px] text-gold">{result.unavailable} combination(s) could not run on this chart.</p>}
          <table className="w-full text-[11px]">
            <caption className="text-left text-muted">Walk-forward folds</caption>
            <thead className="text-muted"><tr>{["Fold", "Tested on", "Chosen on earlier blocks", "Trades", "Net"].map((h) => <th key={h} className="text-left font-normal">{h}</th>)}</tr></thead>
            <tbody className="font-mono">
              {wf.folds.map((f) => (
                <tr key={f.fold} className="border-t border-line/60"><td>{f.fold}</td><td>{day(f.fromTime)} – {day(f.toTime)}</td><td>{f.chosen ? Object.entries(f.chosen).filter(([k]) => ranges[k]).map(([k, v]) => `${k} ${v}`).join(", ") : "none eligible"}</td><td>{f.outOfSample.trades}</td><td>{pct(f.outOfSample.totalReturnPct)}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <caption className="text-left text-muted">Full-sample ranking (in-sample) · {result.eligible} of {result.combos} with at least {result.minTrades} trades{result.neighbours ? ` · neighbours of the best: median score ${num(result.neighbours.medianScore, 3)} (${result.neighbours.count})` : ""}</caption>
              <thead className="text-muted"><tr>{["#", "Parameters", "Score", "Trades", "Won", "Net", ""].map((h, i) => <th key={i} className="text-left font-normal">{h}</th>)}</tr></thead>
              <tbody className="font-mono">
                {result.top.map((r, i) => (
                  <tr key={JSON.stringify(r.params)} className="border-t border-line/60">
                    <td>{i + 1}</td><td>{Object.entries(r.params).filter(([k]) => ranges[k]).map(([k, v]) => `${k} ${v}`).join(", ")}</td><td>{num(r.score, 3)}</td><td>{r.stats.trades}</td><td>{r.stats.winRatePct ?? "–"}%</td><td>{pct(r.stats.totalReturnPct)}</td>
                    <td><button type="button" className={btnCls} onClick={() => onApply(r.params)}>Apply</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {result.sensitivity.filter((s) => ranges[s.key]).map((s) => {
              const vals = s.points.map((p) => p.medianScore ?? 0), mx = Math.max(1e-9, ...vals.map(Math.abs));
              return (
                <div key={s.key}>
                  <p className="text-[11px] text-muted">Sensitivity: {s.key} (median score per value)</p>
                  {s.points.map((p) => (
                    <div key={p.value} className="flex items-center gap-2 font-mono text-[10px]">
                      <span className="w-12 text-right">{p.value}</span>
                      <span className="h-2 rounded" style={{ width: `${(Math.abs(p.medianScore ?? 0) / mx) * 60}%`, background: (p.medianScore ?? 0) >= 0 ? "#22c55e" : "#ef4444", opacity: 0.6 }} />
                      <span>{num(p.medianScore, 2)}</span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Strategy tester and optimiser (B.22). Runs on the chart's completed bars with the B.19 engine; nothing is sent to a
 * server. Results are historical simulations on these bars, not forecasts.
 */
export type StrategyChoice = { id: string; name: string; group: string; spec: StrategySpec };

/** Compare tab (B.27): the current strategy (its parameters) against up to three others (their defaults) on one window. */
function CompareTab({ spec, params, bars, intraday, choices }: { spec: StrategySpec; params: Record<string, number>; bars: StrategyBars; intraday: boolean; choices: StrategyChoice[] }) {
  const [others, setOthers] = useState<string[]>(() => choices.filter((c) => c.id !== spec.id).slice(0, 1).map((c) => c.id));
  const byId = useMemo(() => new Map(choices.map((c) => [c.id, c])), [choices]);
  const res = useMemo(() => {
    const entries: CompareEntry[] = [{ key: spec.id, label: `${spec.name} (current)`, spec, params }];
    for (const id of others) { const c = byId.get(id); if (c && c.id !== spec.id) entries.push({ key: c.id, label: c.name, spec: c.spec, params: {} }); }
    return compareStrategies(entries, bars, { intraday });
  }, [spec, params, others, byId, bars, intraday]);
  const groups = useMemo(() => [...new Set(choices.map((c) => c.group))], [choices]);
  const ok = res.status === "ok" ? res : null;
  const label = (k: string) => ok?.rows.find((r) => r.key === k)?.label ?? k;
  return (
    <div className="space-y-3 text-xs">
      <p className="text-muted">Same bars, same costs ({ok ? `${ok.costs.costPct}% per side + ${ok.costs.slippagePct}% slippage` : "engine defaults"}), one common window. Other strategies use their default parameters.</p>
      <div className="flex flex-wrap items-center gap-2">
        {others.map((id, k) => (
          <span key={id} className="flex min-w-0 max-w-full items-center gap-1">
            <label className="sr-only" htmlFor={`cmp-${k}`}>Strategy {k + 2}</label>
            <select id={`cmp-${k}`} value={id} onChange={(e) => setOthers((o) => o.map((x, j) => (j === k ? e.target.value : x)))} className={`${inputCls} min-w-0 flex-1`}>
              {groups.map((g) => <optgroup key={g} label={g}>{choices.filter((c) => c.group === g && c.id !== spec.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}
            </select>
            <button onClick={() => setOthers((o) => o.filter((_, j) => j !== k))} aria-label="Remove strategy" className={btnCls}>✕</button>
          </span>
        ))}
        <button disabled={others.length >= MAX_COMPARE_STRATEGIES - 1} onClick={() => setOthers((o) => [...o, choices.find((c) => c.id !== spec.id && !o.includes(c.id))?.id ?? choices[0].id])} className={btnCls}>+ Add strategy</button>
      </div>
      {res.status !== "ok" && <p className="text-gold">{res.reason}</p>}
      {ok && (
        <>
          <p className="text-muted">Window {day(ok.window.fromTime)} → {day(ok.window.toTime)} · {ok.window.bars} bars (starts after the longest warm-up) · buy and hold {pct(ok.buyHoldPct)}</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] whitespace-nowrap text-left font-mono text-[11px]">
              <thead className="text-muted"><tr>{["Strategy", "Trades", "Win rate (95% interval)", "Avg net/trade", "Profit factor", "Total return", "Max drawdown", "Exposure"].map((h) => <th key={h} className="px-2 py-1 font-normal">{h}</th>)}</tr></thead>
              <tbody>
                {ok.rows.map((r) => r.status === "ok" ? (
                  <tr key={r.key} className="border-t border-line">
                    <td className="px-2 py-1 font-sans">{r.label}</td>
                    <td className="px-2 py-1">{r.report.stats.trades}</td>
                    <td className="px-2 py-1">{r.report.stats.winRatePct === null ? "–" : `${r.report.stats.winRatePct}%${r.report.stats.winRateCi ? ` (${r.report.stats.winRateCi[0]}–${r.report.stats.winRateCi[1]})` : ""}`}</td>
                    <td className="px-2 py-1">{pct(r.report.stats.avgNetPct, 3)}</td>
                    <td className="px-2 py-1">{num(r.report.stats.profitFactor)}</td>
                    <td className="px-2 py-1">{pct(r.report.stats.totalReturnPct)}</td>
                    <td className="px-2 py-1">{r.report.stats.maxDrawdownPct === null ? "–" : `−${r.report.stats.maxDrawdownPct.toFixed(2)}%`}</td>
                    <td className="px-2 py-1">{r.report.stats.exposurePct === null ? "–" : `${r.report.stats.exposurePct}%`}</td>
                  </tr>
                ) : (
                  <tr key={r.key} className="border-t border-line"><td className="px-2 py-1 font-sans">{r.label}</td><td colSpan={7} className="px-2 py-1 text-gold">Unavailable: {r.reason}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {ok.overlap.keys.length > 1 && (
            <div>
              <p className="mb-1 text-muted">In-market overlap: share of bars both strategies hold a position, of the bars either does (high = similar exposure).</p>
              <div className="overflow-x-auto">
                <table className="font-mono text-[11px]">
                  <tbody>
                    {ok.overlap.keys.map((a, i) => (
                      <tr key={a}><th className="px-2 py-0.5 text-left font-sans font-normal text-muted">{label(a)}</th>{ok.overlap.pct[i].map((v, j) => <td key={j} className="px-2 py-0.5">{i === j ? "·" : v === null ? "–" : `${v}%`}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <ul className="list-disc space-y-0.5 pl-4 text-muted">{ok.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </>
      )}
    </div>
  );
}

export function StrategyTester({ spec, params, bars, intraday, onApplyParams, onClose, choices = [], initialTab = "report" }: {
  spec: StrategySpec; params: Record<string, number>; bars: StrategyBars; intraday: boolean; onApplyParams(p: Record<string, number>): void; onClose(): void;
  /** Strategies available for the Compare tab (library and saved). */ choices?: StrategyChoice[]; initialTab?: "report" | "optimise" | "compare";
}) {
  const [tab, setTab] = useState<"report" | "optimise" | "compare">(initialTab);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Strategy tester" onClick={(e) => e.stopPropagation()} className="flex max-h-[92vh] w-full min-w-0 max-w-5xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <header className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">Strategy tester · {spec.name}</h2>
            <p className="text-[11px] text-muted">{bars.close.length} completed bars on this chart · {Object.entries(params).map(([k, v]) => `${k} ${v}`).join(", ") || "no parameters"}. Historical simulation, not a forecast.</p>
          </div>
          <button onClick={onClose} aria-label="Close strategy tester" className="rounded px-2 text-muted hover:bg-white/5">✕</button>
        </header>
        <div role="tablist" className="flex gap-1 border-b border-line px-3">
          {(choices.length > 1 ? (["report", "optimise", "compare"] as const) : (["report", "optimise"] as const)).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`h-8 px-3 text-xs ${tab === t ? "border-b-2 border-accent font-medium" : "text-muted"}`}>{t === "report" ? "Report" : t === "optimise" ? "Optimise" : "Compare"}</button>
          ))}
        </div>
        <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto p-4">
          {tab === "compare" && choices.length > 1 ? <CompareTab spec={spec} params={params} bars={bars} intraday={intraday} choices={choices} /> : tab === "report" ? <ReportTab spec={spec} params={params} bars={bars} intraday={intraday} /> : <OptimiseTab spec={spec} params={params} bars={bars} intraday={intraday} onApply={(p) => { onApplyParams(p); setTab("report"); }} />}
        </div>
      </div>
    </div>
  );
}
