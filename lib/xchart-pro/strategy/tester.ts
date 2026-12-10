/**
 * Strategy tester and optimiser (B.22). An analysis layer over the B.19 engine — it adds no second backtesting
 * engine: every trade comes from `runStrategy`, with the engine's fills, costs and slippage.
 *
 * Tester (`testReport`): closed-trade statistics for a window, by side and by exit reason; per-trade maximum
 * favourable / adverse excursion (MFE / MAE) from the bars the position was actually exposed to; target-hit and
 * stop-hit frequency with Wilson intervals; monthly (IST) returns; drawdown, streaks and the equity curve.
 *
 * Optimiser (`optimise`): a bounded parameter grid, each combination run once over all bars (the engine is causal, so
 * a trade depends only on bars up to its exit). Trades are assigned to contiguous time blocks by entry bar, which gives:
 * - anchored walk-forward: for each fold k, the parameters are chosen on blocks 0..k-1 and only block k's trades of
 *   that choice are kept; the concatenated out-of-sample trades are the honest result;
 * - CSCV (combinatorially symmetric cross-validation, Bailey, Borwein, López de Prado and Zhu): over all half/half
 *   splits of the blocks, how often the in-sample best combination ranks in the bottom half out of sample (PBO). It is
 *   a frequency over the splits of this sample, not a probability of future loss.
 * Every result reports how many combinations were tried; the best in-sample figure is biased upward by that search.
 */
import { wilson } from "../../intelligence/backtest/stats.ts";
import { runStrategy, seriesSource, strategyStats, type ExitReason, type RunOptions, type Trade } from "./engine.ts";
import type { StrategyBars } from "./indicators.ts";
import { resolveStrategy, type StrategySpec } from "./spec.ts";

