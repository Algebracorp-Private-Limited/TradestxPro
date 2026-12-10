/**
 * Indicator resolver for strategy rules (B.19). Each entry maps a rule operand `{ kind: "indicator", id, output, params }`
 * to a series computed by the shared TradestXPro TA engine (`lib/ta/indicators.ts`); no second implementation of any
 * indicator. Every output at index i depends only on bars 0..i (causal); warm-up values are NaN.
 */
import * as ta from "../../ta/indicators.ts";
import type { DataCapability } from "../contracts/market-data.ts";

export type StrategyBars = { time: number[]; open: number[]; high: number[]; low: number[]; close: number[]; volume: number[] };
export type IndicatorParamDef = { key: string; default: number; min: number; max: number; integer: boolean };
export type StrategyIndicator = {
  id: string;
  name: string;
  outputs: string[];
  params: IndicatorParamDef[];
  needs: DataCapability[];
  /** True when the indicator is only defined on intraday bars (session-based). */
  intradayOnly?: boolean;
  compute(b: StrategyBars, p: Record<string, number>): Record<string, number[]>;
};

const len = (def: number, max = 500): IndicatorParamDef => ({ key: "length", default: def, min: 1, max, integer: true });
const num = (key: string, def: number, min: number, max: number, integer = false): IndicatorParamDef => ({ key, default: def, min, max, integer });
const OHLCV: DataCapability[] = ["ohlcv"];
const VOL: DataCapability[] = ["ohlcv", "volume"];

/** IST minutes since midnight and IST date for a UTC-seconds timestamp. */
export const istMinutes = (t: number) => Math.floor(((t + 19800) % 86400) / 60);
export const istDate = (t: number) => Math.floor((t + 19800) / 86400);
const SESSION_OPEN = 9 * 60 + 15;

/**
 * Opening range of each IST session: high and low of the bars that start before 09:15 + `minutes`. The value is published
 * from the bar that completes the range (its start plus the previous bar spacing reaches the range end) and held for the
 * rest of the session; before that it is NaN. Uses only bars up to i.
 */
export function sessionRange(b: StrategyBars, minutes: number) {
  const n = b.close.length, high = new Array<number>(n).fill(NaN), low = new Array<number>(n).fill(NaN);
  let day = -1, hi = -Infinity, lo = Infinity, done = false;
  const end = SESSION_OPEN + minutes;
  for (let i = 0; i < n; i++) {
    const d = istDate(b.time[i]), m = istMinutes(b.time[i]);
    if (d !== day) { day = d; hi = -Infinity; lo = Infinity; done = false; }
    const step = i > 0 && istDate(b.time[i - 1]) === d ? (b.time[i] - b.time[i - 1]) / 60 : NaN;
    if (!done && m >= SESSION_OPEN && m < end) {
      hi = Math.max(hi, b.high[i]); lo = Math.min(lo, b.low[i]);
      if (Number.isFinite(step) && m + step >= end) done = true;
    } else if (!done && m >= end && Number.isFinite(hi)) done = true;
    if (done && Number.isFinite(hi)) { high[i] = hi; low[i] = lo; }
  }
  return { high, low };
}

