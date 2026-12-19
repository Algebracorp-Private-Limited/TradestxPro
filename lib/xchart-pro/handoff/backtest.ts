/**
 * XBacktest and XOptimizer for send-to sources (S.06; corrective work for B.22).
 *
 * A source's consensus events (detection time = the close of the bar where the outcome became known) drive the
 * existing B.19 strategy engine through an injected series: the engine evaluates its entry and exit rules at bar i's
 * close and fills at bar i + 1's open, with the engine's costs, slippage, stop, target and time-exit handling. No
 * second backtester exists: the engine, the B.22 report and the B.22 optimiser analysis (walk-forward, CSCV/PBO,
 * sensitivity) are reused unchanged.
 *
 * Mapping: BUY and Long entry open a long position; SELL and Long exit close it (SELL never opens a short). Short entry
 * and Short exit rules of a consensus rule are simulated only when the caller asks for short simulation. Bars where
 * the source cannot be decided (warm-up, missing data) are unknown and produce no orders.
 */
import type { DataCapability } from "../contracts/market-data.ts";
import type { Rule } from "../contracts/rules.ts";
import type { ConsensusRun } from "../consensus/evaluate.ts";
import { runStrategy, seriesSource, type RunOptions, type RunResult } from "../strategy/engine.ts";
import type { StrategyBars } from "../strategy/indicators.ts";
import type { ParamDef, ResolvedStrategy, StrategySpec } from "../strategy/spec.ts";
import { analyseCombos, paramGrid, testReport, type ComboRun, type OptimiseOptions, type ParamRange, type TestReport, type Window } from "../strategy/tester.ts";

export const HANDOFF_BACKTEST_VERSION = "xsource-backtest-1";
export const SOURCE_INDICATOR = "xsource";

export type ExitSettings = {
  /** Protective stop: none, percent of the fill, or ATR multiple. */
  stop: { kind: "none" } | { kind: "percent"; value: number } | { kind: "atr"; mult: number; length: number };
  target: { kind: "none" } | { kind: "percent"; value: number } | { kind: "rMultiple"; value: number };
  /** Close after this many bars (null: no time exit). */
  timeExitBars: number | null;
  /** SELL / Long exit outcomes close a long position (default true). */
  sellExits: boolean;
  /** Simulate the source's Short entry / Short exit rules. Off by default: bearish readings are not short entries. */
  simulateShorts: boolean;
};
export const DEFAULT_EXITS: ExitSettings = { stop: { kind: "percent", value: 3 }, target: { kind: "rMultiple", value: 2 }, timeExitBars: 20, sellExits: true, simulateShorts: false };
export type CostSettings = { costPct: number; slippagePct: number };
export const DEFAULT_COSTS: CostSettings = { costPct: 0.03, slippagePct: 0.02 };

/** Every assumption shown with a result (in addition to the engine's own list). */
export const HANDOFF_ASSUMPTIONS = [
  "Entries and exits use the detection time: the close of the bar where the source's outcome became known. Orders fill at the next bar's open; nothing uses the earlier formation bars as a trade time.",
  "Only completed bars are evaluated; bars where the source cannot be decided (warm-up, missing data, engine not available) are unknown and produce no orders.",
  "BUY and Long entry open a long position; SELL and Long exit close it. A SELL reading never opens a short position.",
  "Conflicting outcomes on one bar produce no order.",
  "Single-instrument test on the bars loaded on this chart: results describe this instrument and period only (no survivorship adjustment is needed for one instrument, and none is claimed for others).",
];

const r2 = (v: number) => Math.round(v * 100) / 100;

function checkSettings(x: ExitSettings, c: CostSettings): string[] {
  const e: string[] = [];
  if (x.stop.kind === "percent" && !(x.stop.value > 0 && x.stop.value < 50)) e.push("stop percent must be in (0, 50)");
  if (x.stop.kind === "atr" && (!(x.stop.mult > 0 && x.stop.mult <= 20) || !Number.isInteger(x.stop.length) || x.stop.length < 1 || x.stop.length > 200)) e.push("ATR stop needs a multiple in (0, 20] and a whole length in [1, 200]");
  if (x.target.kind === "percent" && !(x.target.value > 0 && x.target.value <= 200)) e.push("target percent must be in (0, 200]");
  if (x.target.kind === "rMultiple" && !(x.target.value > 0 && x.target.value <= 20)) e.push("target multiple must be in (0, 20]");
  if (x.target.kind === "rMultiple" && x.stop.kind === "none") e.push("an R-multiple target needs a stop");
  if (x.timeExitBars !== null && (!Number.isInteger(x.timeExitBars) || x.timeExitBars < 1 || x.timeExitBars > 1000)) e.push("time exit must be a whole number of bars in [1, 1000]");
  if (!(c.costPct >= 0 && c.costPct <= 2)) e.push("cost per side must be in [0, 2] %");
  if (!(c.slippagePct >= 0 && c.slippagePct <= 2)) e.push("slippage must be in [0, 2] %");
  return e;
}

