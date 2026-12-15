/**
 * Automatic pattern backtesting (B.61): an event study of a B.60 pattern on the chart's completed bars. Historical
 * simulation, not a forecast; frequencies are what happened in this sample, not probabilities.
 *
 * Events. A match at bar i is known at i's close, so the hypothetical entry is bar i+1's open (no look-ahead).
 * Matches are de-clustered: a match is taken only when it is at least `maxBars` bars after the previous taken match,
 * so holding windows never overlap. Events whose full window is not yet in the data are "pending" and excluded.
 *
 * Per event (side = long for bullish/neutral patterns, short for bearish, or as chosen):
 *   forward return  at each horizon h: close[i+h] / entry − 1, signed by side, minus the round-trip cost (bps)
 *   MFE / MAE       best and worst signed excursion of high/low from entry over `maxBars` bars
 *   target / stop   entry ± `targetAtr` / `stopAtr` × ATR(14) at the signal bar; the first touched wins. When one bar
 *                   touches both, the stop is assumed first (conservative). Neither within `maxBars`: time exit at
 *                   the close of bar i + `maxBars`.
 *   regime          at the signal bar: trend (close vs SMA(50)) × volatility (ATR% vs its median over the previous 250
 *                   bars); both past-only.
 *
 * Baseline: the same forward returns from every bar's next open (same side and cost), so excess = pattern − baseline.
 * Walk-forward: events split by time into `folds` consecutive blocks; per fold the mean net return and its excess
 * over that block's baseline. In-sample / out-of-sample: the first `isShare` of the bars against the rest.
 */
import { wilson } from "../analytics/forecast.ts";
import { runPattern, type PBar, type PatternSpec } from "./xpattern.ts";

export const PATTERN_BACKTEST_VERSION = "xpattern-backtest-1";
export const BACKTEST_LABEL = "Historical simulation on this chart's bars with costs; not a forecast or a probability.";
export type Side = "long" | "short";
export type BacktestOptions = {
  side?: Side | "auto"; horizons?: number[]; maxBars?: number; targetAtr?: number; stopAtr?: number; costBps?: number;
  folds?: number; isShare?: number; minEvents?: number;
};
export const BACKTEST_DEFAULTS: Required<BacktestOptions> = {
  side: "auto", horizons: [1, 5, 10, 20], maxBars: 20, targetAtr: 2, stopAtr: 1, costBps: 10, folds: 4, isShare: 0.6, minEvents: 10,
};
export type Regime = { trend: "up" | "down"; vol: "high" | "low" } | null;
export type PatternEvent = {
  signal: number; entry: number; t: number; entryPrice: number; atr: number | null;
  fwd: (number | null)[]; mfePct: number; maePct: number;
  outcome: "target" | "stop" | "time" | "no levels"; exitBars: number; exitPct: number; regime: Regime;
};
export type HorizonStat = {
  h: number; n: number; meanPct: number | null; medianPct: number | null; winShare: number | null; winCi: [number, number] | null;
  baselineMeanPct: number | null; excessPct: number | null; q10: number | null; q90: number | null;
};
export type Slice = { label: string; n: number; meanPct: number | null; winShare: number | null; baselineMeanPct: number | null; excessPct: number | null; few: boolean };
export type BacktestResult =
  | { status: "unavailable"; reason: string }
  | {
    status: "ok"; version: typeof PATTERN_BACKTEST_VERSION; side: Side; matches: number; events: PatternEvent[]; pending: number; skipped: number;
    horizons: HorizonStat[];
    exits: { target: number; stop: number; time: number; noLevels: number; targetShare: number | null; targetCi: [number, number] | null; stopShare: number | null; meanExitPct: number | null; medianBarsToExit: number | null };
    excursions: { medianMfePct: number | null; medianMaePct: number | null; p90MfePct: number | null; p10MaePct: number | null };
    walkForward: Slice[]; positiveFolds: number; scoredFolds: number;
    inOut: { split: number; inSample: Slice; outOfSample: Slice };
    regimes: Slice[];
    options: Required<BacktestOptions>; label: string; warnings: string[];
  };

const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
function q(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), k = (s.length - 1) * p, lo = Math.floor(k), hi = Math.ceil(k);
  return s[lo] + (s[hi] - s[lo]) * (k - lo);
}
function atr14(bars: readonly PBar[]): number[] {
  const out = new Array(bars.length).fill(NaN);
  let a = NaN, sum = 0;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - bars[i - 1].c), Math.abs(bars[i].l - bars[i - 1].c));
    if (i <= 14) { sum += tr; if (i === 14) a = sum / 14; } else a = (a * 13 + tr) / 14;
    out[i] = a;
  }
  return out;
}

