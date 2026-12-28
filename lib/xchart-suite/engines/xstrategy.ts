/**
 * XStrategy (XA.06b): runs one strategy from the platform's strategy library on the chart's completed bars.
 *
 * Reuses the single strategy engine (lib/xchart-pro/strategy: resolveStrategy, runStrategy, strategyStats), so the
 * results match the strategy tester in XChart PRO bar for bar: signals at a bar's close, fills at the next open, costs
 * and slippage on both sides, one position at a time. It is separate from Strategy AI and from recommendations: a
 * backtest is a historical simulation of rules, not a forecast, and it places no orders.
 */
import { resolveStrategy } from "../../xchart-pro/strategy/spec.ts";
import { STRATEGY_BY_ID } from "../../xchart-pro/strategy/registry.ts";
import { runStrategy } from "../../xchart-pro/strategy/engine.ts";
import { ci, day, empty, meta, num, type ModuleInput, type ModuleOutput, type Observation } from "./envelope.ts";

export const XSTRATEGY_VERSION = "xstrategy-1";
/** The workspace's strategies, in the order of the `strategy` parameter (1-based). */
export const XST_STRATEGIES = ["macd-signal-cross", "donchian-breakout", "supertrend-trail", "bb-mean-reversion", "ema-cross", "rsi-pullback"] as const;
export const XST_DEFAULTS = { strategy: 1 };
export type XSTParams = typeof XST_DEFAULTS;
export const XST_MIN_BARS = 60;
/** Fewer closed trades than this and the statistics are not called validated. */
export const XST_MIN_TRADES = 20;

const LIMITATIONS = [
  "A historical simulation of fixed rules with default parameters; past results do not describe future ones.",
  "Costs 0.03% and slippage 0.02% a side are assumed; real fills, taxes and liquidity can differ.",
  "Separate from Strategy AI and recommendations; nothing here places or suggests orders.",
];

/** The strategy engine reports the Wilson interval in percent; the envelope formats fractions. */
const pctCi = (c: readonly [number, number] | null) => (c ? ([c[0] / 100, c[1] / 100] as const) : null);

export function runXStrategy(input: ModuleInput, params: Partial<XSTParams> = {}): ModuleOutput {
  const o = { ...XST_DEFAULTS, ...params };
  const id = XST_STRATEGIES[Math.min(XST_STRATEGIES.length, Math.max(1, Math.round(o.strategy))) - 1];
  const spec = STRATEGY_BY_ID[id];
  const bars = input.bars, n = bars.length;
  const method = `${spec?.name ?? id} from the strategy library with its default parameters, run by the platform strategy engine on the completed bars: signals at a bar's close, fills at the next open, 0.03% costs and 0.02% slippage a side, one position at a time.`;
  if (n < XST_MIN_BARS) return empty(meta(input, "XStrategy", XSTRATEGY_VERSION, method, o, "insufficient", LIMITATIONS), "insufficient", `${n} completed bars; XStrategy needs at least ${XST_MIN_BARS}.`);
  const resolved = spec ? resolveStrategy(spec) : null;
  if (!resolved || !resolved.ok) return empty(meta(input, "XStrategy", XSTRATEGY_VERSION, method, o, "unavailable", [...LIMITATIONS, `Strategy ${id} is not in the library.`]), "unavailable", `Strategy ${id} could not be loaded.`);
  const sb = { time: bars.map((b) => b.t), open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c), volume: bars.map((b) => b.v ?? 0) };
  const intraday = !["1D", "1W", "1M"].includes(input.timeframe);
  const r = runStrategy(resolved.value, sb, { intraday });
  if (r.status !== "ok") return empty(meta(input, "XStrategy", XSTRATEGY_VERSION, method, o, "unavailable", [...LIMITATIONS, r.reason]), "unavailable", r.reason);
  const s = r.stats;
  const validation = s.trades >= XST_MIN_TRADES ? "validated" : "insufficient";
  const m = meta(input, "XStrategy", XSTRATEGY_VERSION, method, { ...o, ...r.params }, validation, LIMITATIONS);
  const signed = (x: number | null) => (x === null ? "—" : `${x > 0 ? "+" : ""}${num(x, 1)}%`);
  const state = r.open ? `${r.open.side} since ${day(r.open.entryTime)} (${signed(r.open.markPct)})` : "flat";
  const headline = s.trades
    ? `${spec.name}: ${s.trades} closed trades, ${num(s.winRatePct, 0)}% won [${ci(pctCi(s.winRateCi))}], net ${signed(s.totalReturnPct)} vs buy-and-hold ${signed(s.buyHoldPct)}; now ${state}${validation === "insufficient" ? `; fewer than ${XST_MIN_TRADES} trades, so the figures are not established` : ""}.`
    : `${spec.name}: no closed trades in ${n} bars, because its entry conditions were never met${spec.direction === "long" ? " (it only buys, and its filters must agree)" : spec.direction === "short" ? " (it only sells short)" : ""}; now ${state}.`;
  const metrics = [
    { label: "Closed trades", value: String(s.trades), note: `${s.byside.long} long, ${s.byside.short} short` },
    { label: "Won", value: s.winRatePct === null ? "—" : `${num(s.winRatePct, 0)}%`, note: s.winRateCi ? `Wilson 95% ${ci(pctCi(s.winRateCi))}` : undefined },
    { label: "Net vs buy-and-hold", value: `${signed(s.totalReturnPct)} vs ${signed(s.buyHoldPct)}` },
    { label: "Max drawdown", value: s.maxDrawdownPct === null ? "—" : `${num(s.maxDrawdownPct, 1)}%` },
    { label: "Position now", value: state, note: r.next ? `next bar: ${r.next.action} ${r.next.side}` : undefined },
  ];
  const tables = [
    { title: "Statistics (net of costs)", head: ["Statistic", "Value"], rows: [
      ["Profit factor", s.profitFactor === null ? "—" : num(s.profitFactor, 2)], ["Average trade", s.avgNetPct === null ? "—" : `${num(s.avgNetPct, 2)}%`],
      ["Median trade", s.medianNetPct === null ? "—" : `${num(s.medianNetPct, 2)}%`], ["Best / worst", s.bestPct === null ? "—" : `${num(s.bestPct, 2)}% / ${num(s.worstPct, 2)}%`],
      ["Average bars held", s.avgBarsHeld === null ? "—" : num(s.avgBarsHeld, 1)], ["Time in market", s.exposurePct === null ? "—" : `${num(s.exposurePct, 0)}%`],
      ["Exits", Object.entries(s.byExit).map(([k, v]) => `${k} ${v}`).join(", ") || "—"],
    ] },
    { title: "Last trades", head: ["Side", "Entry", "Exit", "Net", "Exit reason"], rows: r.trades.slice(-10).reverse().map((t) => [t.side, `${day(t.entryTime)} @ ${num(t.entryPrice)}`, `${day(t.exitTime)} @ ${num(t.exitPrice)}`, signed(t.netPct), t.exitReason]) },
  ];
  const observations: Observation[] = r.trades.slice(-15).map((t) => ({ t: t.exitTime, state: t.netPct > 0 ? "win" : "loss", text: `${t.side} ${day(t.entryTime)} → ${day(t.exitTime)}: ${signed(t.netPct)} (${t.exitReason}).` }));
  return { meta: m, status: "ok", headline, metrics, tables, observations, drawings: [] };
}
