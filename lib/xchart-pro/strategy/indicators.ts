/**
 * Indicator resolver for strategy rules (B.19). Each entry maps a rule operand `{ kind: "indicator", id, output, params }`
 * to a series computed by the shared TradestXPro TA engine (`lib/ta/indicators.ts`); no second implementation of any
 * indicator. Every output at index i depends only on bars 0..i (causal); warm-up values are NaN.
 */
import * as ta from "../../ta/indicators.ts";
import type { DataCapability } from "../contracts/market-data.ts";
import { FLOW_INDICATORS } from "./flow-indicators.ts";
import { STUDY_INDICATORS } from "./study-indicators.ts";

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


const nan = (n: number) => new Array<number>(n).fill(NaN);
const div = (a: number[], b: number[]) => a.map((x, i) => (b[i] !== 0 && Number.isFinite(b[i]) ? x / b[i] : NaN));
/** Rolling sum over n values (NaN until n values are available). */
function rollSum(x: number[], n: number) {
  const out = nan(x.length); let s = 0;
  for (let i = 0; i < x.length; i++) { s += x[i]; if (i >= n) s -= x[i - n]; if (i >= n - 1) out[i] = s; }
  return out;
}

/** Previous IST session high, low and close, today's session open and the opening gap in %. */
export function prevDay(b: StrategyBars) {
  const n = b.close.length, o = { high: nan(n), low: nan(n), close: nan(n), sessionOpen: nan(n), gapPct: nan(n) };
  let day = -1, hi = NaN, lo = NaN, cl = NaN, pH = NaN, pL = NaN, pC = NaN, so = NaN;
  for (let i = 0; i < n; i++) {
    const d = istDate(b.time[i]);
    if (d !== day) { if (day !== -1) { pH = hi; pL = lo; pC = cl; } day = d; hi = -Infinity; lo = Infinity; so = b.open[i]; }
    hi = Math.max(hi, b.high[i]); lo = Math.min(lo, b.low[i]); cl = b.close[i];
    o.high[i] = pH; o.low[i] = pL; o.close[i] = pC; o.sessionOpen[i] = so; o.gapPct[i] = Number.isFinite(pC) ? (so / pC - 1) * 100 : NaN;
  }
  return o;
}

/** Rolling least-squares line over n closes: fitted value at the last bar, slope in % of price per bar, and ±k residual SD. */
export function linreg(c: number[], n: number, k: number) {
  const N = c.length, value = nan(N), slope = nan(N), upper = nan(N), lower = nan(N);
  const mx = (n - 1) / 2, sxx = (n * (n * n - 1)) / 12;
  for (let i = n - 1; i < N; i++) {
    let my = 0; for (let j = 0; j < n; j++) my += c[i - n + 1 + j]; my /= n;
    let sxy = 0; for (let j = 0; j < n; j++) sxy += (j - mx) * (c[i - n + 1 + j] - my);
    const b1 = sxy / sxx, a = my - b1 * mx;
    let ss = 0; for (let j = 0; j < n; j++) { const r = c[i - n + 1 + j] - (a + b1 * j); ss += r * r; }
    const sd = Math.sqrt(ss / Math.max(1, n - 2));
    value[i] = a + b1 * (n - 1); slope[i] = (b1 / value[i]) * 100; upper[i] = value[i] + k * sd; lower[i] = value[i] - k * sd;
  }
  return { value, slope, upper, lower };
}

function aroon(h: number[], l: number[], n: number) {
  const N = h.length, up = nan(N), down = nan(N);
  for (let i = n; i < N; i++) {
    let hi = i, lo = i;
    for (let j = i - n; j <= i; j++) { if (h[j] >= h[hi]) hi = j; if (l[j] <= l[lo]) lo = j; }
    up[i] = (100 * (n - (i - hi))) / n; down[i] = (100 * (n - (i - lo))) / n;
  }
  return { up, down };
}

function heikinAshi(b: StrategyBars) {
  const n = b.close.length, open = nan(n), close = nan(n);
  for (let i = 0; i < n; i++) {
    close[i] = (b.open[i] + b.high[i] + b.low[i] + b.close[i]) / 4;
    open[i] = i === 0 ? (b.open[0] + b.close[0]) / 2 : (open[i - 1] + close[i - 1]) / 2;
  }
  return { open, close };
}