/**
 * Order series from a consensus run: 1 on the bar an outcome is reported, 0 on other decided bars, NaN where the bar
 * state is insufficient (unknown). Conflicts are counted and produce nothing.
 */
export function orderSeries(run: ConsensusRun, n: number, x: Pick<ExitSettings, "sellExits" | "simulateShorts">) {
  const blank = () => { const v = new Array<number>(n).fill(NaN); for (let i = 0; i < Math.min(n, run.states.length); i++) if (run.states[i] !== "insufficient") v[i] = 0; return v; };
  const s = { entryLong: blank(), exitLong: blank(), entryShort: blank(), exitShort: blank() };
  let conflicts = 0;
  for (const e of run.events) {
    if (e.index >= n) continue;
    if (e.outcome === "conflict") { conflicts++; continue; }
    if (e.outcome === "buy" || e.outcome === "longEntry") s.entryLong[e.index] = 1;
    // "SELL closes a long" governs SELL readings only; an explicit Long exit rule always closes.
    else if ((e.outcome === "sell" && x.sellExits) || e.outcome === "longExit") s.exitLong[e.index] = 1;
    else if (e.outcome === "shortEntry" && x.simulateShorts) s.entryShort[e.index] = 1;
    else if (e.outcome === "shortExit" && x.simulateShorts) s.exitShort[e.index] = 1;
  }
  return { series: s, conflicts };
}

const rule = (key: keyof ReturnType<typeof orderSeries>["series"]): Rule => ({
  id: `xsource-${key}`, kind: key.startsWith("entry") ? "entry" : "exit", side: key.endsWith("Long") ? "long" : "short", version: 1,
  when: { op: "gt", left: { kind: "indicator", id: SOURCE_INDICATOR, output: key, params: {} }, right: { kind: "const", value: 0.5 } },
});

function resolved(name: string, x: ExitSettings, hasShort: boolean, params: Record<string, number> = {}): ResolvedStrategy {
  const spec: StrategySpec = { id: "xsource", name, version: 1, category: "User-defined", description: "Send-to source", direction: x.simulateShorts && hasShort ? "both" : "long", params: [], origin: HANDOFF_BACKTEST_VERSION };
  return {
    spec, params,
    rules: { entryLong: rule("entryLong"), exitLong: rule("exitLong"), ...(x.simulateShorts && hasShort ? { entryShort: rule("entryShort"), exitShort: rule("exitShort") } : {}) },
    stop: x.stop.kind === "none" ? undefined : x.stop,
    target: x.target.kind === "none" ? undefined : x.target,
    timeExitBars: x.timeExitBars ?? undefined,
    needs: ["ohlcv"], intradayOnly: false,
  };
}

/** Engine series source with the order series injected under SOURCE_INDICATOR (other indicators, e.g. ATR, unchanged). */
function injected(b: StrategyBars, series: Record<string, number[]>) {
  const base = seriesSource(b);
  return { ...base, indicator: (id: string, output: string | undefined, params: Record<string, number> | undefined) => (id === SOURCE_INDICATOR ? series[output ?? ""] ?? null : base.indicator(id, output, params)) };
}

export type SourceBacktest =
  | { status: "ok"; run: Extract<RunResult, { status: "ok" }>; report: TestReport; conflicts: number; events: number; assumptions: string[]; version: string }
  | { status: "error"; errors: string[] };

/**
 * Backtest of a source's events over the completed bars `b` (the run must come from the same bars). `intraday`:
 * passed to the engine; positions are not squared off automatically (use a time exit for intraday tests).
 */
