/**
 * Strategy comparison (B.27): 2–4 strategies run by the B.19 engine on the same bars and the same costs, reported by
 * the B.22 tester on one common window, with buy-and-hold over that window as the baseline.
 *
 * - Common window: starts at the latest first-evaluated bar among the strategies (each needs its own warm-up), so no
 *   strategy is credited with bars another could not trade. Trades entering before the window are excluded.
 * - In-market overlap: for each pair, the share of bars both hold a position, over the bars either does. High overlap
 *   means the strategies largely take the same exposure.
 * - Choosing the best of several strategies by their in-sample result overstates it (selection bias); the report says
 *   so and does not rank by significance.
 */
import { runStrategy, seriesSource, type RunOptions, type Trade } from "./engine.ts";
import { resolveStrategy, type StrategySpec } from "./spec.ts";
import type { StrategyBars } from "./indicators.ts";
import { testReport, type TestReport } from "./tester.ts";

export const MAX_COMPARE_STRATEGIES = 4;
export type CompareEntry = { key: string; label: string; spec: StrategySpec; params: Record<string, number> };
export type CompareRow =
  | { key: string; label: string; status: "ok"; report: TestReport; firstEvaluatedIndex: number | null }
  | { key: string; label: string; status: "unavailable"; reason: string };

/** Bars each trade holds a position: entry bar through exit bar (inclusive of entry, exclusive of exit). */
function inMarket(trades: readonly Trade[], n: number, from: number): Uint8Array {
  const m = new Uint8Array(n);
  for (const t of trades) for (let i = Math.max(from, t.entryIndex); i < Math.min(n, Math.max(t.exitIndex, t.entryIndex + 1)); i++) m[i] = 1;
  return m;
}

export function compareStrategies(entries: readonly CompareEntry[], b: StrategyBars, opts: Omit<RunOptions, "source">) {
  if (entries.length < 2) return { status: "unavailable" as const, reason: "Choose at least two strategies." };
  if (entries.length > MAX_COMPARE_STRATEGIES) return { status: "unavailable" as const, reason: `At most ${MAX_COMPARE_STRATEGIES} strategies.` };
  const source = seriesSource(b);
  const runs = entries.map((e) => {
    const r = resolveStrategy(e.spec, e.params);
    if (!r.ok) return { e, reason: r.errors.join("; ") };
    const run = runStrategy(r.value, b, { ...opts, source });
    return run.status === "ok" ? { e, run } : { e, reason: run.reason };
  });
  const firsts = runs.flatMap((r) => ("run" in r && r.run && r.run.firstEvaluatedIndex !== null ? [r.run.firstEvaluatedIndex] : []));
  if (!firsts.length) return { status: "unavailable" as const, reason: "No strategy could be evaluated on these bars.", rows: runs.map((r) => ({ key: r.e.key, label: r.e.label, status: "unavailable" as const, reason: "reason" in r ? r.reason ?? "not evaluated" : "not evaluated" })) };
  const start = Math.max(...firsts), n = b.close.length;
  const window = { fromTime: b.time[start] };
  const rows: CompareRow[] = runs.map((r) => {
    if (!("run" in r) || !r.run || r.run.status !== "ok") return { key: r.e.key, label: r.e.label, status: "unavailable", reason: ("reason" in r && r.reason) || "not evaluated" };
    if (r.run.firstEvaluatedIndex === null) return { key: r.e.key, label: r.e.label, status: "unavailable", reason: "not enough bars for its warm-up" };
    return { key: r.e.key, label: r.e.label, status: "ok", report: testReport(r.run.trades, b, start, window), firstEvaluatedIndex: r.run.firstEvaluatedIndex };
  });
  const ok = rows.filter((r): r is Extract<CompareRow, { status: "ok" }> => r.status === "ok");
  const masks = ok.map((r) => inMarket(r.report.trades, n, start));
  const overlap = ok.map((_, a) => ok.map((__, c) => {
    if (a === c) return null;
    let both = 0, either = 0;
    for (let i = start; i < n; i++) { const x = masks[a][i], y = masks[c][i]; if (x && y) both++; if (x || y) either++; }
    return either ? Math.round((both / either) * 1000) / 10 : null;
  }));
  const buyHoldPct = Math.round((b.close[n - 1] / b.open[start] - 1) * 10000) / 100;
  const warnings = [
    "Choosing the best of several strategies by these in-sample figures overstates its result (selection bias); confirm on a separate period (Strategy Tester walk-forward).",
    ...(ok.some((r) => r.report.stats.trades < 30) ? ["At least one strategy has fewer than 30 trades in the window: differences are highly uncertain (see the win-rate intervals)."] : []),
  ];
  return {
    status: "ok" as const, rows, window: { startIndex: start, fromTime: b.time[start], toTime: b.time[n - 1], bars: n - start },
    buyHoldPct, overlap: { keys: ok.map((r) => r.key), pct: overlap }, warnings,
    costs: { costPct: opts.costPct ?? 0.03, slippagePct: opts.slippagePct ?? 0.02 },
  };
}
export type StrategyComparison = ReturnType<typeof compareStrategies>;
