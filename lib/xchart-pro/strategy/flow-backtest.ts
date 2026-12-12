/**
 * Order-flow backtesting (B.48). An analysis layer over the B.47 runner and the B.22 tester; it adds no backtesting
 * engine. Every trade comes from `runStrategy` on final footprint bars, with the engine's fills, costs and slippage.
 *
 * `flowBacktest`: the B.22 test report (excursions, hit rates, streaks, drawdown) on the footprint bars, plus what
 * order-flow results most need beside it:
 *  - a per-session breakdown (IST trading day of entry), with the known-side share of that session's volume, so a
 *    result carried by one day, or by a day whose sides were mostly unknown, is visible;
 *  - cost sensitivity: the same run at several per-side costs, and the break-even cost per side (half the average
 *    gross return per trade, slippage included);
 * `flowWalkForward`: the B.22 anchored walk-forward and CSCV overfitting check (PBO) over a bounded parameter grid,
 * run on the footprint bars with order-flow data declared. With no ranges given, the first two parameters are tried
 * at 75 %, 100 % and 125 % of their defaults.
 *
 * Snapshot approximations are refused unless the caller opts in, as in B.47, and are then labelled. Results describe
 * this sample under these costs; they are not probabilities or forecasts.
 */
import type { DataCapability } from "../contracts/market-data.ts";
import type { Footprint } from "../flow/footprint.ts";
import type { Trade } from "./engine.ts";
import { FLOW_NEEDS } from "./flow-indicators.ts";
import { footprintStrategyBars, runFlowStrategy, type FlowRunMeta, type FlowRunOptions } from "./order-flow.ts";
import type { StrategySpec } from "./spec.ts";
import { analyseCombos, paramGrid, runCombos, testReport, type Objective, type OptimiseResult, type ParamRange, type TestReport } from "./tester.ts";

export const FLOW_BACKTEST_VERSION = "xflow-backtest-1";
export const COST_STEPS = [0, 0.01, 0.03, 0.05, 0.1];

const round = (v: number, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);
const istDay = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(0, 10);
const compound = (ts: Trade[]) => (ts.length ? round((ts.reduce((e, t) => e * (1 + t.netPct / 100), 1) - 1) * 100, 3) : null);

export type SessionRow = { session: string; bars: number; trades: number; wins: number; netReturnPct: number | null; knownSidePct: number | null };
export type CostRow = { costPct: number; trades: number; netReturnPct: number | null; profitFactor: number | null; winRatePct: number | null };
export type FlowBacktest =
  | { status: "ok"; strategy: string; params: Record<string, number>; flow: FlowRunMeta; report: TestReport; sessions: SessionRow[]; costs: CostRow[]; breakEvenCostPct: number | null; notes: string[]; version: typeof FLOW_BACKTEST_VERSION }
  | { status: "unavailable"; reason: string };

/** Per-session rows: bars and known-side volume share from the footprint, trades by IST day of entry. */
export function sessionBreakdown(fp: Footprint, trades: Trade[]): SessionRow[] {
  const m = new Map<string, { bars: number; vol: number; known: number; trades: Trade[] }>();
  for (const b of fp.bars) {
    if (!b.final) continue;
    const k = istDay(b.t0), r = m.get(k) ?? { bars: 0, vol: 0, known: 0, trades: [] };
    r.bars++; r.vol += b.volume; r.known += b.bid + b.ask;
    m.set(k, r);
  }
  for (const t of trades) m.get(istDay(t.entryTime))?.trades.push(t);
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([session, r]) => ({
    session, bars: r.bars, trades: r.trades.length, wins: r.trades.filter((t) => t.netPct > 0).length,
    netReturnPct: compound(r.trades), knownSidePct: r.vol > 0 ? round((100 * r.known) / r.vol, 1) : null,
  }));
}

