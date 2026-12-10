/**
 * Strategy execution engine (B.19). Runs a resolved declarative strategy bar by bar over completed bars.
 *
 * Causality: rules are evaluated at the close of bar i by the B.03 rule interpreter (`evaluate`, which reads only
 * indexes ≤ i); orders from that evaluation fill at the open of bar i + 1. Stops and targets are checked inside later
 * bars from their open, high and low; when one bar reaches both, the stop is assumed first (the intrabar order is
 * unknown). Trailing stops move at a close and apply from the next bar. Nothing reads bar i + 1 before it is processed,
 * so appending or changing future bars never changes earlier trades (tested).
 *
 * Results are a historical simulation on the loaded sample with the stated cost and fill assumptions. They are
 * observed frequencies and returns, not probabilities or forecasts.
 */
import { evaluate, type Field, type Rule, type SeriesSource } from "../contracts/rules.ts";
import type { DataCapability } from "../contracts/market-data.ts";
import { wilson } from "../../intelligence/backtest/stats.ts";
import { STRATEGY_INDICATORS, istDate, istMinutes, type StrategyBars } from "./indicators.ts";
import type { ResolvedLevel, ResolvedStrategy } from "./spec.ts";

export type Side = "long" | "short";
export type ExitReason = "stop" | "stop-gap" | "target" | "target-gap" | "signal" | "reverse" | "time" | "square-off" | "session-end";
export type Trade = {
  side: Side;
  entryIndex: number; entryTime: number; entryPrice: number;
  exitIndex: number; exitTime: number; exitPrice: number; exitReason: ExitReason;
  barsHeld: number; grossPct: number; netPct: number;
  /** Gross move in units of the initial stop distance; null without a stop. */
  r: number | null;
  stop: number | null; target: number | null;
};
export type OpenPosition = { side: Side; entryIndex: number; entryTime: number; entryPrice: number; stop: number | null; target: number | null; barsHeld: number; markPct: number };
export type NextOrder = { action: "enter" | "exit" | "reverse"; side: Side; signalTime: number; note: string };
export type RunOptions = {
  intraday: boolean;
  /** Commission, taxes and fees per side, % of traded value (default 0.03). */
  costPct?: number;
  /** Adverse slippage per market-type fill, % of price (default 0.02). Targets fill at their level without slippage. */
  slippagePct?: number;
  /** Data the caller has; defaults to OHLCV plus volume when the volume series has positive values. */
  have?: ReadonlySet<DataCapability>;
  /** Indicator cache built by `seriesSource` on these same bars; lets repeated runs (B.22 optimiser) share indicator work. */
  source?: ReturnType<typeof seriesSource>;
};

export const ENGINE_ASSUMPTIONS = [
  "Signals are evaluated at a bar's close using that bar and earlier bars only; orders fill at the next bar's open.",
  "Stops and targets are checked against each later bar's open, high and low; a gap through a level fills at the open; when one bar reaches both, the stop is assumed first.",
  "Market-type fills include the stated adverse slippage; targets fill at their level. Costs are charged on both sides.",
  "One position at a time, full allocation, no leverage, no pyramiding; a position open at the end of the data is shown, not counted.",
  "Results describe this sample of bars and this engine version. They are observed outcomes, not probabilities or forecasts.",
];

export type RunResult =
  | {
      status: "ok";
      strategy: string; name: string; params: Record<string, number>;
      bars: number; firstEvaluatedIndex: number | null; warmupBars: number; conflicts: number; skippedEntries: Record<string, number>;
      trades: Trade[]; open: OpenPosition | null; next: NextOrder | null;
      stats: ReturnType<typeof strategyStats>;
      costPct: number; slippagePct: number; assumptions: string[]; ms: number;
    }
  | { status: "unavailable"; missing: string[]; reason: string };

const round = (v: number, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);