function check(o: Required<BacktestOptions>) {
  if (!["auto", "long", "short"].includes(o.side)) throw new Error("patternBacktest: side must be auto, long or short");
  if (!(Array.isArray(o.horizons) && o.horizons.length >= 1 && o.horizons.length <= 6 && o.horizons.every((h) => Number.isInteger(h) && h >= 1 && h <= 250))) throw new Error("patternBacktest: horizons must be 1–6 integers within 1…250");
  if (!(Number.isInteger(o.maxBars) && o.maxBars >= Math.max(...o.horizons) && o.maxBars <= 250)) throw new Error("patternBacktest: maxBars must be an integer ≥ the longest horizon and ≤ 250");
  if (!(o.targetAtr > 0 && o.targetAtr <= 20 && o.stopAtr > 0 && o.stopAtr <= 20)) throw new Error("patternBacktest: targetAtr and stopAtr must be within (0, 20]");
  if (!(o.costBps >= 0 && o.costBps <= 500)) throw new Error("patternBacktest: costBps must be within 0…500");
  if (!(Number.isInteger(o.folds) && o.folds >= 2 && o.folds <= 10)) throw new Error("patternBacktest: folds must be 2…10");
  if (!(o.isShare >= 0.3 && o.isShare <= 0.9)) throw new Error("patternBacktest: isShare must be within 0.3…0.9");
  if (!(Number.isInteger(o.minEvents) && o.minEvents >= 3)) throw new Error("patternBacktest: minEvents must be an integer ≥ 3");
}