export function flowBacktest(spec: StrategySpec, fp: Footprint, o: FlowRunOptions = {}): FlowBacktest {
  const run = runFlowStrategy(spec, fp, o);
  if (run.status !== "ok") return { status: "unavailable", reason: run.reason };
  const { bars } = footprintStrategyBars(fp);
  const report = testReport(run.trades, bars, run.firstEvaluatedIndex);
  const costs: CostRow[] = COST_STEPS.map((c) => {
    const r = c === run.costPct ? run : runFlowStrategy(spec, fp, { ...o, costPct: c });
    if (r.status !== "ok") return { costPct: c, trades: 0, netReturnPct: null, profitFactor: null, winRatePct: null };
    return { costPct: c, trades: r.stats.trades, netReturnPct: r.stats.totalReturnPct, profitFactor: r.stats.profitFactor, winRatePct: r.stats.winRatePct };
  });
  const gross = run.trades.map((t) => t.grossPct);
  const breakEven = gross.length ? round(gross.reduce((a, b) => a + b, 0) / gross.length / 2, 4) : null;
  const notes = [
    "Same engine, fills, costs and slippage as the Strategies view; the report adds no second simulation.",
    "Break-even cost per side = half the average gross return per trade (slippage already included). Below 0 means the trades lose before any cost.",
    "Sessions are IST trading days of entry. Known side % is the share of that session's volume with a buy or sell side; the rest is excluded from delta.",
  ];
  if (run.flow.approximate) notes.push("APPROXIMATE: the footprint was inferred from quote snapshots; trades, sides and prices inside each interval were not observed.");
  return { status: "ok", strategy: spec.id, params: run.params, flow: run.flow, report, sessions: sessionBreakdown(fp, run.trades), costs, breakEvenCostPct: breakEven, notes, version: FLOW_BACKTEST_VERSION };
}

/** The first two parameters at 75 %, 100 % and 125 % of their defaults, inside their bounds. */
export function defaultRanges(spec: StrategySpec): ParamRange[] {
  return spec.params.slice(0, 2).map((p) => {
    const lo = Math.max(p.min, p.default * 0.75), hi = Math.min(p.max, p.default * 1.25);
    const from = p.integer ? Math.ceil(lo) : round(lo, 4), to = p.integer ? Math.floor(hi) : round(hi, 4);
    const step = to > from ? (p.integer ? Math.max(1, Math.round((to - from) / 2)) : round((to - from) / 2, 6)) : 1;
    return { key: p.key, from, to: Math.max(from, to), step };
  });
}

export type FlowWalkForwardOptions = FlowRunOptions & { ranges?: ParamRange[]; objective?: Objective; folds?: number; cscvBlocks?: number; minTrades?: number };
export type FlowWalkForward = { status: "ok"; ranges: ParamRange[]; result: OptimiseResult; flow: FlowRunMeta; version: typeof FLOW_BACKTEST_VERSION } | { status: "unavailable"; reason: string };

export function flowWalkForward(spec: StrategySpec, fp: Footprint, o: FlowWalkForwardOptions = {}): FlowWalkForward {
  const probe = runFlowStrategy(spec, fp, o);
  if (probe.status !== "ok") return { status: "unavailable", reason: probe.reason };
  const ranges = o.ranges ?? defaultRanges(spec);
  const g = paramGrid(spec, ranges);
  if (!g.ok) return { status: "unavailable", reason: g.errors.join("; ") };
  const { bars } = footprintStrategyBars(fp);
  const have = new Set<DataCapability>(FLOW_NEEDS);
  const runs = runCombos(spec, bars, g.combos, { intraday: true, have, costPct: o.costPct, slippagePct: o.slippagePct });
  const result = analyseCombos(runs, bars, { objective: o.objective ?? "netReturn", minTrades: o.minTrades ?? 10, folds: o.folds ?? 4, cscvBlocks: o.cscvBlocks ?? 6 });
  return { status: "ok", ranges, result, flow: probe.flow, version: FLOW_BACKTEST_VERSION };
}
