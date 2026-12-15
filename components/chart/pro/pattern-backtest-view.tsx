"use client";

import { useEffect, useMemo, useState } from "react";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import type { PBar, PatternSpec } from "@/lib/xchart-pro/patterns/xpattern";
import { BACKTEST_DEFAULTS, patternBacktest, type BacktestResult, type Side, type Slice } from "@/lib/xchart-pro/patterns/pattern-backtest";

const pct = (x: number | null | undefined, d = 2) => (x === null || x === undefined ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(d)}%`);
const share = (x: number | null | undefined) => (x === null || x === undefined ? "—" : `${Math.round(x * 100)}%`);
const ci = (c: [number, number] | null) => (c ? `${Math.round(c[0] * 100)}–${Math.round(c[1] * 100)}%` : "—");
const tone = (x: number | null | undefined) => (x === null || x === undefined ? "" : x > 0 ? "text-up" : x < 0 ? "text-down" : "");
const day = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(0, 10);

function SliceRows({ rows }: { rows: Slice[] }) {
  return (<>{rows.map((s) => (
    <tr key={s.label} className="border-t border-line">
      <td className="py-1 pr-2">{s.label}{s.few && s.n > 0 ? <span className="ml-1 text-gold" title="Fewer events than the minimum; do not rely on this row">few</span> : null}</td>
      <td className="px-2 text-right tabular-nums">{s.n}</td>
      <td className={`px-2 text-right tabular-nums ${tone(s.meanPct)}`}>{pct(s.meanPct)}</td>
      <td className="px-2 text-right tabular-nums">{share(s.winShare)}</td>
      <td className="px-2 text-right tabular-nums">{pct(s.baselineMeanPct)}</td>
      <td className={`px-2 text-right tabular-nums ${tone(s.excessPct)}`}>{pct(s.excessPct)}</td>
    </tr>
  ))}</>);
}
const SliceHead = ({ first }: { first: string }) => (
  <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">{first}</th><th className="px-2 text-right font-normal">Events</th><th className="px-2 text-right font-normal">Mean net</th><th className="px-2 text-right font-normal">Positive</th><th className="px-2 text-right font-normal">All bars</th><th className="px-2 text-right font-normal">Excess</th></tr></thead>
);

/** Pattern Backtester (B.61): event study of the current pattern on this chart's completed bars. */
export function PatternBacktestView({ spec, bars, tf, oi }: { spec: PatternSpec | null; bars: readonly PBar[]; tf: string; oi?: readonly number[] | null }) {
  const [side, setSide] = useState<Side | "auto">("auto");
  const [targetAtr, setTargetAtr] = useState(BACKTEST_DEFAULTS.targetAtr);
  const [stopAtr, setStopAtr] = useState(BACKTEST_DEFAULTS.stopAtr);
  const [costBps, setCostBps] = useState(BACKTEST_DEFAULTS.costBps);
  const [maxBars, setMaxBars] = useState(BACKTEST_DEFAULTS.maxBars);
  const lastT = bars[bars.length - 1]?.t;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000))); }, [lastT]);
  const res: BacktestResult | { status: "error"; reason: string } | null = useMemo(() => {
    if (!spec) return null;
    const completed = completedCount(bars.map((b) => b.t), tf, now);
    const horizons = BACKTEST_DEFAULTS.horizons.filter((h) => h <= maxBars);
    try {
      return patternBacktest(spec, bars.slice(0, completed), { side, targetAtr, stopAtr, costBps, maxBars, horizons: horizons.length ? horizons : [maxBars] }, { oi: oi && oi.length === bars.length ? oi.slice(0, completed) : null });
    } catch (e) { return { status: "error", reason: (e as Error).message }; }
  }, [spec, bars, tf, now, oi, side, targetAtr, stopAtr, costBps, maxBars]);
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const num = (v: number, f: (n: number) => void, label: string, step: number, min: number, max: number) => (
    <input type="number" aria-label={label} className={`${sel} w-16`} value={v} step={step} min={min} max={max} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= min && n <= max) f(n); }} />
  );
  return (
    <div data-testid="backtest-view" className="space-y-3">
      <p data-testid="backtest-label" className="rounded-md border border-gold/40 bg-gold/10 p-2 text-gold">Historical simulation on this chart&apos;s completed bars, net of costs. Not a forecast, and the shares below are past frequencies, not probabilities.</p>
      <div className="flex flex-wrap items-center gap-2 text-muted">
        <label className="inline-flex items-center gap-1">Side
          <select aria-label="Side" className={sel} value={side} onChange={(e) => setSide(e.target.value as Side | "auto")}><option value="auto">from bias</option><option value="long">long</option><option value="short">short</option></select>
        </label>
        <label className="inline-flex items-center gap-1">Target ATR×{num(targetAtr, setTargetAtr, "Target ATR multiple", 0.5, 0.5, 20)}</label>
        <label className="inline-flex items-center gap-1">Stop ATR×{num(stopAtr, setStopAtr, "Stop ATR multiple", 0.5, 0.5, 20)}</label>
        <label className="inline-flex items-center gap-1">Max bars{num(maxBars, (n) => setMaxBars(Math.round(n)), "Maximum bars held", 1, 1, 250)}</label>
        <label className="inline-flex items-center gap-1">Cost bps (round trip){num(costBps, setCostBps, "Round-trip cost in basis points", 1, 0, 500)}</label>
      </div>
      {!res ? <p className="text-muted">Fix the pattern on the Build tab first.</p>
        : res.status !== "ok" ? <p data-testid="backtest-unavailable" className="text-soft">{res.reason}</p>
          : (<>
            <p data-testid="backtest-summary" className="text-soft">
              {res.side === "long" ? "Long" : "Short"} from the next bar&apos;s open after each match. {res.matches} matches → {res.events.length} independent events
              {res.skipped ? `, ${res.skipped} overlapping matches not counted again` : ""}{res.pending ? `, ${res.pending} pending (window not complete)` : ""}.
            </p>
            <div className="overflow-x-auto">
              <table data-testid="backtest-horizons" className="w-full min-w-[560px] text-xs">
                <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Hold (bars)</th><th className="px-2 text-right font-normal">Events</th><th className="px-2 text-right font-normal">Mean net</th><th className="px-2 text-right font-normal">Median</th><th className="px-2 text-right font-normal">Positive (95% CI)</th><th className="px-2 text-right font-normal">All bars</th><th className="px-2 text-right font-normal">Excess</th><th className="px-2 text-right font-normal">10th–90th pct</th></tr></thead>
                <tbody>{res.horizons.map((h) => (
                  <tr key={h.h} className="border-t border-line">
                    <td className="py-1 pr-2">{h.h}</td><td className="px-2 text-right tabular-nums">{h.n}</td>
                    <td className={`px-2 text-right tabular-nums ${tone(h.meanPct)}`}>{pct(h.meanPct)}</td><td className="px-2 text-right tabular-nums">{pct(h.medianPct)}</td>
                    <td className="px-2 text-right tabular-nums">{share(h.winShare)} <span className="text-muted">({ci(h.winCi)})</span></td>
                    <td className="px-2 text-right tabular-nums">{pct(h.baselineMeanPct)}</td><td className={`px-2 text-right tabular-nums ${tone(h.excessPct)}`}>{pct(h.excessPct)}</td>
                    <td className="px-2 text-right tabular-nums">{pct(h.q10)} … {pct(h.q90)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <p className="text-muted">&ldquo;All bars&rdquo; is the same hold from every bar&apos;s next open, same side and cost; excess = pattern − all bars.</p>
            <div data-testid="backtest-exits" className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-md border border-line p-2">
                <div className="mb-1 font-medium">Target {res.options.targetAtr}×ATR / stop {res.options.stopAtr}×ATR, {res.options.maxBars} bars max</div>
                <div>Target first {res.exits.target} · stop first {res.exits.stop} · time exit {res.exits.time}{res.exits.noLevels ? ` · no ATR yet ${res.exits.noLevels}` : ""}</div>
                <div>Target share {share(res.exits.targetShare)} <span className="text-muted">(95% CI {ci(res.exits.targetCi)})</span> · mean exit <span className={tone(res.exits.meanExitPct)}>{pct(res.exits.meanExitPct)}</span> · median {res.exits.medianBarsToExit ?? "—"} bars</div>
                <div className="text-muted">A bar touching both levels counts as a stop; a gap through a level fills at the open.</div>
              </div>
              <div className="rounded-md border border-line p-2">
                <div className="mb-1 font-medium">Excursions within {res.options.maxBars} bars</div>
                <div>Favourable: median {pct(res.excursions.medianMfePct)}, 90th pct {pct(res.excursions.p90MfePct)}</div>
                <div>Adverse: median {pct(res.excursions.medianMaePct)}, 10th pct {pct(res.excursions.p10MaePct)}</div>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table data-testid="backtest-walkforward" className="w-full min-w-[480px] text-xs">
                <SliceHead first={`Hold ${res.horizons[res.horizons.length - 1].h} bars, by period`} />
                <tbody><SliceRows rows={[res.inOut.inSample, res.inOut.outOfSample, ...res.walkForward]} /></tbody>
              </table>
            </div>
            <p className="text-muted">Excess positive in {res.positiveFolds} of {res.scoredFolds} folds with events.</p>
            <div className="overflow-x-auto">
              <table data-testid="backtest-regimes" className="w-full min-w-[480px] text-xs">
                <SliceHead first="Regime at the match (past-only SMA 50, ATR% vs its 250-bar median)" />
                <tbody><SliceRows rows={res.regimes} /></tbody>
              </table>
            </div>
            <details>
              <summary className="cursor-pointer text-muted">Latest events</summary>
              <ul data-testid="backtest-events" className="mt-1 space-y-0.5">
                {res.events.slice(-10).reverse().map((e) => (
                  <li key={e.signal} className="tabular-nums">{day(e.t)} · entry {e.entryPrice.toFixed(2)} · {e.outcome} after {e.exitBars} bars <span className={tone(e.exitPct)}>{pct(e.exitPct)}</span></li>
                ))}
              </ul>
            </details>
            <ul data-testid="backtest-warnings" className="list-disc space-y-0.5 pl-5 text-gold">{res.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          </>)}
    </div>
  );
}