const round = (v: number, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);
const mean = (x: number[]) => (x.length ? x.reduce((a, v) => a + v, 0) / x.length : NaN);
const median = (x: number[]) => { if (!x.length) return NaN; const s = [...x].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const nul = (v: number, d = 2) => (Number.isFinite(v) ? round(v, d) : null);

// ---------------------------------------------------------------- excursions

export type Excursion = { mfePct: number; maePct: number };

/**
 * MFE / MAE of a closed trade, in % of the entry price, from prices the position was exposed to: the entry bar from
 * its open (the fill) on; bars in between in full; on the exit bar, the whole bar for exits at the close (time,
 * square-off, session end), only the open for exits at the open (signal, reverse), and only the fill price for
 * stop and target exits (prices after an intrabar fill are not attributed to the trade).
 */
export function excursion(t: Trade, b: StrategyBars): Excursion {
  let hi = t.entryPrice, lo = t.entryPrice;
  for (let i = t.entryIndex; i <= t.exitIndex; i++) {
    if (i < t.exitIndex) { hi = Math.max(hi, b.high[i]); lo = Math.min(lo, b.low[i]); continue; }
    const r: ExitReason = t.exitReason;
    if (r === "time" || r === "square-off" || r === "session-end") { hi = Math.max(hi, b.high[i]); lo = Math.min(lo, b.low[i]); }
    else if (r === "signal" || r === "reverse") { hi = Math.max(hi, b.open[i]); lo = Math.min(lo, b.open[i]); }
    else { hi = Math.max(hi, t.exitPrice); lo = Math.min(lo, t.exitPrice); }
  }
  const up = (hi / t.entryPrice - 1) * 100, down = (lo / t.entryPrice - 1) * 100;
  return t.side === "long" ? { mfePct: round(up, 3), maePct: round(down, 3) } : { mfePct: round(-down, 3), maePct: round(-up, 3) };
}

// ---------------------------------------------------------------- tester report

export type Window = { fromTime?: number; toTime?: number };
const inWindow = (t: Trade, w: Window) => (w.fromTime === undefined || t.entryTime >= w.fromTime) && (w.toTime === undefined || t.entryTime <= w.toTime);

function hitRate(trades: Trade[], has: (t: Trade) => boolean, hit: (t: Trade) => boolean) {
  const n = trades.filter(has).length, k = trades.filter((t) => has(t) && hit(t)).length;
  return { n, hits: k, pct: n ? round((k / n) * 100) : null, ci: wilson(k, n) };
}

function subStats(trades: Trade[]) {
  const net = trades.map((t) => t.netPct), wins = net.filter((x) => x > 0).length;
  let eq = 1;
  for (const x of net) eq *= 1 + x / 100;
  return { trades: trades.length, wins, winRatePct: trades.length ? round((wins / trades.length) * 100) : null, winRateCi: wilson(wins, trades.length), avgNetPct: nul(mean(net), 3), totalReturnPct: trades.length ? round((eq - 1) * 100) : null };
}

export function testReport(trades: Trade[], b: StrategyBars, firstEvaluatedIndex: number | null, w: Window = {}) {
  const sel = trades.filter((t) => inWindow(t, w));
  const lo = w.fromTime === undefined ? 0 : Math.max(0, b.time.findIndex((x) => x >= w.fromTime!));
  let hiIdx = b.time.length - 1;
  if (w.toTime !== undefined) while (hiIdx > 0 && b.time[hiIdx] > w.toTime) hiIdx--;
  const slice: StrategyBars = { time: b.time.slice(lo, hiIdx + 1), open: b.open.slice(lo, hiIdx + 1), high: b.high.slice(lo, hiIdx + 1), low: b.low.slice(lo, hiIdx + 1), close: b.close.slice(lo, hiIdx + 1), volume: b.volume.slice(lo, hiIdx + 1) };
  const first = firstEvaluatedIndex === null ? null : Math.max(0, firstEvaluatedIndex - lo);
  const stats = strategyStats(sel, slice, first !== null && first < slice.close.length ? first : null);

  const ex = sel.map((t) => excursion(t, b));
  const mfe = ex.map((e) => e.mfePct), mae = ex.map((e) => e.maePct);
  const byExit: Record<string, ReturnType<typeof subStats>> = {};
  for (const r of [...new Set(sel.map((t) => t.exitReason))]) byExit[r] = subStats(sel.filter((t) => t.exitReason === r));

  const months = new Map<string, Trade[]>();
  for (const t of sel) { const m = new Date((t.exitTime + 19800) * 1000).toISOString().slice(0, 7); months.set(m, [...(months.get(m) ?? []), t]); }
  const monthly = [...months.entries()].sort(([a], [c]) => a.localeCompare(c)).map(([month, ts]) => ({ month, trades: ts.length, returnPct: subStats(ts).totalReturnPct }));

  let curW = 0, curL = 0, maxW = 0, maxL = 0;
  for (const t of sel) { if (t.netPct > 0) { curW++; curL = 0; } else { curL++; curW = 0; } maxW = Math.max(maxW, curW); maxL = Math.max(maxL, curL); }
  let eq = 1, peak = 1, ddStart = 0, longestDd = 0;
  const drawdown = sel.map((t, i) => { eq *= 1 + t.netPct / 100; if (eq >= peak) { peak = eq; ddStart = i + 1; } longestDd = Math.max(longestDd, i + 1 - ddStart); return { time: t.exitTime, ddPct: round((eq / peak - 1) * 100) }; });
  const net = sel.map((t) => t.netPct), sd = Math.sqrt(mean(net.map((x) => (x - mean(net)) ** 2)));
  const warnings: string[] = [];
  if (sel.length < 30) warnings.push(`Only ${sel.length} closed trades: figures are highly uncertain (see the win-rate interval).`);

  return {
    window: { fromTime: slice.time[0] ?? null, toTime: slice.time[slice.time.length - 1] ?? null, bars: slice.close.length },
    stats,
    bySide: { long: subStats(sel.filter((t) => t.side === "long")), short: subStats(sel.filter((t) => t.side === "short")) },
    byExit,
    excursions: {
      avgMfePct: nul(mean(mfe), 3), medianMfePct: nul(median(mfe), 3), avgMaePct: nul(mean(mae), 3), medianMaePct: nul(median(mae), 3),
      /** Average MFE over average |MAE| (edge ratio); above 1 means trades moved further in favour than against, on average. */
      edgeRatio: mae.length && mean(mae) < 0 ? round(mean(mfe) / -mean(mae)) : null,
      perTrade: ex,
    },
    targetHit: hitRate(sel, (t) => t.target !== null, (t) => t.exitReason === "target" || t.exitReason === "target-gap"),
    stopHit: hitRate(sel, (t) => t.stop !== null, (t) => t.exitReason === "stop" || t.exitReason === "stop-gap"),
    monthly,
    streaks: { maxWins: maxW, maxLosses: maxL, longestDrawdownTrades: longestDd },
    /** Mean / standard deviation of per-trade net returns; not annualised. */
    perTradeSharpe: sel.length > 1 && sd > 0 ? round(mean(net) / sd, 3) : null,
    drawdown,
    trades: sel,
    warnings,
  };
}
export type TestReport = ReturnType<typeof testReport>;

// ---------------------------------------------------------------- optimiser

export type ParamRange = { key: string; from: number; to: number; step: number };
export type Objective = "netReturn" | "profitFactor" | "returnOverDrawdown" | "expectancy";
export const OBJECTIVES: { id: Objective; label: string }[] = [
  { id: "netReturn", label: "Net return" }, { id: "returnOverDrawdown", label: "Net return / max drawdown" },
  { id: "profitFactor", label: "Profit factor" }, { id: "expectancy", label: "Average trade" },
];
export const MAX_COMBOS = 400;

/** Parameter grid within each parameter's declared bounds; other parameters stay at their defaults. */
export function paramGrid(spec: StrategySpec, ranges: ParamRange[]): { ok: true; combos: Record<string, number>[] } | { ok: false; errors: string[] } {
  const e: string[] = [];
  const axes: [string, number[]][] = [];
  for (const r of ranges) {
    const d = spec.params.find((p) => p.key === r.key);
    if (!d) { e.push(`unknown parameter ${r.key}`); continue; }
    if (![r.from, r.to, r.step].every(Number.isFinite) || r.step <= 0 || r.from > r.to) { e.push(`${d.label}: need from ≤ to and a positive step`); continue; }
    if (r.from < d.min || r.to > d.max) { e.push(`${d.label}: range must stay within ${d.min}–${d.max}`); continue; }
    const vals: number[] = [];
    for (let v = r.from, i = 0; v <= r.to + 1e-9 && i <= MAX_COMBOS; i++, v = r.from + i * r.step) vals.push(d.integer ? Math.round(v) : round(v, 6));
    const uniq = [...new Set(vals)];
    if (d.integer && uniq.some((v) => !Number.isInteger(v))) e.push(`${d.label}: whole numbers only`);
    axes.push([r.key, uniq]);
  }
  if (new Set(ranges.map((r) => r.key)).size !== ranges.length) e.push("each parameter can be ranged once");
  const size = axes.reduce((a, [, v]) => a * v.length, 1);
  if (size > MAX_COMBOS) e.push(`${size} combinations; at most ${MAX_COMBOS} (narrow a range or widen a step)`);
  if (e.length) return { ok: false, errors: e };
  let combos: Record<string, number>[] = [{}];
  for (const [k, vals] of axes) combos = combos.flatMap((c) => vals.map((v) => ({ ...c, [k]: v })));
  return { ok: true, combos };
}

/** Objective of a trade list; null when it has fewer trades than required. */
export function objectiveOf(trades: Trade[], o: Objective, minTrades: number): number | null {
  if (trades.length < Math.max(1, minTrades)) return null;
  const net = trades.map((t) => t.netPct);
  if (o === "expectancy") return mean(net);
  if (o === "profitFactor") {
    const gp = net.filter((x) => x > 0).reduce((a, x) => a + x, 0), gl = -net.filter((x) => x < 0).reduce((a, x) => a + x, 0);
    return gl > 0 ? gp / gl : gp > 0 ? 100 : 0;
  }
  let eq = 1, peak = 1, dd = 0;
  for (const x of net) { eq *= 1 + x / 100; peak = Math.max(peak, eq); dd = Math.max(dd, 1 - eq / peak); }
  const ret = (eq - 1) * 100;
  return o === "netReturn" ? ret : ret / Math.max(dd * 100, 1);
}

export type ComboRun = { params: Record<string, number>; trades: Trade[]; first: number | null } | { params: Record<string, number>; unavailable: string };

/** Runs every combination with one shared indicator cache. Pure and synchronous; callers chunk it for the UI. */
export function runCombos(spec: StrategySpec, b: StrategyBars, combos: Record<string, number>[], opts: Omit<RunOptions, "source">, source = seriesSource(b)): ComboRun[] {
  return combos.map((params) => {
    const r = resolveStrategy(spec, params);
    if (!r.ok) return { params, unavailable: r.errors.join("; ") };
    const x = runStrategy(r.value, b, { ...opts, source });
    return x.status === "ok" ? { params, trades: x.trades, first: x.firstEvaluatedIndex } : { params, unavailable: x.reason };
  });
}

/** Block boundaries (bar indexes) splitting [start, n) into k contiguous blocks of near-equal length. */
export function blocks(start: number, n: number, k: number): number[] {
  return Array.from({ length: k + 1 }, (_, i) => start + Math.round(((n - start) * i) / k));
}
const blockOf = (bounds: number[], idx: number) => { for (let j = 0; j < bounds.length - 1; j++) if (idx >= bounds[j] && idx < bounds[j + 1]) return j; return -1; };

function combinations(n: number, k: number): number[][] {
  const out: number[][] = [], cur: number[] = [];
  const rec = (s: number) => { if (cur.length === k) { out.push([...cur]); return; } for (let i = s; i < n; i++) { cur.push(i); rec(i + 1); cur.pop(); } };
  rec(0);
  return out;
}

/** `start`: first bar of the blocks; by default the latest first-evaluated bar over all combinations (after every warm-up). */
export type OptimiseOptions = { objective: Objective; minTrades: number; folds: number; cscvBlocks: number; start?: number };

/**
 * Analyses the combination runs: full-sample ranking (in-sample, biased upward by the search), anchored walk-forward
 * out-of-sample result, CSCV overfitting frequency (PBO), and parameter sensitivity.
 */
export function analyseCombos(runs: ComboRun[], b: StrategyBars, o: OptimiseOptions) {
  const n = b.close.length, ok = runs.filter((r): r is Extract<ComboRun, { trades: Trade[] }> => "trades" in r);
  const start = o.start ?? Math.max(0, ...ok.map((r) => r.first ?? 0));
  const score = (t: Trade[], min: number) => objectiveOf(t, o.objective, min);
  const ranked = ok.map((r) => ({ params: r.params, score: score(r.trades, o.minTrades), stats: subStats(r.trades) }))
    .sort((a, c) => (c.score ?? -Infinity) - (a.score ?? -Infinity));
  const eligible = ranked.filter((r) => r.score !== null).length;

  // Anchored walk-forward over `folds` blocks: choose on blocks < k, keep block k.
  const K = Math.max(2, Math.min(10, Math.floor(o.folds)));
  const wfB = blocks(start, n, K);
  const inBlocks = (t: Trade[], from: number, to: number) => t.filter((x) => x.entryIndex >= wfB[from] && x.entryIndex < wfB[to]);
  const folds: { fold: number; fromTime: number; toTime: number; chosen: Record<string, number> | null; inSampleScore: number | null; outOfSample: ReturnType<typeof subStats> }[] = [];
  const oosTrades: Trade[] = [];
  for (let k = 1; k < K; k++) {
    const minIs = Math.max(3, Math.round((o.minTrades * k) / K));
    let best: { r: (typeof ok)[number]; s: number } | null = null;
    for (const r of ok) { const s = score(inBlocks(r.trades, 0, k), minIs); if (s !== null && (!best || s > best.s)) best = { r, s }; }
    const oos = best ? inBlocks(best.r.trades, k, k + 1) : [];
    oosTrades.push(...oos);
    folds.push({ fold: k, fromTime: b.time[wfB[k]], toTime: b.time[Math.min(n - 1, wfB[k + 1] - 1)], chosen: best?.r.params ?? null, inSampleScore: best ? round(best.s, 3) : null, outOfSample: subStats(oos) });
  }
  const oosFirst = wfB[1] < n ? wfB[1] : null;
  const wfStats = strategyStats(oosTrades, b, oosFirst);

  // CSCV: performance per block = sum of log(1 + net) of trades entered in the block.
  const S = Math.max(2, Math.floor(o.cscvBlocks / 2) * 2);
  const cB = blocks(start, n, S);
  let pbo: null | { splits: number; pbo: number; medianLogit: number; combos: number; blocks: number } = null;
  const pool = ok.filter((r) => r.trades.length > 0);
  if (pool.length >= 2) {
    const M = pool.map((r) => { const row = new Array(S).fill(0); for (const t of r.trades) { const j = blockOf(cB, t.entryIndex); if (j >= 0) row[j] += Math.log1p(t.netPct / 100); } return row; });
    const splits = combinations(S, S / 2), logits: number[] = [];
    for (const J of splits) {
      const inJ = new Set(J);
      const isP = M.map((row) => row.reduce((a, v, j) => a + (inJ.has(j) ? v : 0), 0));
      const oosP = M.map((row) => row.reduce((a, v, j) => a + (inJ.has(j) ? 0 : v), 0));
      let best = 0;
      for (let i = 1; i < isP.length; i++) if (isP[i] > isP[best]) best = i;
      const rank = oosP.filter((v) => v < oosP[best]).length + (oosP.filter((v) => v === oosP[best]).length + 1) / 2;
      const w = rank / (pool.length + 1);
      logits.push(Math.log(w / (1 - w)));
    }
    pbo = { splits: splits.length, pbo: round((logits.filter((l) => l <= 0).length / logits.length) * 100, 1), medianLogit: round(median(logits), 3), combos: pool.length, blocks: S };
  }

  // Sensitivity: median score per value of each ranged parameter; neighbours of the best combination.
  const keys = [...new Set(ok.flatMap((r) => Object.keys(r.params)))];
  const sensitivity = keys.map((k) => {
    const vals = [...new Set(ranked.map((r) => r.params[k]))].sort((a, c) => a - c);
    return { key: k, points: vals.map((v) => { const s = ranked.filter((r) => r.params[k] === v && r.score !== null).map((r) => r.score!); return { value: v, medianScore: nul(median(s), 3), eligible: s.length }; }) };
  });
  const top = ranked[0]?.score !== null && ranked[0] ? ranked[0] : null;
  let neighbours: { count: number; medianScore: number | null } | null = null;
  if (top) {
    const step = Object.fromEntries(sensitivity.map((s) => { const v = s.points.map((p) => p.value); return [s.key, v.length > 1 ? Math.min(...v.slice(1).map((x, i) => x - v[i])) : 0]; }));
    const near = ranked.filter((r) => r !== top && r.score !== null && keys.every((k) => Math.abs(r.params[k] - top.params[k]) <= step[k] + 1e-9));
    neighbours = { count: near.length, medianScore: nul(median(near.map((r) => r.score!)), 3) };
  }

  return {
    objective: o.objective, combos: runs.length, unavailable: runs.length - ok.length, eligible, minTrades: o.minTrades,
    top: ranked.slice(0, 20).map((r) => ({ ...r, score: r.score === null ? null : round(r.score, 3) })),
    walkForward: { folds, stats: wfStats, trades: oosTrades.length },
    pbo, sensitivity, neighbours,
    notes: [
      `${runs.length} parameter combinations were tried; the best full-sample figure is in-sample and biased upward by that search.`,
      "Walk-forward: parameters are chosen on earlier blocks only and judged on the next block; its trades are the out-of-sample result.",
      "PBO: share of CSCV splits in which the in-sample best combination ranked in the bottom half out of sample. A frequency over splits of this sample, not a probability of future loss.",
      "Same engine, fills, costs and slippage as the on-chart run. Historical simulation, not a forecast.",
    ],
  };
}
export type OptimiseResult = ReturnType<typeof analyseCombos>;
