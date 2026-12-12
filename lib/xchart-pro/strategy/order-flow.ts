/**
 * Order-flow strategy library and runner (B.47).
 *
 * Six declarative strategies on the B.19 engine whose rules read order flow: bar delta, cumulative delta,
 * absorption, exhaustion, stacked imbalances and delta divergence (`flow-indicators.ts`). They are kept out of the
 * OHLCV library (`STRATEGIES`) because they cannot run on candles: they need individually identified trades.
 *
 * Data path. Any source that delivers individual trades — a trades file today, a broker or data-vendor trade feed
 * once one is connected — is normalised to the `TradeEvent` contract, folded into a B.34 footprint
 * (`footprintFromTrades`), and run here. Nothing in this module depends on where the trades came from. The basis is
 * decided by the data, not by the vendor name:
 *  - "classified-trades": every record is one executed trade with an id. Results are a simulation on those trades;
 *    the side quality (exchange flag, file-supplied, quote rule, tick rule, unknown) is reported with the result.
 *  - "snapshot-approximation": quote snapshots (B.33). A snapshot feed does not see every trade, so volume, side and
 *    price inside each interval are inferred. The runner refuses this input unless `allowApproximate` is set, and
 *    then marks the whole result as approximate.
 *
 * Execution and causality are the engine's: rules are evaluated at a bar's close on that bar and earlier bars;
 * orders fill at the next bar's open. Only final footprint bars are used, so a bar that is still forming never
 * produces a signal. Results describe the loaded sample; they are not probabilities or forecasts.
 */
import type { DataCapability, TradeEvent } from "../contracts/market-data.ts";
import { footprintFromTrades, type Footprint, type FootprintOptions } from "../flow/footprint.ts";
import { ENGINE_ASSUMPTIONS, runStrategy, type RunResult } from "./engine.ts";
import { FLOW_NEEDS, type FlowStrategyBars } from "./flow-indicators.ts";
import { resolveStrategy, type IndicatorRef, type Num, type ParamDef, type StrategySpec, type TCondition, type TOperand } from "./spec.ts";

export const ORDER_FLOW_VERSION = "xflow-strategies-1";

type Op = TOperand;
const P = (key: string) => ({ param: key });
const I = (id: string, output?: string, params?: Record<string, Num>, offset?: number): Op => ({ kind: "indicator", id, ...(output ? { output } : {}), ...(params ? { params } : {}), ...(offset ? { offset } : {}) });
const F = (f: "open" | "high" | "low" | "close" | "volume", offset?: number): Op => ({ kind: "field", field: f, ...(offset ? { offset } : {}) });
const K = (v: Num): Op => ({ kind: "const", value: v });
const c = (op: "gt" | "gte" | "lt" | "lte" | "crossesAbove" | "crossesBelow") => (a: Op, b: Op): TCondition => ({ op, left: a, right: b });
const gt = c("gt"), lt = c("lt"), xa = c("crossesAbove"), xb = c("crossesBelow");
const and = (...args: TCondition[]): TCondition => ({ op: "and", args });
const or = (...args: TCondition[]): TCondition => ({ op: "or", args });
const prm = (key: string, label: string, def: number, min: number, max: number, integer = true): ParamDef => ({ key, label, default: def, min, max, integer });
const ref = (id: string, output?: string, params?: Record<string, Num>): IndicatorRef => ({ id, ...(output ? { output } : {}), ...(params ? { params } : {}) });
const close = F("close"), open = F("open");
const ema = (p: Num) => I("ema", "value", { length: p });
const yes = (op: Op) => gt(op, K(0.5));
const S = (id: string, name: string, description: string, rest: Omit<StrategySpec, "id" | "name" | "category" | "description" | "version" | "origin" | "intradayOnly" | "squareOff">): StrategySpec =>
  ({ id, name, category: "Order Flow", description, version: 1, origin: "B.47 order-flow library", intradayOnly: true, squareOff: "15:15", ...rest });

