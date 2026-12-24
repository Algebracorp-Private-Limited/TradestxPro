/**
 * XI.16 XStrategy (pure). An evaluation layer over the existing XChart strategy engine (B.19 `runStrategy`), library
 * (B.20), comparison and tester/optimiser (B.22). No second backtesting engine: every trade comes from `runStrategy`
 * with its causal fills, costs and slippage. Added here:
 *   - coverage of the 21 strategy bases in the programme, mapped to registry strategies or to the engine that handles
 *     them, with what is missing stated;
 *   - a chronological out-of-sample hold-out beside the full sample, and anchored walk-forward with PBO from B.22;
 *   - benchmark comparison (buy and hold, and an index when given);
 *   - regime suitability: trades grouped by the market regime classified on bars before each entry only;
 *   - a repaint check: trades entered before a cut are identical when the later bars are removed;
 *   - a version id per strategy run (spec, parameters, costs and layer version).
 * Results describe this sample; they are observed outcomes, not probabilities or forecasts.
 */
import { createHash } from "node:crypto";
import { runStrategy, strategyStats, seriesSource, type Trade } from "../../xchart-pro/strategy/engine.ts";
import type { StrategyBars } from "../../xchart-pro/strategy/indicators.ts";
import { resolveStrategy, type StrategySpec } from "../../xchart-pro/strategy/spec.ts";
import { analyseCombos, paramGrid, runCombos, type ParamRange } from "../../xchart-pro/strategy/tester.ts";
import { STRATEGIES } from "../../xchart-pro/strategy/registry.ts";
import { detectRegime } from "../technical/regime.ts";
import type { Bar } from "../market-data/data.ts";

export const XSTRATEGY_VERSION = "xstrategy-1.0.0";

export type BaseStatus = "backtestable" | "live-evaluation" | "needs-data";
export type Base = { id: string; label: string; status: BaseStatus; strategies: string[]; note: string };

const byCat = (...cats: string[]) => STRATEGIES.filter((s) => cats.includes(s.category)).map((s) => s.id);
const byId = (...ids: string[]) => ids.filter((id) => STRATEGIES.some((s) => s.id === id));
const OPTIONS_NOTE = "Evaluated on the current option chain by the options strategy engine (Strategy AI, XI.10); historical chains are not stored, so it cannot be backtested.";

/** The programme's strategy bases and how the platform covers each. */
export function strategyBases(): Base[] {
  const b = (id: string, label: string, strategies: string[], status: BaseStatus, note: string): Base => ({ id, label, status: strategies.length || status !== "backtestable" ? status : "needs-data", strategies, note: strategies.length || status !== "backtestable" ? note : "No registry strategy yet." });
  return [
    b("bollinger", "Bollinger Bands", byCat("Bollinger Bands"), "backtestable", "Registry strategies."),
    b("macd", "MACD", byCat("MACD"), "backtestable", "Registry strategies."),
    b("supertrend", "Supertrend", byCat("Supertrend"), "backtestable", "Registry strategies."),
    b("ma", "Moving averages", byCat("Moving Average"), "backtestable", "Registry strategies."),
    b("keltner", "Keltner Channels", byCat("Keltner"), "backtestable", "Registry strategies."),
    b("donchian", "Donchian Channels", byCat("Donchian"), "backtestable", "Registry strategies."),
    b("channel", "Channel breakout", [...byCat("Channels"), ...byId("bb-breakout", "keltner-breakout", "donchian-breakout")], "backtestable", "Registry strategies."),
    b("orb", "Opening range breakout", byId("opening-range-breakout"), "backtestable", "Intraday bars needed (a connected broker)."),
    b("vwap", "VWAP", byId("vwap-cross-intraday", "vwap-band-reversion"), "backtestable", "Intraday bars needed (a connected broker)."),
    b("momentum", "Momentum", byCat("RSI and Momentum"), "backtestable", "Registry strategies."),
    b("mean-reversion", "Mean reversion", byCat("Mean Reversion", "Statistical"), "backtestable", "Registry strategies."),
    b("sr", "Support and resistance", byId("hammer-support", "xs-smart-zone-bounce", "xs-volume-zone-bounce", "prev-day-breakout"), "backtestable", "Strategies on support/resistance zones and prior-session levels."),
    b("price-action", "Price action", [...byCat("Candlestick"), ...byId("inside-bar-breakout", "nr7-breakout", "outside-bar-reversal")], "backtestable", "Candlestick and bar-structure strategies."),
    b("patterns", "Automatic chart patterns", byCat("Chart Pattern"), "live-evaluation", "Detected patterns are backtested per pattern in the XChart pattern backtester; no pattern entry rule is in the strategy registry yet."),
    b("volume", "Volume", byCat("Volume"), "backtestable", "Registry strategies."),
    b("oi", "Open interest", byCat("Open Interest"), "needs-data", "Needs an open-interest series per bar; end-of-day OI exists for F&O contracts but is not yet joined to strategy bars."),
    b("futures", "Futures positioning", byCat("Futures and Basis"), "needs-data", "Needs continuous futures price and OI series per bar; positioning is reported live by the Futures agent (XI.09)."),
    b("greeks", "Option Greeks", [], "live-evaluation", OPTIONS_NOTE),
    b("spreads", "Option spreads", [], "live-evaluation", OPTIONS_NOTE),
    b("volatility", "Volatility", byCat("Volatility"), "backtestable", "Registry strategies on price volatility; IV strategies are evaluated live on the chain."),
    b("hedging", "Hedging", [], "live-evaluation", "Hedges are evaluated live as option structures and by the portfolio risk tools; not backtestable without historical chains."),
  ];
}