export const STRATEGY_INDICATORS: Record<string, StrategyIndicator> = Object.fromEntries(
  ([
    { id: "sma", name: "Simple moving average of close", outputs: ["value"], params: [len(20)], needs: OHLCV, compute: (b, p) => ({ value: ta.sma(b.close, p.length) }) },
    { id: "ema", name: "Exponential moving average of close", outputs: ["value"], params: [len(20)], needs: OHLCV, compute: (b, p) => ({ value: ta.ema(b.close, p.length) }) },
    { id: "wma", name: "Weighted moving average of close", outputs: ["value"], params: [len(20)], needs: OHLCV, compute: (b, p) => ({ value: ta.wma(b.close, p.length) }) },
    { id: "hma", name: "Hull moving average of close", outputs: ["value"], params: [len(20)], needs: OHLCV, compute: (b, p) => ({ value: ta.hma(b.close, p.length) }) },
    { id: "vol_sma", name: "Simple moving average of volume", outputs: ["value"], params: [len(20)], needs: VOL, compute: (b, p) => ({ value: ta.sma(b.volume, p.length) }) },
    { id: "rsi", name: "Relative strength index", outputs: ["value"], params: [len(14)], needs: OHLCV, compute: (b, p) => ({ value: ta.rsi(b.close, p.length) }) },
    { id: "roc", name: "Rate of change (%)", outputs: ["value"], params: [len(10)], needs: OHLCV, compute: (b, p) => ({ value: ta.roc(b.close, p.length) }) },
    {
      id: "macd", name: "MACD", outputs: ["macd", "signal", "hist"], params: [num("fast", 12, 1, 200, true), num("slow", 26, 2, 400, true), num("signal", 9, 1, 100, true)], needs: OHLCV,
      compute: (b, p) => ta.macd(b.close, p.fast, p.slow, p.signal),
    },
    { id: "bb", name: "Bollinger Bands", outputs: ["upper", "mid", "lower"], params: [len(20), num("mult", 2, 0.1, 10)], needs: OHLCV, compute: (b, p) => ta.bollinger(b.close, p.length, p.mult) },
    { id: "atr", name: "Average true range", outputs: ["value"], params: [len(14)], needs: OHLCV, compute: (b, p) => ({ value: ta.atr(b.high, b.low, b.close, p.length) }) },
    {
      id: "adx", name: "Average directional index", outputs: ["adx", "pdi", "mdi"], params: [len(14)], needs: OHLCV,
      compute: (b, p) => { const r = ta.adx(b.high, b.low, b.close, p.length); return { adx: r.adx, pdi: r.plusDI, mdi: r.minusDI }; },
    },
    {
      id: "supertrend", name: "Supertrend (line and direction ±1)", outputs: ["line", "dir"], params: [len(10), num("mult", 3, 0.1, 20)], needs: OHLCV,
      compute: (b, p) => ta.supertrend(b.high, b.low, b.close, p.length, p.mult),
    },
    { id: "stoch", name: "Stochastic oscillator", outputs: ["k", "d"], params: [num("k", 14, 1, 200, true), num("smooth", 3, 1, 50, true), num("d", 3, 1, 50, true)], needs: OHLCV, compute: (b, p) => ta.stochastic(b.high, b.low, b.close, p.k, p.smooth, p.d) },
    { id: "cci", name: "Commodity channel index", outputs: ["value"], params: [len(20)], needs: OHLCV, compute: (b, p) => ({ value: ta.cci(b.high, b.low, b.close, p.length) }) },
    { id: "mfi", name: "Money flow index", outputs: ["value"], params: [len(14)], needs: VOL, compute: (b, p) => ({ value: ta.mfi(b.high, b.low, b.close, b.volume, p.length) }) },
    { id: "willr", name: "Williams %R", outputs: ["value"], params: [len(14)], needs: OHLCV, compute: (b, p) => ({ value: ta.williamsR(b.high, b.low, b.close, p.length) }) },
    { id: "keltner", name: "Keltner channel", outputs: ["upper", "mid", "lower"], params: [len(20), num("mult", 2, 0.1, 10), num("atr", 10, 1, 200, true)], needs: OHLCV, compute: (b, p) => ta.keltner(b.high, b.low, b.close, p.length, p.mult, p.atr) },
    { id: "donchian", name: "Donchian channel (includes the current bar; use offset 1 for breakouts)", outputs: ["upper", "mid", "lower"], params: [len(20)], needs: OHLCV, compute: (b, p) => ta.donchian(b.high, b.low, p.length) },
    { id: "highest_high", name: "Highest high", outputs: ["value"], params: [len(20)], needs: OHLCV, compute: (b, p) => ({ value: ta.highest(b.high, p.length) }) },
    { id: "lowest_low", name: "Lowest low", outputs: ["value"], params: [len(20)], needs: OHLCV, compute: (b, p) => ({ value: ta.lowest(b.low, p.length) }) },
    { id: "obv", name: "On-balance volume", outputs: ["value"], params: [], needs: VOL, compute: (b) => ({ value: ta.obv(b.close, b.volume) }) },
    { id: "psar", name: "Parabolic SAR", outputs: ["value"], params: [num("step", 0.02, 0.001, 0.5), num("max", 0.2, 0.01, 1)], needs: OHLCV, compute: (b, p) => ({ value: ta.psar(b.high, b.low, p.step, p.max) }) },
    { id: "vwap", name: "Session VWAP (IST sessions)", outputs: ["value"], params: [], needs: VOL, intradayOnly: true, compute: (b) => ({ value: ta.vwap(b.high, b.low, b.close, b.volume, b.time) }) },
    { id: "session_range", name: "Opening range from 09:15 IST", outputs: ["high", "low"], params: [num("minutes", 15, 1, 375, true)], needs: OHLCV, intradayOnly: true, compute: (b, p) => sessionRange(b, p.minutes) },
  ] satisfies StrategyIndicator[]).map((d) => [d.id, d]),
);

/** Parameters with defaults filled in and bounds enforced; returns an error string for invalid values. */
export function indicatorParams(id: string, given: Record<string, number> | undefined): Record<string, number> | string {
  const def = STRATEGY_INDICATORS[id];
  if (!def) return `unknown indicator ${id}`;
  const out: Record<string, number> = {};
  for (const k of Object.keys(given ?? {})) if (!def.params.some((p) => p.key === k)) return `${id}: unknown parameter ${k}`;
  for (const p of def.params) {
    const v = given?.[p.key] ?? p.default;
    if (!Number.isFinite(v) || v < p.min || v > p.max || (p.integer && !Number.isInteger(v))) return `${id}.${p.key} must be ${p.integer ? "an integer " : ""}in [${p.min}, ${p.max}]`;
    out[p.key] = v;
  }
  return out;
}