function streak(c: number[]) {
  const n = c.length, up = nan(n), down = nan(n);
  let u = 0, d = 0;
  for (let i = 1; i < n; i++) { u = c[i] > c[i - 1] ? u + 1 : 0; d = c[i] < c[i - 1] ? d + 1 : 0; up[i] = u; down[i] = d; }
  return { up, down };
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
    // ---- derived building blocks (B.20); each is computed from lib/ta primitives and is causal ----
    { id: "zscore", name: "Z-score of close vs its SMA", outputs: ["value"], params: [len(20)], needs: OHLCV, compute: (b, p) => { const m = ta.sma(b.close, p.length); return { value: div(b.close.map((x, i) => x - m[i]), ta.stdev(b.close, p.length)) }; } },
    { id: "ma_dev", name: "Close distance from its SMA (%)", outputs: ["value"], params: [len(20)], needs: OHLCV, compute: (b, p) => { const m = ta.sma(b.close, p.length); return { value: b.close.map((x, i) => (x / m[i] - 1) * 100) }; } },
    {
      id: "bb_stats", name: "Bollinger %B, bandwidth (%) and its lowest bandwidth", outputs: ["pctb", "width", "minWidth"], params: [len(20), num("mult", 2, 0.1, 10), num("lookback", 120, 5, 1000, true)], needs: OHLCV,
      compute: (b, p) => { const bb = ta.bollinger(b.close, p.length, p.mult); const width = bb.upper.map((u, i) => ((u - bb.lower[i]) / bb.mid[i]) * 100); return { pctb: div(b.close.map((x, i) => x - bb.lower[i]), bb.upper.map((u, i) => u - bb.lower[i])), width, minWidth: ta.lowest(width, p.lookback) }; },
    },
    { id: "bar_range", name: "Bar range (high − low) and its lowest over n bars", outputs: ["range", "lowest"], params: [len(7)], needs: OHLCV, compute: (b, p) => { const r = b.high.map((h, i) => h - b.low[i]); return { range: r, lowest: ta.lowest(r, p.length) }; } },
    { id: "close_extremes", name: "Highest and lowest close", outputs: ["highest", "lowest"], params: [len(20)], needs: OHLCV, compute: (b, p) => ({ highest: ta.highest(b.close, p.length), lowest: ta.lowest(b.close, p.length) }) },
    { id: "rel_volume", name: "Volume relative to its SMA", outputs: ["value"], params: [len(20)], needs: VOL, compute: (b, p) => ({ value: div(b.volume, ta.sma(b.volume, p.length)) }) },
    { id: "obv_sma", name: "On-balance volume and its SMA", outputs: ["obv", "sma"], params: [len(20)], needs: VOL, compute: (b, p) => { const o = ta.obv(b.close, b.volume); return { obv: o, sma: ta.sma(o, p.length) }; } },
    { id: "rsi_sma", name: "RSI and its SMA", outputs: ["rsi", "sma"], params: [len(14), num("smooth", 9, 1, 100, true)], needs: OHLCV, compute: (b, p) => { const r = ta.rsi(b.close, p.length); return { rsi: r, sma: ta.sma(r, p.smooth) }; } },
    {
      id: "stoch_rsi", name: "Stochastic RSI", outputs: ["k", "d"], params: [len(14), num("k", 3, 1, 50, true), num("d", 3, 1, 50, true)], needs: OHLCV,
      compute: (b, p) => { const r = ta.rsi(b.close, p.length), hi = ta.highest(r, p.length), lo = ta.lowest(r, p.length); const raw = r.map((x, i) => (hi[i] - lo[i] > 0 ? ((x - lo[i]) / (hi[i] - lo[i])) * 100 : 50)).map((x, i) => (Number.isFinite(hi[i]) ? x : NaN)); const k = ta.sma(raw, p.k); return { k, d: ta.sma(k, p.d) }; },
    },
    {
      id: "ichimoku", name: "Ichimoku (tenkan, kijun, cloud spans as plotted at each bar; no chikou)", outputs: ["tenkan", "kijun", "spanA", "spanB"], params: [num("conv", 9, 1, 100, true), num("base", 26, 2, 200, true), num("spanB", 52, 2, 400, true)], needs: OHLCV,
      compute: (b, p) => { const r = ta.ichimoku(b.high, b.low, p.conv, p.base, p.spanB, p.base); return { tenkan: r.tenkan, kijun: r.kijun, spanA: r.spanA, spanB: r.spanB }; },
    },
    {
      id: "chandelier", name: "Chandelier levels (highest high − k·ATR, lowest low + k·ATR)", outputs: ["long", "short"], params: [len(22), num("mult", 3, 0.5, 10)], needs: OHLCV,
      compute: (b, p) => { const a = ta.atr(b.high, b.low, b.close, p.length), hh = ta.highest(b.high, p.length), ll = ta.lowest(b.low, p.length); return { long: hh.map((x, i) => x - p.mult * a[i]), short: ll.map((x, i) => x + p.mult * a[i]) }; },
    },
    { id: "atr_band", name: "Previous close ± k·ATR", outputs: ["upper", "lower"], params: [len(14), num("mult", 1, 0.1, 10)], needs: OHLCV, compute: (b, p) => { const a = ta.atr(b.high, b.low, b.close, p.length); return { upper: b.close.map((_, i) => (i ? b.close[i - 1] + p.mult * a[i - 1] : NaN)), lower: b.close.map((_, i) => (i ? b.close[i - 1] - p.mult * a[i - 1] : NaN)) }; } },
    { id: "atr_ratio", name: "Short ATR / long ATR", outputs: ["value"], params: [num("fast", 5, 1, 100, true), num("slow", 50, 2, 500, true)], needs: OHLCV, compute: (b, p) => ({ value: div(ta.atr(b.high, b.low, b.close, p.fast), ta.atr(b.high, b.low, b.close, p.slow)) }) },
    { id: "linreg", name: "Rolling linear regression (value, slope %/bar, ±k residual SD)", outputs: ["value", "slope", "upper", "lower"], params: [len(50, 300), num("mult", 2, 0.1, 10)], needs: OHLCV, compute: (b, p) => linreg(b.close, p.length, p.mult) },
    {
      id: "trix", name: "TRIX (% change of triple EMA) and signal", outputs: ["trix", "signal"], params: [len(15), num("signal", 9, 1, 100, true)], needs: OHLCV,
      compute: (b, p) => { const e = ta.ema(ta.ema(ta.ema(b.close, p.length), p.length), p.length); const t = e.map((x, i) => (i && e[i - 1] ? (x / e[i - 1] - 1) * 100 : NaN)); return { trix: t, signal: ta.ema(t, p.signal) }; },
    },
    { id: "aroon", name: "Aroon up and down", outputs: ["up", "down"], params: [len(25)], needs: OHLCV, compute: (b, p) => aroon(b.high, b.low, p.length) },
    {
      id: "cmf", name: "Chaikin money flow", outputs: ["value"], params: [len(20)], needs: VOL,
      compute: (b, p) => { const mfv = b.close.map((c, i) => { const r = b.high[i] - b.low[i]; return r > 0 ? ((c - b.low[i] - (b.high[i] - c)) / r) * b.volume[i] : 0; }); return { value: div(rollSum(mfv, p.length), rollSum(b.volume, p.length)) }; },
    },
    { id: "heikin_ashi", name: "Heikin-Ashi open and close", outputs: ["open", "close"], params: [], needs: OHLCV, compute: (b) => heikinAshi(b) },
    { id: "streak", name: "Consecutive higher / lower closes", outputs: ["up", "down"], params: [], needs: OHLCV, compute: (b) => streak(b.close) },
    { id: "ibs", name: "Internal bar strength (close position in the bar range, 0–1)", outputs: ["value"], params: [], needs: OHLCV, compute: (b) => ({ value: b.close.map((c, i) => (b.high[i] > b.low[i] ? (c - b.low[i]) / (b.high[i] - b.low[i]) : 0.5)) }) },
    {
      id: "candle", name: "Candle geometry as fractions of the bar range", outputs: ["body", "lowerWick", "upperWick"], params: [], needs: OHLCV,
      compute: (b) => { const r = (i: number) => Math.max(b.high[i] - b.low[i], 1e-12); return { body: b.close.map((c, i) => Math.abs(c - b.open[i]) / r(i)), lowerWick: b.close.map((c, i) => (Math.min(c, b.open[i]) - b.low[i]) / r(i)), upperWick: b.close.map((c, i) => (b.high[i] - Math.max(c, b.open[i])) / r(i)) }; },
    },
    { id: "prev_day", name: "Previous IST session high, low, close; session open; gap %", outputs: ["high", "low", "close", "sessionOpen", "gapPct"], params: [], needs: OHLCV, intradayOnly: true, compute: (b) => prevDay(b) },
    {
      id: "vwap_bands", name: "Session VWAP ± k volume-weighted SD (IST sessions)", outputs: ["vwap", "upper", "lower"], params: [num("mult", 2, 0.1, 5)], needs: VOL, intradayOnly: true,
      compute: (b, p) => { const r = ta.vwapBands(b.close.map((c, i) => (b.high[i] + b.low[i] + c) / 3), b.volume, b.time, "session"); return { vwap: r.vwap, upper: r.vwap.map((v, i) => v + p.mult * r.sd[i]), lower: r.vwap.map((v, i) => v - p.mult * r.sd[i]) }; },
    },
    ...FLOW_INDICATORS,
    ...STUDY_INDICATORS,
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