export const ORDER_FLOW_STRATEGIES: StrategySpec[] = [
  S("of-delta-breakout", "Delta-confirmed range breakout",
    "Long when the close breaks above the prior n-bar high and the bar's delta is at least z standard deviations above its recent mean; short on the mirror. A breakout without unusual aggressive buying (selling) is ignored. ATR stop, R-multiple target.", {
      direction: "both", params: [prm("range", "Breakout range (bars)", 20, 5, 120), prm("z", "Delta z-score", 2, 0.5, 5, false), prm("zLen", "Delta baseline (bars)", 20, 5, 200), prm("atrMult", "Stop (ATR)", 1.5, 0.5, 5, false), prm("target", "Target (R)", 2, 0.5, 6, false)],
      entryLong: and(gt(close, I("donchian", "upper", { length: P("range") }, 1)), gt(I("of_delta_z", "value", { length: P("zLen") }), K(P("z")))),
      entryShort: and(lt(close, I("donchian", "lower", { length: P("range") }, 1)), gt(I("of_delta_z", "selling", { length: P("zLen") }), K(P("z")))),
      stop: { kind: "atr", mult: P("atrMult"), length: 14 }, target: { kind: "rMultiple", value: P("target") },
    }),
  S("of-cvd-trend", "Cumulative-delta trend",
    "Long when session CVD crosses above its EMA while the close is above its EMA; short on the mirror. Exit when CVD crosses back. Follows sustained aggressive buying or selling rather than price alone.", {
      direction: "both", params: [prm("cvdLen", "CVD EMA", 20, 2, 200), prm("trend", "Price EMA", 20, 2, 200), prm("atrMult", "Stop (ATR)", 2, 0.5, 6, false)],
      entryLong: and(xa(I("of_cvd", "cvd", { length: P("cvdLen") }), I("of_cvd", "signal", { length: P("cvdLen") })), gt(close, ema(P("trend")))),
      entryShort: and(xb(I("of_cvd", "cvd", { length: P("cvdLen") }), I("of_cvd", "signal", { length: P("cvdLen") })), lt(close, ema(P("trend")))),
      exitLong: xb(I("of_cvd", "cvd", { length: P("cvdLen") }), I("of_cvd", "signal", { length: P("cvdLen") })),
      exitShort: xa(I("of_cvd", "cvd", { length: P("cvdLen") }), I("of_cvd", "signal", { length: P("cvdLen") })),
      stop: { kind: "atr", mult: P("atrMult"), length: 14 },
    }),
  S("of-absorption-reversal", "Absorption reversal",
    "Long after a bar in which heavy selling at the low was absorbed (the bar closed well off the low) or strong net selling failed to move price; short on the mirror. Stop beyond the signal bar's extreme, R-multiple target, time exit.", {
      direction: "both", params: [prm("mult", "Absorption (× mean row)", 2.5, 1.2, 10, false), prm("target", "Target (R)", 1.5, 0.5, 6, false), prm("hold", "Time exit (bars)", 10, 1, 100)],
      entryLong: yes(I("of_absorption", "bull", { mult: P("mult") })), entryShort: yes(I("of_absorption", "bear", { mult: P("mult") })),
      stop: { kind: "level", long: ref("lowest_low", "value", { length: 1 }), short: ref("highest_high", "value", { length: 1 }) },
      target: { kind: "rMultiple", value: P("target") }, timeExitBars: P("hold"),
    }),
  S("of-exhaustion-fade", "Exhaustion fade",
    "Long when trade thinned out at the bar's low and the bar closed above its open (sellers ran out); short when trade thinned out at the high and the bar closed below its open. Short holding period with an ATR stop.", {
      direction: "both", params: [prm("pct", "Exhaustion (≤ share of mean row)", 0.1, 0.01, 0.5, false), prm("atrMult", "Stop (ATR)", 1, 0.3, 5, false), prm("hold", "Time exit (bars)", 6, 1, 60)],
      entryLong: and(yes(I("of_exhaustion", "bull", { pct: P("pct") })), gt(close, open)),
      entryShort: and(yes(I("of_exhaustion", "bear", { pct: P("pct") })), lt(close, open)),
      stop: { kind: "atr", mult: P("atrMult"), length: 14 }, timeExitBars: P("hold"),
    }),
  S("of-stacked-continuation", "Stacked-imbalance continuation",
    "Long when a bar prints a stacked buy imbalance with positive delta above the trend EMA; short on the mirror. Exit when an opposing stack prints or the close crosses the EMA.", {
      direction: "both", params: [prm("trend", "Trend EMA", 20, 2, 200), prm("atrMult", "Stop (ATR)", 1.5, 0.5, 5, false)],
      entryLong: and(gt(I("of_stacked", "buy"), K(0)), gt(I("of_delta", "delta"), K(0)), gt(close, ema(P("trend")))),
      entryShort: and(gt(I("of_stacked", "sell"), K(0)), lt(I("of_delta", "delta"), K(0)), lt(close, ema(P("trend")))),
      exitLong: or(gt(I("of_stacked", "sell"), K(0)), lt(close, ema(P("trend")))),
      exitShort: or(gt(I("of_stacked", "buy"), K(0)), gt(close, ema(P("trend")))),
      stop: { kind: "atr", mult: P("atrMult"), length: 14 },
    }),
  S("of-cvd-divergence", "CVD divergence at a new extreme",
    "Long when price makes a new session closing low while CVD holds above its level at the previous closing low (selling pressure did not confirm); short on the mirror at a new closing high. Stop beyond the signal bar, R-multiple target.", {
      direction: "both", params: [prm("target", "Target (R)", 2, 0.5, 6, false), prm("hold", "Time exit (bars)", 15, 1, 120)],
      entryLong: yes(I("of_divergence", "cvdBull")), entryShort: yes(I("of_divergence", "cvdBear")),
      stop: { kind: "level", long: ref("lowest_low", "value", { length: 1 }), short: ref("highest_high", "value", { length: 1 }) },
      target: { kind: "rMultiple", value: P("target") }, timeExitBars: P("hold"),
    }),
];