/** Event study of a pattern on completed bars. */
export function patternBacktest(spec: PatternSpec, bars: readonly PBar[], options: BacktestOptions = {}, extra: { oi?: readonly number[] | null } = {}): BacktestResult {
  const o = { ...BACKTEST_DEFAULTS, ...options, horizons: [...(options.horizons ?? BACKTEST_DEFAULTS.horizons)].sort((a, b) => a - b) };
  check(o);
  const run = runPattern(spec, bars, extra);
  if (run.status !== "ok") return run;
  const side: Side = o.side === "auto" ? (spec.bias === "bearish" ? "short" : "long") : o.side;
  const sg = side === "long" ? 1 : -1, cost = o.costBps / 100; // percent
  const n = bars.length, atr = atr14(bars);
  // Past-only regime inputs.
  const sma50 = bars.map((_, i) => (i >= 49 ? bars.slice(i - 49, i + 1).reduce((a, b) => a + b.c, 0) / 50 : NaN));
  const atrPct = bars.map((b, i) => (Number.isFinite(atr[i]) && b.c > 0 ? atr[i] / b.c : NaN));
  const regimeAt = (i: number): Regime => {
    if (!Number.isFinite(sma50[i]) || !Number.isFinite(atrPct[i])) return null;
    const past = atrPct.slice(Math.max(0, i - 250), i).filter(Number.isFinite);
    if (past.length < 50) return null;
    const med = q(past, 0.5)!;
    return { trend: bars[i].c >= sma50[i] ? "up" : "down", vol: atrPct[i] >= med ? "high" : "low" };
  };
  const fwdFrom = (i: number): (number | null)[] => {
    const e = bars[i + 1].o;
    return o.horizons.map((h) => (i + h < n ? round(sg * (bars[i + h].c / e - 1) * 100 - cost, 4) : null));
  };

  const events: PatternEvent[] = [];
  let pending = 0, skipped = 0, lastTaken = -Infinity;
  for (const m of run.matches) {
    const i = m.index;
    if (i - lastTaken < o.maxBars) { skipped++; continue; }
    if (i + o.maxBars >= n) { pending++; continue; }
    lastTaken = i;
    const entry = bars[i + 1].o, a = Number.isFinite(atr[i]) ? atr[i] : null;
    let mfe = -Infinity, mae = Infinity;
    for (let k = i + 1; k <= i + o.maxBars; k++) {
      const up = (bars[k].h / entry - 1) * 100, dn = (bars[k].l / entry - 1) * 100;
      const fav = sg > 0 ? up : -dn, adv = sg > 0 ? dn : -up;
      mfe = Math.max(mfe, fav); mae = Math.min(mae, adv);
    }
    let outcome: PatternEvent["outcome"] = a === null ? "no levels" : "time", exitBars = o.maxBars, exitPx = bars[i + o.maxBars].c;
    if (a !== null) {
      const tgt = entry + sg * o.targetAtr * a, stp = entry - sg * o.stopAtr * a;
      for (let k = i + 1; k <= i + o.maxBars; k++) {
        const hitStop = sg > 0 ? bars[k].l <= stp : bars[k].h >= stp;
        const hitTgt = sg > 0 ? bars[k].h >= tgt : bars[k].l <= tgt;
        // A gap through a level fills at the open.
        if (hitStop) { outcome = "stop"; exitBars = k - i; exitPx = sg > 0 ? Math.min(stp, bars[k].o) : Math.max(stp, bars[k].o); break; }
        if (hitTgt) { outcome = "target"; exitBars = k - i; exitPx = sg > 0 ? Math.max(tgt, bars[k].o) : Math.min(tgt, bars[k].o); break; }
      }
    }
    events.push({
      signal: i, entry: i + 1, t: bars[i].t, entryPrice: entry, atr: a === null ? null : round(a, 4),
      fwd: fwdFrom(i), mfePct: round(mfe, 4), maePct: round(mae, 4), outcome, exitBars,
      exitPct: round(sg * (exitPx / entry - 1) * 100 - cost, 4), regime: regimeAt(i),
    });
  }
  if (!events.length) return { status: "unavailable", reason: run.matches.length ? `All ${run.matches.length} matches are pending (their ${o.maxBars}-bar window is not complete yet) or overlap an earlier one.` : "The pattern has no matches on this chart." };

  // Baseline: every bar with a complete window, same side and cost.
  const base: (number | null)[][] = [];
  for (let i = 0; i + 1 < n && i + o.maxBars < n; i++) base.push(fwdFrom(i));
  const baseBy = (from: number, to: number, hk: number) => base.slice(from, to).map((f) => f[hk]).filter((x): x is number => x !== null);
  const longest = o.horizons.length - 1;

  const horizons: HorizonStat[] = o.horizons.map((h, k) => {
    const xs = events.map((e) => e.fwd[k]).filter((x): x is number => x !== null);
    const wins = xs.filter((x) => x > 0).length, bm = mean(baseBy(0, base.length, k));
    const m = mean(xs);
    return {
      h, n: xs.length, meanPct: m === null ? null : round(m), medianPct: q(xs, 0.5) === null ? null : round(q(xs, 0.5)!),
      winShare: xs.length ? round(wins / xs.length, 4) : null, winCi: xs.length ? wilson(wins, xs.length) : null,
      baselineMeanPct: bm === null ? null : round(bm), excessPct: m !== null && bm !== null ? round(m - bm) : null,
      q10: q(xs, 0.1) === null ? null : round(q(xs, 0.1)!), q90: q(xs, 0.9) === null ? null : round(q(xs, 0.9)!),
    };
  });
  const slice = (label: string, ev: PatternEvent[], from: number, to: number): Slice => {
    const xs = ev.map((e) => e.fwd[longest]).filter((x): x is number => x !== null);
    const m = mean(xs), bm = mean(baseBy(from, to, longest));
    return { label, n: xs.length, meanPct: m === null ? null : round(m), winShare: xs.length ? round(xs.filter((x) => x > 0).length / xs.length, 4) : null, baselineMeanPct: bm === null ? null : round(bm), excessPct: m !== null && bm !== null ? round(m - bm) : null, few: xs.length < o.minEvents };
  };
  // Walk-forward folds over bar time (consecutive blocks of the bars that can host an event).
  const span = base.length, walkForward: Slice[] = [];
  for (let f = 0; f < o.folds; f++) {
    const from = Math.floor((f * span) / o.folds), to = Math.floor(((f + 1) * span) / o.folds);
    walkForward.push(slice(`Fold ${f + 1} (bars ${from}–${to - 1})`, events.filter((e) => e.signal >= from && e.signal < to), from, to));
  }
  const scored = walkForward.filter((s) => s.n > 0 && s.excessPct !== null);
  const split = Math.floor(span * o.isShare);
  const regimes: Slice[] = [];
  for (const trend of ["up", "down"] as const) for (const vol of ["high", "low"] as const) {
    regimes.push(slice(`${trend}trend, ${vol} volatility`, events.filter((e) => e.regime?.trend === trend && e.regime.vol === vol), 0, span));
  }
  const tgt = events.filter((e) => e.outcome === "target").length, stp = events.filter((e) => e.outcome === "stop").length;
  const withLevels = events.filter((e) => e.outcome !== "no levels").length;
  const warnings: string[] = [];
  if (events.length < o.minEvents) warnings.push(`Only ${events.length} independent events: too few to rely on.`);
  if (skipped > 0) warnings.push(`${skipped} matches overlapped an earlier event's ${o.maxBars}-bar window and were not counted again.`);
  warnings.push("Patterns built after looking at this chart are fitted to it; the out-of-sample and walk-forward rows are the fairer read.");
  return {
    status: "ok", version: PATTERN_BACKTEST_VERSION, side, matches: run.matches.length, events, pending, skipped, horizons,
    exits: {
      target: tgt, stop: stp, time: events.filter((e) => e.outcome === "time").length, noLevels: events.length - withLevels,
      targetShare: withLevels ? round(tgt / withLevels, 4) : null, targetCi: withLevels ? wilson(tgt, withLevels) : null,
      stopShare: withLevels ? round(stp / withLevels, 4) : null, meanExitPct: round(mean(events.map((e) => e.exitPct))!),
      medianBarsToExit: q(events.map((e) => e.exitBars), 0.5),
    },
    excursions: { medianMfePct: round(q(events.map((e) => e.mfePct), 0.5)!), medianMaePct: round(q(events.map((e) => e.maePct), 0.5)!), p90MfePct: round(q(events.map((e) => e.mfePct), 0.9)!), p10MaePct: round(q(events.map((e) => e.maePct), 0.1)!) },
    walkForward, positiveFolds: scored.filter((s) => s.excessPct! > 0).length, scoredFolds: scored.length,
    inOut: { split, inSample: slice(`In-sample (bars 0–${split - 1})`, events.filter((e) => e.signal < split), 0, split), outOfSample: slice(`Out-of-sample (bars ${split}–${span - 1})`, events.filter((e) => e.signal >= split), split, span) },
    regimes, options: o, label: BACKTEST_LABEL, warnings,
  };
}