export function backtestSource(name: string, runC: ConsensusRun, b: StrategyBars, x: ExitSettings = DEFAULT_EXITS, c: CostSettings = DEFAULT_COSTS, opts: { intraday: boolean; have?: ReadonlySet<DataCapability>; window?: Window } = { intraday: false }): SourceBacktest {
  const errors = checkSettings(x, c);
  if (errors.length) return { status: "error", errors };
  const n = b.close.length;
  const { series, conflicts } = orderSeries(runC, n, x);
  const hasShort = !!(runC.spec.rules.shortEntry);
  const src = injected(b, series);
  const res = runStrategy(resolved(name, x, hasShort), b, { intraday: opts.intraday, costPct: c.costPct, slippagePct: c.slippagePct, source: src as RunOptions["source"], have: opts.have ?? new Set(["ohlcv"]) });
  if (res.status !== "ok") return { status: "error", errors: [res.reason] };
  return { status: "ok", run: res, report: testReport(res.trades, b, res.firstEvaluatedIndex, opts.window), conflicts, events: runC.events.filter((e) => e.index < n).length, assumptions: [...HANDOFF_ASSUMPTIONS, ...res.assumptions], version: HANDOFF_BACKTEST_VERSION };
}

// ---------------------------------------------------------------- optimiser (exit settings for the source's entries)

/** Parameters the optimiser ranges: the exits applied to the source's own entries (the source itself is not refitted). */
export const EXIT_PARAMS: ParamDef[] = [
  { key: "stopPct", label: "Stop %", default: 3, min: 0.25, max: 25, integer: false },
  { key: "targetR", label: "Target (R)", default: 2, min: 0.5, max: 10, integer: false },
  { key: "timeBars", label: "Time exit (bars)", default: 20, min: 1, max: 500, integer: true },
];
const GRID_SPEC: StrategySpec = { id: "xsource-grid", name: "Exit grid", version: 1, category: "User-defined", description: "", direction: "long", params: EXIT_PARAMS, origin: HANDOFF_BACKTEST_VERSION };

export type SourceOptimise = { status: "ok"; result: ReturnType<typeof analyseCombos>; combos: number } | { status: "error"; errors: string[] };

/**
 * Ranges stop %, target R and time exit over the source's fixed entries with the B.22 grid and analysis. Parameters not
 * ranged keep the values in `x` (stop must be a percent stop and target an R multiple, so every combination is valid).
 */
export function optimiseSource(runC: ConsensusRun, b: StrategyBars, ranges: ParamRange[], o: OptimiseOptions, x: ExitSettings = DEFAULT_EXITS, c: CostSettings = DEFAULT_COSTS, intraday = false): SourceOptimise {
  const grid = paramGrid(GRID_SPEC, ranges);
  if (!grid.ok) return { status: "error", errors: grid.errors };
  const base = checkSettings(x, c);
  if (base.length) return { status: "error", errors: base };
  const n = b.close.length;
  const { series } = orderSeries(runC, n, x);
  const src = injected(b, series) as RunOptions["source"];
  const hasShort = !!(runC.spec.rules.shortEntry);
  const runs: ComboRun[] = grid.combos.map((p) => {
    const xs: ExitSettings = {
      ...x,
      stop: "stopPct" in p ? { kind: "percent", value: p.stopPct } : x.stop,
      target: "targetR" in p ? { kind: "rMultiple", value: p.targetR } : x.target,
      timeExitBars: "timeBars" in p ? p.timeBars : x.timeExitBars,
    };
    const err = checkSettings(xs, c);
    if (err.length) return { params: p, unavailable: err.join("; ") };
    const r = runStrategy(resolved("grid", xs, hasShort, p), b, { intraday, costPct: c.costPct, slippagePct: c.slippagePct, source: src, have: new Set(["ohlcv"]) });
    return r.status === "ok" ? { params: p, trades: r.trades, first: r.firstEvaluatedIndex } : { params: p, unavailable: r.reason };
  });
  return { status: "ok", result: analyseCombos(runs, b, o), combos: runs.length };
}

/** Compact statistics line for lists (observed figures, never probabilities). */
export function statsLine(r: Extract<SourceBacktest, { status: "ok" }>): string {
  const s = r.run.stats;
  if (!s.trades) return "No closed trades on this sample.";
  return `${s.trades} trades · win rate ${s.winRatePct}% (observed) · average ${r2(s.avgNetPct ?? 0)}% net · total ${s.totalReturnPct}% · max drawdown ${s.maxDrawdownPct}%`;
}