/** Series access with one computation per indicator id, output and parameter set. */
export function seriesSource(b: StrategyBars): SeriesSource & { level(r: ResolvedLevel): readonly number[] } {
  const cache = new Map<string, Record<string, number[]>>();
  const fields: Partial<Record<Field, number[]>> = { open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
  const indicator = (id: string, output: string | undefined, params: Record<string, number> | undefined) => {
    const def = STRATEGY_INDICATORS[id];
    if (!def) return null;
    const p = params ?? Object.fromEntries(def.params.map((x) => [x.key, x.default]));
    const key = `${id}:${JSON.stringify(p)}`;
    let out = cache.get(key);
    if (!out) { out = def.compute(b, p); cache.set(key, out); }
    return out[output ?? def.outputs[0]] ?? null;
  };
  return { field: (f) => fields[f] ?? null, indicator, level: (r) => indicator(r.id, r.output, r.params) ?? [] };
}

export function runStrategy(s: ResolvedStrategy, b: StrategyBars, opts: RunOptions): RunResult {
  const t0 = performance.now();
  const n = b.close.length;
  const have = opts.have ?? new Set<DataCapability>(b.volume.some((v) => v > 0) ? ["ohlcv", "volume"] : ["ohlcv"]);
  const missing = s.needs.filter((c) => !have.has(c));
  if (missing.length) return { status: "unavailable", missing, reason: `${s.spec.name} needs ${missing.join(", ")}, which this chart does not have.` };
  if (s.intradayOnly && !opts.intraday) return { status: "unavailable", missing: ["intraday bars"], reason: `${s.spec.name} is an intraday strategy; switch to an intraday timeframe.` };
  const costPct = opts.costPct ?? 0.03, slip = (opts.slippagePct ?? 0.02) / 100;
  const src = opts.source ?? seriesSource(b);
  const longOk = s.spec.direction !== "short", shortOk = s.spec.direction !== "long";
  const atr = s.stop?.kind === "atr" ? src.level({ id: "atr", output: "value", params: { length: s.stop.length } }) : null;
  const trades: Trade[] = [], skipped: Record<string, number> = {};
  type Pos = Omit<OpenPosition, "markPct" | "barsHeld"> & { initialStop: number | null };
  type Pending = { action: "enter" | "exit" | "reverse"; side: Side; signal: number };
  // Declared through `as` so control-flow narrowing does not pin them to null (they are assigned inside closures).
  let pos = null as Pos | null;
  let pending = null as Pending | null;
  let warmup = 0, conflicts = 0, first: number | null = null;
  const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const ev = (r: Rule | undefined, i: number): boolean | null => {
    if (!r) return null;
    const x = evaluate(r, src, i, have);
    return x.status === "ok" ? x.value : null;
  };
  const close = (i: number, price: number, reason: ExitReason) => {
    if (!pos) return;
    const k = pos.side === "long" ? 1 : -1;
    const gross = ((price - pos.entryPrice) / pos.entryPrice) * 100 * k;
    trades.push({
      side: pos.side, entryIndex: pos.entryIndex, entryTime: pos.entryTime, entryPrice: round(pos.entryPrice, 4),
      exitIndex: i, exitTime: b.time[i], exitPrice: round(price, 4), exitReason: reason, barsHeld: i - pos.entryIndex + 1,
      grossPct: round(gross, 4), netPct: round(gross - 2 * costPct, 4),
      r: pos.initialStop !== null ? round(((price - pos.entryPrice) * k) / Math.abs(pos.entryPrice - pos.initialStop), 3) : null,
      stop: pos.initialStop, target: pos.target,
    });
    pos = null;
  };
  const enter = (side: Side, i: number, sig: number) => {
    const k = side === "long" ? 1 : -1;
    const fill = b.open[i] * (1 + k * slip);
    let stop: number | null = null;
    if (s.stop?.kind === "percent") stop = fill * (1 - (k * s.stop.value) / 100);
    else if (s.stop?.kind === "atr") stop = fill - k * s.stop.mult * (atr?.[sig] ?? NaN);
    else if (s.stop?.kind === "level") { const r = side === "long" ? s.stop.long : s.stop.short; stop = r ? src.level(r)[sig] ?? NaN : null; }
    if (stop !== null && !Number.isFinite(stop)) return skip("stop level unavailable at the signal bar");
    if (stop !== null && (stop - fill) * k >= 0) return skip("stop already breached at the fill");
    let target: number | null = null;
    if (s.target?.kind === "percent") target = fill * (1 + (k * s.target.value) / 100);
    else if (s.target?.kind === "rMultiple" && stop !== null) target = fill + k * s.target.value * Math.abs(fill - stop);
    pos = { side, entryIndex: i, entryTime: b.time[i], entryPrice: fill, stop, initialStop: stop, target };
  };
  const exitPx = (side: Side, price: number) => price * (side === "long" ? 1 - slip : 1 + slip);

  for (let i = 0; i < n; i++) {
    // 1. Orders from the previous close fill at this open.
    let fresh = false;
    if (pending) {
      const p = pending;
      pending = null;
      const sameSession = !s.intradayOnly || istDate(b.time[i]) === istDate(b.time[p.signal]);
      if ((p.action === "exit" || p.action === "reverse") && pos) close(i, exitPx(pos.side, b.open[i]), p.action === "reverse" ? "reverse" : "signal");
      if (p.action === "enter" || p.action === "reverse") {
        if (!sameSession) skip("entry not carried into the next session");
        else { enter(p.side, i, p.signal); fresh = pos !== null; }
      }
    }
    // 2. Stops and targets inside this bar.
    if (pos) {
      const P = pos as NonNullable<typeof pos>;
      const k = P.side === "long" ? 1 : -1;
      const beyond = (lvl: number | null, px: number) => lvl !== null && (lvl - px) * k >= 0; // price at or through the stop
      const reached = (lvl: number | null, px: number) => lvl !== null && (px - lvl) * k >= 0; // price at or beyond the target
      if (!fresh && beyond(P.stop, b.open[i])) close(i, exitPx(P.side, b.open[i]), "stop-gap");
      else if (!fresh && reached(P.target, b.open[i])) close(i, b.open[i], "target-gap");
      else if (beyond(P.stop, P.side === "long" ? b.low[i] : b.high[i])) close(i, exitPx(P.side, P.stop as number), "stop");
      else if (reached(P.target, P.side === "long" ? b.high[i] : b.low[i])) close(i, P.target as number, "target");
    }
    // 3. Close-of-bar exits and trailing stops.
    const nextNewSession = i + 1 < n && istDate(b.time[i + 1]) !== istDate(b.time[i]);
    const pastSquareOff = s.squareOffMinutes !== undefined && istMinutes(b.time[i]) >= s.squareOffMinutes;
    if (pos) {
      const P = pos as NonNullable<typeof pos>;
      if (s.intradayOnly && pastSquareOff) close(i, exitPx(P.side, b.close[i]), "square-off");
      else if (s.intradayOnly && nextNewSession) close(i, exitPx(P.side, b.close[i]), "session-end");
      else if (s.timeExitBars !== undefined && i - P.entryIndex + 1 >= s.timeExitBars) close(i, exitPx(P.side, b.close[i]), "time");
      else if (s.trail) {
        const r = P.side === "long" ? s.trail.long : s.trail.short;
        const v = r ? src.level(r)[i] : NaN, k = P.side === "long" ? 1 : -1;
        if (Number.isFinite(v) && (b.close[i] - v) * k > 0 && (P.stop === null || (v - P.stop) * k > 0)) P.stop = v;
      }
    }
    // 4. Rules at this close; orders fill at the next open.
    const eL = longOk ? ev(s.rules.entryLong, i) : null, eS = shortOk ? ev(s.rules.entryShort, i) : null;
    if (eL === null && eS === null) { warmup++; continue; }
    if (first === null) first = i;
    if (pos) {
      const P = pos as NonNullable<typeof pos>;
      if (P.side === "long") {
        if (eS) pending = { action: "reverse", side: "short", signal: i };
        else if (ev(s.rules.exitLong, i)) pending = { action: "exit", side: "long", signal: i };
      } else {
        if (eL) pending = { action: "reverse", side: "long", signal: i };
        else if (ev(s.rules.exitShort, i)) pending = { action: "exit", side: "short", signal: i };
      }
    } else if (!(s.intradayOnly && (pastSquareOff || nextNewSession))) {
      if (eL && eS) conflicts++;
      else if (eL) pending = { action: "enter", side: "long", signal: i };
      else if (eS) pending = { action: "enter", side: "short", signal: i };
    }
  }
  const P = pos as (NonNullable<typeof pos>) | null;
  const open: OpenPosition | null = P
    ? { side: P.side, entryIndex: P.entryIndex, entryTime: P.entryTime, entryPrice: round(P.entryPrice, 4), stop: P.stop, target: P.target, barsHeld: n - P.entryIndex, markPct: round(((b.close[n - 1] - P.entryPrice) / P.entryPrice) * 100 * (P.side === "long" ? 1 : -1), 3) }
    : null;
  const nx = pending as { action: "enter" | "exit" | "reverse"; side: Side; signal: number } | null;
  const next: NextOrder | null = nx ? { action: nx.action, side: nx.side, signalTime: b.time[nx.signal], note: "Signal on the last completed bar; it would fill at the next bar's open." } : null;
  return {
    status: "ok", strategy: s.spec.id, name: s.spec.name, params: s.params, bars: n, firstEvaluatedIndex: first, warmupBars: warmup, conflicts, skippedEntries: skipped,
    trades, open, next, stats: strategyStats(trades, b, first), costPct, slippagePct: slip * 100, assumptions: ENGINE_ASSUMPTIONS, ms: round(performance.now() - t0, 1),
  };
}

/** Observed statistics of closed trades (net of costs). Win rate carries a Wilson 95% interval and the sample size. */
export function strategyStats(trades: Trade[], b: StrategyBars, first: number | null) {
  const n = trades.length;
  const evaluated = first === null ? 0 : b.close.length - first;
  const buyHoldPct = first === null ? null : round((b.close[b.close.length - 1] / b.open[first] - 1) * 100);
  if (!n) return { trades: 0, wins: 0, winRatePct: null, winRateCi: null, avgNetPct: null, medianNetPct: null, bestPct: null, worstPct: null, profitFactor: null, totalReturnPct: null, maxDrawdownPct: null, avgBarsHeld: null, exposurePct: evaluated ? 0 : null, avgR: null, byExit: {} as Record<string, number>, byside: { long: 0, short: 0 }, buyHoldPct, equity: [] as { time: number; equityPct: number }[] };
  const net = trades.map((t) => t.netPct), wins = net.filter((x) => x > 0).length;
  const gp = net.filter((x) => x > 0).reduce((a, x) => a + x, 0), gl = -net.filter((x) => x < 0).reduce((a, x) => a + x, 0);
  let eq = 1, peak = 1, dd = 0;
  const equity = trades.map((t) => { eq *= 1 + t.netPct / 100; peak = Math.max(peak, eq); dd = Math.max(dd, 1 - eq / peak); return { time: t.exitTime, equityPct: round((eq - 1) * 100) }; });
  const sorted = [...net].sort((a, x) => a - x), mid = Math.floor(n / 2);
  const rs = trades.map((t) => t.r).filter((x): x is number => x !== null);
  const byExit: Record<string, number> = {};
  for (const t of trades) byExit[t.exitReason] = (byExit[t.exitReason] ?? 0) + 1;
  const held = trades.reduce((a, t) => a + t.barsHeld, 0);
  return {
    trades: n, wins, winRatePct: round((wins / n) * 100), winRateCi: wilson(wins, n),
    avgNetPct: round(net.reduce((a, x) => a + x, 0) / n, 3), medianNetPct: round(n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2, 3),
    bestPct: round(sorted[n - 1], 3), worstPct: round(sorted[0], 3), profitFactor: gl > 0 ? round(gp / gl) : null,
    totalReturnPct: round((eq - 1) * 100), maxDrawdownPct: round(dd * 100), avgBarsHeld: round(held / n, 1),
    exposurePct: evaluated ? round(Math.min(100, (held / evaluated) * 100)) : null, avgR: rs.length ? round(rs.reduce((a, x) => a + x, 0) / rs.length, 3) : null,
    byExit, byside: { long: trades.filter((t) => t.side === "long").length, short: trades.filter((t) => t.side === "short").length }, buyHoldPct, equity,
  };
}