export const toStrategyBars = (bars: readonly Bar[]): StrategyBars => ({ time: bars.map((b) => b.t), open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c), volume: bars.map((b) => b.v) });

export function strategyVersion(spec: StrategySpec, params: Record<string, number>, costPct: number, slippagePct: number): string {
  const sorted = Object.fromEntries(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
  return `${spec.id}@${createHash("sha256").update(JSON.stringify({ spec, params: sorted, costPct, slippagePct, layer: XSTRATEGY_VERSION })).digest("hex").slice(0, 12)}`;
}

const r2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

/** Up to two parameters, each at its default and one step either side (inside its bounds): a small, honest grid. */
export function defaultRanges(spec: StrategySpec): ParamRange[] {
  return spec.params.slice(0, 2).map((p) => {
    const step = p.integer ? Math.max(1, Math.round(p.default * 0.25)) : r2(Math.max(p.default * 0.25, 0.01))!;
    const from = Math.max(p.min, p.default - step), to = Math.min(p.max, p.default + step);
    return { key: p.key, from, to, step };
  }).filter((r) => r.to > r.from);
}

export type RegimeRow = { regime: string; trades: number; winRatePct: number | null; avgNetPct: number | null; suitability: "favourable" | "unfavourable" | "neutral" | "too few trades" };

/** Regime at each entry, classified on the bars before the entry bar only (the signal bar and earlier). */
export function regimeRows(trades: Trade[], b: StrategyBars, periodsPerYear: number, minTrades = 5): RegimeRow[] {
  const groups = new Map<string, Trade[]>();
  for (const t of trades) {
    const from = Math.max(0, t.entryIndex - 250);
    const g = detectRegime({ high: b.high.slice(from, t.entryIndex), low: b.low.slice(from, t.entryIndex), close: b.close.slice(from, t.entryIndex), volume: b.volume.slice(from, t.entryIndex), periodsPerYear });
    const label = "primary" in g ? g.primary : "Insufficient history";
    (groups.get(label) ?? groups.set(label, []).get(label)!).push(t);
  }
  return [...groups].map(([regime, ts]): RegimeRow => {
    const wins = ts.filter((t) => t.netPct > 0).length, avg = ts.reduce((a, t) => a + t.netPct, 0) / ts.length;
    return { regime, trades: ts.length, winRatePct: r2((wins / ts.length) * 100), avgNetPct: r2(avg), suitability: ts.length < minTrades ? "too few trades" : avg > 0.1 ? "favourable" : avg < -0.1 ? "unfavourable" : "neutral" };
  }).sort((a, c) => c.trades - a.trades);
}

/** Trades entered before the cut must not change when the bars after the cut are removed. */
export function repaintCheck(spec: StrategySpec, params: Record<string, number>, b: StrategyBars, full: Trade[], opts: { intraday: boolean; costPct: number; slippagePct: number }, cutFraction = 0.8) {
  const cut = Math.floor(b.close.length * cutFraction);
  const res = resolveStrategy(spec, params);
  if (!res.ok) return { ok: null, note: "strategy did not resolve" };
  const trunc: StrategyBars = { time: b.time.slice(0, cut), open: b.open.slice(0, cut), high: b.high.slice(0, cut), low: b.low.slice(0, cut), close: b.close.slice(0, cut), volume: b.volume.slice(0, cut) };
  const r = runStrategy(res.value, trunc, opts);
  if (r.status !== "ok") return { ok: null, note: r.reason };
  const key = (t: Trade) => `${t.side}|${t.entryIndex}|${t.entryPrice}|${t.exitIndex}|${t.exitPrice}`;
  const a = full.filter((t) => t.exitIndex < cut - 1).map(key), c = r.trades.filter((t) => t.exitIndex < cut - 1).map(key);
  const ok = a.length === c.length && a.every((k, i) => k === c[i]);
  return { ok, note: ok ? `${a.length} trades closed before bar ${cut} are identical with the later ${b.close.length - cut} bars removed: no repainting.` : "Trades changed when later bars were removed: the strategy uses future data." };
}

export type StrategyEvaluation =
  | { status: "unavailable"; id: string; name: string; reason: string; missing: string[] }
  | {
      status: "ok"; id: string; name: string; category: string; version: string; params: Record<string, number>;
      full: ReturnType<typeof strategyStats>; inSample: ReturnType<typeof strategyStats>; outOfSample: ReturnType<typeof strategyStats>;
      split: { time: number; oosFraction: number };
      benchmark: { buyHoldPct: number | null; index: { name: string; returnPct: number | null } | null; excessPct: number | null };
      walkForward: { trades: number; stats: unknown; pbo: number | null; combos: number; notes: string[] } | null;
      regimes: RegimeRow[]; repaint: { ok: boolean | null; note: string };
      open: unknown; next: unknown; costPct: number; slippagePct: number; assumptions: string[]; warnings: string[];
    };

export function evaluateStrategy(spec: StrategySpec, bars: readonly Bar[], opts: {
  params?: Record<string, number>; intraday: boolean; costPct?: number; slippagePct?: number; oosFraction?: number; periodsPerYear?: number;
  benchmark?: { name: string; bars: readonly Bar[] } | null; walkForward?: boolean;
}): StrategyEvaluation {
  const costPct = opts.costPct ?? 0.03, slippagePct = opts.slippagePct ?? 0.02, oos = Math.min(0.5, Math.max(0.1, opts.oosFraction ?? 0.3));
  const params = { ...Object.fromEntries(spec.params.map((p) => [p.key, p.default])), ...(opts.params ?? {}) };
  const res = resolveStrategy(spec, params);
  if (!res.ok) return { status: "unavailable", id: spec.id, name: spec.name, reason: res.errors.join("; "), missing: [] };
  if (res.value.intradayOnly && !opts.intraday) return { status: "unavailable", id: spec.id, name: spec.name, reason: "intraday-only strategy: choose an intraday timeframe (needs a connected broker)", missing: ["intraday bars"] };
  const b = toStrategyBars(bars);
  const run = runStrategy(res.value, b, { intraday: opts.intraday, costPct, slippagePct });
  if (run.status !== "ok") return { status: "unavailable", id: spec.id, name: spec.name, reason: run.reason, missing: run.missing };
  const first = run.firstEvaluatedIndex;
  const splitIndex = first === null ? b.close.length : first + Math.floor((b.close.length - first) * (1 - oos));
  const isT = run.trades.filter((t) => t.entryIndex < splitIndex), oosT = run.trades.filter((t) => t.entryIndex >= splitIndex);
  const warnings: string[] = [];
  if (run.trades.length < 30) warnings.push(`Only ${run.trades.length} trades: the statistics are weak evidence.`);
  if (oosT.length < 10) warnings.push(`Only ${oosT.length} out-of-sample trades.`);
  // Benchmark: the index over the same evaluated window, matched by date.
  let index: { name: string; returnPct: number | null } | null = null;
  if (opts.benchmark && first !== null) {
    const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
    const m = new Map(opts.benchmark.bars.map((x) => [day(x.t), x]));
    const s = m.get(day(b.time[first])), e = m.get(day(b.time[b.time.length - 1]));
    index = { name: opts.benchmark.name, returnPct: s && e ? r2((e.c / s.o - 1) * 100) : null };
  }
  let walkForward: Extract<StrategyEvaluation, { status: "ok" }>["walkForward"] = null;
  if (opts.walkForward !== false) {
    const g = paramGrid(spec, defaultRanges(spec));
    if (g.ok && g.combos.length > 1) {
      const runs = runCombos(spec, b, g.combos, { intraday: opts.intraday, costPct, slippagePct }, seriesSource(b));
      const a = analyseCombos(runs, b, { objective: "returnOverDrawdown", minTrades: 5, folds: 5, cscvBlocks: 8 });
      walkForward = { trades: a.walkForward.trades, stats: a.walkForward.stats, pbo: a.pbo?.pbo ?? null, combos: g.combos.length, notes: a.notes };
    }
  }
  const full = run.stats;
  return {
    status: "ok", id: spec.id, name: spec.name, category: spec.category, version: strategyVersion(spec, params, costPct, slippagePct), params,
    full, inSample: strategyStats(isT, b, first), outOfSample: strategyStats(oosT, b, splitIndex < b.close.length ? splitIndex : null),
    split: { time: b.time[Math.min(splitIndex, b.time.length - 1)], oosFraction: oos },
    benchmark: { buyHoldPct: full.buyHoldPct, index, excessPct: full.totalReturnPct !== null && index?.returnPct !== null && index ? r2(full.totalReturnPct - index.returnPct!) : null },
    walkForward, regimes: regimeRows(run.trades, b, opts.periodsPerYear ?? 252),
    repaint: repaintCheck(spec, params, b, run.trades, { intraday: opts.intraday, costPct, slippagePct }),
    open: run.open, next: run.next, costPct, slippagePct, assumptions: run.assumptions, warnings,
  };
}

export const MAX_WORKSPACE_STRATEGIES = 4;
export const XSTRATEGY_NOTE = "Backtests describe this sample of completed bars with the stated costs and slippage. They are observed outcomes, not probabilities or forecasts. The out-of-sample and walk-forward figures are the ones to judge a strategy by. Performance is private; it is not published.";