export const ORDER_FLOW_BY_ID: Record<string, StrategySpec> = Object.fromEntries(ORDER_FLOW_STRATEGIES.map((s) => [s.id, s]));

export const ORDER_FLOW_ASSUMPTIONS = [
  ...ENGINE_ASSUMPTIONS,
  "Bars are footprint bars built from the loaded trades; only final bars are used, and a bar with no trades does not exist.",
  "Order-flow values (delta, CVD, absorption, exhaustion, stacked imbalances, divergence) are only as good as the trade side: volume with an unknown side is excluded from delta, and tick-rule sides are an inference.",
  "Signals describe aggressive buying and selling in this sample. They do not identify who traded and are not forecasts.",
];

export type FlowRunOptions = {
  params?: Record<string, number>;
  costPct?: number;
  slippagePct?: number;
  /** Run on a snapshot-approximation footprint; the result is then marked approximate. Default false. */
  allowApproximate?: boolean;
};
export type FlowRunMeta = {
  basis: Footprint["basis"];
  approximate: boolean;
  label: string;
  instrument: string;
  /** Final bars used / bars still forming and left out. */
  finalBars: number;
  formingBars: number;
  /** Share of volume by side method (exchange-flag, file-supplied, tick-rule, none, …). */
  sideMethods: Record<string, number>;
  /** Volume with an unknown side / total volume. */
  unknownShare: number;
  version: typeof ORDER_FLOW_VERSION;
};
export type FlowRunResult = (RunResult & { status: "ok"; flow: FlowRunMeta; assumptions: string[] }) | { status: "unavailable"; missing: string[]; reason: string; flow?: FlowRunMeta };

/** Strategy bars from a footprint: final bars only, with the footprint (cut to those bars) attached. */
export function footprintStrategyBars(fp: Footprint): { bars: FlowStrategyBars; forming: number } {
  const fin = fp.bars.filter((b) => b.final);
  const ff: Footprint = { ...fp, bars: fin };
  return {
    bars: { time: fin.map((b) => b.t0), open: fin.map((b) => b.open), high: fin.map((b) => b.high), low: fin.map((b) => b.low), close: fin.map((b) => b.close), volume: fin.map((b) => b.volume), footprint: ff },
    forming: fp.bars.length - fin.length,
  };
}

function meta(fp: Footprint, finalBars: number, forming: number): FlowRunMeta {
  const total = Object.values(fp.sideMethods).reduce((a, b) => a + b, 0);
  const vol = fp.bars.reduce((a, b) => a + b.volume, 0), unknown = fp.bars.reduce((a, b) => a + b.unknown, 0);
  return {
    basis: fp.basis, approximate: fp.basis === "snapshot-approximation", label: fp.label, instrument: fp.instrument, finalBars, formingBars: forming,
    sideMethods: Object.fromEntries(Object.entries(fp.sideMethods).map(([k, v]) => [k, total > 0 ? v / total : 0])), unknownShare: vol > 0 ? unknown / vol : 0, version: ORDER_FLOW_VERSION,
  };
}

/** Run an order-flow strategy (or any strategy) on a footprint. */
export function runFlowStrategy(spec: StrategySpec, fp: Footprint, o: FlowRunOptions = {}): FlowRunResult {
  const { bars, forming } = footprintStrategyBars(fp);
  const m = meta(fp, bars.close.length, forming);
  if (m.approximate && !o.allowApproximate)
    return { status: "unavailable", missing: ["identified trades"], reason: "This footprint is approximated from quote snapshots, which do not see every trade. Load identified trades, or allow an approximate run.", flow: m };
  if (bars.close.length < 2) return { status: "unavailable", missing: ["final bars"], reason: "At least two completed footprint bars are needed.", flow: m };
  const r = resolveStrategy(spec, o.params ?? {});
  if (!r.ok) return { status: "unavailable", missing: [], reason: r.errors.join("; "), flow: m };
  // Snapshot input still provides "classified-trades" here only because the caller opted in; the result says so.
  const have = new Set<DataCapability>(FLOW_NEEDS);
  const res = runStrategy(r.value, bars, { intraday: true, have, costPct: o.costPct, slippagePct: o.slippagePct });
  if (res.status !== "ok") return { ...res, flow: m };
  return { ...res, flow: m, assumptions: m.approximate ? [...ORDER_FLOW_ASSUMPTIONS, "APPROXIMATE: the footprint was inferred from quote snapshots; trades, sides and prices inside each interval were not observed."] : ORDER_FLOW_ASSUMPTIONS };
}

/** Convenience for a trade stream from any source (file, broker or vendor feed) normalised to `TradeEvent`. */
export function runFlowStrategyOnTrades(spec: StrategySpec, trades: TradeEvent[], fpOptions: FootprintOptions, o: FlowRunOptions = {}, now?: number): FlowRunResult {
  return runFlowStrategy(spec, footprintFromTrades(trades, fpOptions, now), o);
}
