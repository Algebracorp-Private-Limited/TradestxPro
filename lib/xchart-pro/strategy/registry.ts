/**
 * Strategy registry (B.19). Built-in technical strategies as declarative specs, executed by `engine.ts`.
 *
 * B.19 ports the four technical examples from `lib/algo-examples.ts` into executable specs; they are the same
 * strategies, so the distinct-strategy count does not change (see XCHART_STRATEGY_INVENTORY.md). The library itself
 * (B.20, `library.ts`) adds the new strategies. The options example (short straddle) is not a chart strategy and is not ported.
 */
import type { IndicatorRef, ParamDef, StrategySpec, TCondition, TOperand } from "./spec.ts";
import { LIBRARY } from "./library.ts";
import { STUDY_STRATEGIES } from "./study-strategies.ts";

const P = (key: string) => ({ param: key });
const ind = (id: string, output?: string, params?: IndicatorRef["params"], offset?: number): TOperand => ({ kind: "indicator", id, ...(output ? { output } : {}), ...(params ? { params } : {}), ...(offset ? { offset } : {}) });
const field = (f: "open" | "high" | "low" | "close" | "volume"): TOperand => ({ kind: "field", field: f });
const k = (value: number): TOperand => ({ kind: "const", value });
const cmp = (op: "gt" | "lt" | "crossesAbove" | "crossesBelow", left: TOperand, right: TOperand): TCondition => ({ op, left, right });
const and = (...args: TCondition[]): TCondition => ({ op: "and", args });
const param = (key: string, label: string, def: number, min: number, max: number, integer = true): ParamDef => ({ key, label, default: def, min, max, integer });

/** The four technical examples from lib/algo-examples.ts (B.19). */
export const PORTED: StrategySpec[] = [
  {
    id: "ema-cross", name: "EMA crossover trend follower", version: 1, category: "Moving Average", direction: "long", origin: "lib/algo-examples.ts (ema-cross)",
    description: "Buy when the fast EMA crosses above the slow EMA while close is above the trend EMA; exit when the fast EMA crosses back below.",
    params: [param("fast", "Fast EMA", 9, 2, 100), param("slow", "Slow EMA", 21, 3, 200), param("trend", "Trend EMA", 200, 10, 400), param("stopPct", "Stop %", 1.5, 0.1, 20, false), param("targetPct", "Target %", 3, 0.1, 50, false)],
    entryLong: and(cmp("crossesAbove", ind("ema", "value", { length: P("fast") }), ind("ema", "value", { length: P("slow") })), cmp("gt", field("close"), ind("ema", "value", { length: P("trend") }))),
    exitLong: cmp("crossesBelow", ind("ema", "value", { length: P("fast") }), ind("ema", "value", { length: P("slow") })),
    stop: { kind: "percent", value: P("stopPct") },
    target: { kind: "percent", value: P("targetPct") },
  },
  {
    id: "rsi-pullback", name: "RSI pullback in an uptrend", version: 1, category: "RSI and Momentum", direction: "long", origin: "lib/algo-examples.ts (rsi-reversion)",
    description: "Buy when RSI falls below the oversold level while close is above the trend EMA; exit when RSI recovers, after a time limit, or at an ATR stop.",
    params: [param("rsiLen", "RSI length", 14, 2, 100), param("oversold", "Oversold", 30, 5, 50), param("exitLevel", "Exit RSI", 55, 30, 95), param("trend", "Trend EMA", 200, 10, 400), param("maxBars", "Time exit (bars)", 10, 1, 500), param("atrMult", "ATR stop ×", 2, 0.5, 10, false)],
    entryLong: and(cmp("lt", ind("rsi", "value", { length: P("rsiLen") }), { kind: "const", value: P("oversold") }), cmp("gt", field("close"), ind("ema", "value", { length: P("trend") }))),
    exitLong: cmp("gt", ind("rsi", "value", { length: P("rsiLen") }), { kind: "const", value: P("exitLevel") }),
    stop: { kind: "atr", mult: P("atrMult"), length: 14 },
    timeExitBars: P("maxBars"),
  },
  {
    id: "opening-range-breakout", name: "Opening range breakout (ORB)", version: 1, category: "Breakout", direction: "both", origin: "lib/algo-examples.ts (orb)", intradayOnly: true, squareOff: "15:15",
    description: "Intraday: buy a close above the opening-range high, or short a close below its low, with volume above its average; stop at the other side of the range; square off at 15:15 IST.",
    params: [param("minutes", "Range minutes", 15, 5, 120), param("volLen", "Volume average", 20, 2, 200)],
    entryLong: and(cmp("crossesAbove", field("close"), ind("session_range", "high", { minutes: P("minutes") })), cmp("gt", field("volume"), ind("vol_sma", "value", { length: P("volLen") }))),
    entryShort: and(cmp("crossesBelow", field("close"), ind("session_range", "low", { minutes: P("minutes") })), cmp("gt", field("volume"), ind("vol_sma", "value", { length: P("volLen") }))),
    stop: { kind: "level", long: { id: "session_range", output: "low", params: { minutes: P("minutes") } }, short: { id: "session_range", output: "high", params: { minutes: P("minutes") } } },
  },
  {
    id: "supertrend-trail", name: "Supertrend with trailing stop", version: 1, category: "Supertrend", direction: "both", origin: "lib/algo-examples.ts (supertrend)",
    description: "Go long when Supertrend turns up and short when it turns down, only while ADX shows a trend; the Supertrend line is the trailing stop.",
    params: [param("length", "ATR length", 10, 2, 100), param("mult", "Multiplier", 3, 0.5, 10, false), param("adxMin", "Minimum ADX", 20, 0, 60)],
    entryLong: and(cmp("crossesAbove", ind("supertrend", "dir", { length: P("length"), mult: P("mult") }), k(0)), cmp("gt", ind("adx", "adx", { length: 14 }), { kind: "const", value: P("adxMin") })),
    entryShort: and(cmp("crossesBelow", ind("supertrend", "dir", { length: P("length"), mult: P("mult") }), k(0)), cmp("gt", ind("adx", "adx", { length: 14 }), { kind: "const", value: P("adxMin") })),
    exitLong: cmp("crossesBelow", ind("supertrend", "dir", { length: P("length"), mult: P("mult") }), k(0)),
    exitShort: cmp("crossesAbove", ind("supertrend", "dir", { length: P("length"), mult: P("mult") }), k(0)),
    trail: { long: { id: "supertrend", output: "line", params: { length: P("length"), mult: P("mult") } }, short: { id: "supertrend", output: "line", params: { length: P("length"), mult: P("mult") } } },
  },
];

/** Registry: ported examples, the B.20 library and the B.69 advanced-study strategies. */
export const STRATEGIES: StrategySpec[] = [...PORTED, ...LIBRARY, ...STUDY_STRATEGIES];

export const STRATEGY_BY_ID: Record<string, StrategySpec> = Object.fromEntries(STRATEGIES.map((s) => [s.id, s]));
