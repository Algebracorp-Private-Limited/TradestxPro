/**
 * Universal indicator signal registry (S.01; corrective work for B.03, B.19 and B.20).
 *
 * Every signal rule is a typed, declarative record: a fixed template (`kind`) applied to the outputs of an existing
 * chart indicator (`lib/ta/chart-catalog.ts`). Signals are computed from the same indicator calculation the chart
 * draws, so hiding the indicator pane never changes them, and no indicator is implemented a second time. There is no
 * code field: templates are interpreted by the fixed evaluator in `evaluate.ts`, so no user- or AI-supplied code runs.
 *
 * Indicators that are not directional (volatility magnitude, risk statistics, level sets, ...) get no rule; each is
 * classified with the reason in `NON_DIRECTIONAL`. Rules that are mathematically equivalent to another rule say so
 * (`equivalentTo`) and are not counted as separate methods; filtered variants (`filters`) are not separate
 * calculations either.
 */
import { CHART_INDICATOR_BY_ID, CHART_INDICATOR_INFO, CHART_INDICATORS } from "../../ta/chart-catalog.ts";
import type { DataCapability } from "../contracts/market-data.ts";

export const SIGNAL_REGISTRY_VERSION = 1;

/** Fixed templates. Output names refer to the source indicator's outputs. */
export type SignalTemplate =
  /** Close crosses above (bullish) / below (bearish) an indicator line. */
  | { kind: "price-cross"; line: string }
  /** Output `a` crosses above / below output `b`. */
  | { kind: "line-cross"; a: string; b: string }
  /** Output `a` crosses above / below zero (or `level`). */
  | { kind: "zero-cross"; a: string; level?: number }
  /** Bounded oscillator leaves its oversold zone upward (bullish) or its overbought zone downward (bearish). */
  | { kind: "level-exit"; a: string; lower: number; upper: number }
  /** Close returns inside the band: crosses back above the lower band (bullish) or below the upper band (bearish). */
  | { kind: "band-reentry"; upper: string; lower: string }
  /** Close breaks out of the band of the previous bar: above the upper (bullish) or below the lower (bearish). */
  | { kind: "band-breakout"; upper: string; lower: string }
  /** Trend side changes: the bullish output becomes defined after the bearish one (Supertrend-style split lines). */
  | { kind: "side-flip"; up: string; down: string }
  /** A direction output changes sign (+1 / −1). */
  | { kind: "dir-flip"; dir: string }
  /** Close crosses above the short stop (bullish) or below the long stop (bearish). */
  | { kind: "stop-cross"; long: string; short: string }
  /** Histogram turns: below zero and rising after falling (bullish); above zero and falling after rising (bearish). */
  | { kind: "hist-turn"; a: string }
  /** An output crosses its own simple moving average of `length` bars. */
  | { kind: "self-ma-cross"; a: string; length: number }
  /** The same indicator at a fast and a slow `lengthKey` value: fast crosses slow. */
  | { kind: "fast-slow"; lengthKey: string; fast: number; slow: number; output: string }
  /** Close crosses above the top of the cloud (bullish) / below its bottom (bearish). */
  | { kind: "cloud-break"; a: string; b: string }
  /**
   * Regular divergence between price and output `a`: two confirmed swing lows with a lower low in price and a higher
   * low in the indicator (bullish), or two swing highs with a higher high in price and a lower high in the indicator
   * (bearish). A swing is confirmed `pivot` bars after it, and the signal is dated at that confirmation bar.
   */
  | { kind: "divergence"; a: string; pivot: number; maxGap: number };

/** Optional confirmation filters. A filtered rule reuses its base template; the filter only removes signals. */
export type SignalFilters = {
  /** Buy only when close is above its EMA(n); sell only when below. */
  trendEma?: number;
  /** Signal bar volume at least `mult` × SMA(volume, length). */
  volume?: { mult: number; length: number };
  /** The same template's state on completed higher-timeframe bars of `factor` chart bars agrees with the signal. */
  mtf?: { factor: number };
  /** The rule's gate output must be at or above `min` (e.g. ADX for DMI crossovers). */
  gate?: { output: string; min: number };
};

export type SignalRule = {
  id: string;
  indicator: string;
  name: string;
  template: SignalTemplate;
  filters?: SignalFilters;
  /** Parameter overrides for the source indicator; unset keys use the chart indicator's own settings. */
  params?: Record<string, number>;
  needs: DataCapability[];
  bullish: string;
  bearish: string;
  confirmation: string;
  invalidation?: string;
  timing: "bar-close";
  timeframes: "all" | "intraday";
  methodology: string;
  /** Rule that produces exactly the same signals (not counted as a separate method). */
  equivalentTo?: string;
  /** Group of rules reading the same underlying information (used by consensus to avoid double counting). */
  family: string;
  version: number;
  tests: string[];
};

const T = "tests/xchart-pro-signal-registry.test.ts";
const CONF = "Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.";

/** Volume-based indicators: the chart catalogue's own requirement, plus native ones whose formula reads volume. */
const VOLUME_EXTRA = new Set(["evwma", "vfi", "twiggs", "vzo"]);
export const needsVolume = (id: string) => VOLUME_EXTRA.has(id) || (CHART_INDICATOR_INFO[id]?.requires ?? []).some((r) => /volume/i.test(r));

type Spec = Omit<SignalRule, "needs" | "timing" | "timeframes" | "version" | "tests" | "confirmation" | "family"> & Partial<Pick<SignalRule, "confirmation" | "family" | "needs" | "timeframes">>;
const rule = (s: Spec): SignalRule => {
  const def = CHART_INDICATOR_BY_ID[s.indicator];
  if (!def) throw new Error(`signal rule ${s.id}: unknown indicator ${s.indicator}`);
  const vol = needsVolume(s.indicator) || !!s.filters?.volume;
  return {
    needs: s.needs ?? (vol ? ["ohlcv", "volume"] : ["ohlcv"]),
    timing: "bar-close",
    timeframes: s.timeframes ?? "all",
    confirmation: s.confirmation ?? CONF,
    family: s.family ?? s.indicator,
    version: 1,
    tests: [T],
    ...s,
  };
};

// ------------------------------------------------------------------------------------------- templates by family
const priceCross = (indicator: string, line: string, label: string, family = "moving-average"): SignalRule =>
  rule({
    id: `${indicator}.price_cross`, indicator, name: `Close crosses ${label}`, template: { kind: "price-cross", line }, family,
    bullish: `Close crosses above the ${label}.`, bearish: `Close crosses below the ${label}.`,
    invalidation: `A close back on the other side of the ${label}.`,
    methodology: `Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's ${label} settings.`,
  });

const fastSlow = (indicator: string, label: string, fast: number, slow: number, output: string, lengthKey = "length"): SignalRule =>
  rule({
    id: `${indicator}.fast_slow_cross`, indicator, name: `${label} ${fast}/${slow} crossover`, template: { kind: "fast-slow", lengthKey, fast, slow, output }, family: "moving-average",
    bullish: `${label}(${fast}) crosses above ${label}(${slow}).`, bearish: `${label}(${fast}) crosses below ${label}(${slow}).`,
    methodology: `The indicator is computed twice with ${lengthKey} = ${fast} and ${slow} (other settings from the chart); a crossover of the two lines is the signal.`,
  });

const levelExit = (indicator: string, a: string, lower: number, upper: number, label: string, family = "oscillator"): SignalRule =>
  rule({
    id: `${indicator}.level_exit`, indicator, name: `${label} leaves ${lower}/${upper}`, template: { kind: "level-exit", a, lower, upper }, family,
    bullish: `${label} crosses back above ${lower} (leaves the oversold zone).`, bearish: `${label} crosses back below ${upper} (leaves the overbought zone).`,
    invalidation: `${label} returns into the zone it left.`,
    methodology: `Bullish when value[t] > ${lower} and value[t−1] ≤ ${lower}; bearish when value[t] < ${upper} and value[t−1] ≥ ${upper}. Levels are configurable.`,
  });

const lineCross = (indicator: string, a: string, b: string, label: string, family?: string): SignalRule =>
  rule({
    id: `${indicator}.line_cross`, indicator, name: `${label} crossover`, template: { kind: "line-cross", a, b }, family: family ?? indicator,
    bullish: `${a} crosses above ${b}.`, bearish: `${a} crosses below ${b}.`,
    methodology: `Bullish when ${a}[t] > ${b}[t] and ${a}[t−1] ≤ ${b}[t−1]; bearish in reverse.`,
  });

const zeroCross = (indicator: string, a: string, label: string, family?: string, level = 0): SignalRule =>
  rule({
    id: `${indicator}.zero_cross`, indicator, name: `${label} crosses ${level}`, template: { kind: "zero-cross", a, level }, family: family ?? indicator,
    bullish: `${label} crosses above ${level}.`, bearish: `${label} crosses below ${level}.`,
    methodology: `Bullish when ${a}[t] > ${level} and ${a}[t−1] ≤ ${level}; bearish in reverse.`,
  });

const stopCross = (indicator: string, label: string): SignalRule =>
  rule({
    id: `${indicator}.stop_cross`, indicator, name: `${label} flip`, template: { kind: "stop-cross", long: "long", short: "short" }, family: "trailing-stop",
    bullish: `Close crosses above the short-side ${label} level.`, bearish: `Close crosses below the long-side ${label} level (a long exit, not a short entry).`,
    methodology: `Bullish when close[t] > short[t] and close[t−1] ≤ short[t−1]; bearish when close[t] < long[t] and close[t−1] ≥ long[t−1].`,
  });

const dirFlip = (indicator: string, dir: string, label: string): SignalRule =>
  rule({
    id: `${indicator}.dir_flip`, indicator, name: `${label} direction flip`, template: { kind: "dir-flip", dir }, family: "trailing-stop",
    bullish: `${label} direction turns up.`, bearish: `${label} direction turns down.`,
    methodology: `Bullish when dir[t] > 0 and dir[t−1] < 0; bearish when dir[t] < 0 and dir[t−1] > 0.`,
  });

const bands = (indicator: string, label: string, breakout = true, reentry = true, upper = "upper", lower = "lower"): SignalRule[] => [
  ...(reentry ? [rule({
    id: `${indicator}.band_reentry`, indicator, name: `${label} re-entry`, template: { kind: "band-reentry", upper, lower }, family: `${indicator}-reversion`,
    bullish: `Close crosses back above the lower ${label} band.`, bearish: `Close crosses back below the upper ${label} band.`,
    methodology: "Mean-reversion reading: bullish when close[t] > lower[t] and close[t−1] ≤ lower[t−1]; bearish when close[t] < upper[t] and close[t−1] ≥ upper[t−1].",
  })] : []),
  ...(breakout ? [rule({
    id: `${indicator}.band_breakout`, indicator, name: `${label} breakout`, template: { kind: "band-breakout", upper, lower }, family: `${indicator}-breakout`,
    bullish: `Close breaks above the previous bar's upper ${label} band.`, bearish: `Close breaks below the previous bar's lower ${label} band.`,
    methodology: "Breakout reading against the previous bar's band (so a band that includes the current bar cannot hide the break): bullish when close[t] > upper[t−1] and close[t−1] ≤ upper[t−2].",
  })] : []),
];

// ------------------------------------------------------------------------------------------- MACD (B.03 of the addendum)
const MACD_BASE = "Uses the chart's MACD settings (defaults fast EMA 12, slow EMA 26, signal 9; all configurable).";
export const MACD_RULES: SignalRule[] = [
  rule({ ...lineCross("macd", "macd", "signal", "MACD signal-line"), id: "macd.signal_cross", methodology: `MACD line crosses its signal line. ${MACD_BASE}` }),
  rule({ ...zeroCross("macd", "macd", "MACD line"), id: "macd.zero_cross", methodology: `MACD line crosses zero (fast EMA crosses slow EMA). ${MACD_BASE}` }),
  rule({
    ...zeroCross("macd", "hist", "MACD histogram"), id: "macd.hist_sign", name: "MACD histogram sign reversal", equivalentTo: "macd.signal_cross",
    methodology: `Histogram = MACD − signal, so its sign reversal happens on exactly the same bar as the signal-line crossover. Listed because it is requested; not counted as a separate method. ${MACD_BASE}`,
  }),
  rule({
    id: "macd.hist_turn", indicator: "macd", name: "MACD histogram momentum reversal", template: { kind: "hist-turn", a: "hist" }, family: "macd",
    bullish: "Histogram is below zero and rises after falling.", bearish: "Histogram is above zero and falls after rising.",
    methodology: `Bullish when h[t] < 0, h[t] > h[t−1] and h[t−1] ≤ h[t−2]; bearish in reverse. Earlier and noisier than the crossover. ${MACD_BASE}`,
  }),
  rule({
    id: "macd.divergence", indicator: "macd", name: "MACD divergence", template: { kind: "divergence", a: "macd", pivot: 3, maxGap: 60 }, family: "macd",
    bullish: "Price makes a lower swing low while the MACD line makes a higher low.", bearish: "Price makes a higher swing high while the MACD line makes a lower high.",
    confirmation: "Dated at the bar that confirms the second swing (3 bars after it), never at the swing itself.",
    methodology: `Swing lows/highs are bars whose low/high is the extreme of the 3 bars on each side; the two most recent confirmed swings within 60 bars are compared with the MACD line at those bars. ${MACD_BASE}`,
  }),
  rule({ ...lineCross("macd", "macd", "signal", "Trend-filtered MACD"), id: "macd.signal_cross_trend", name: "Trend-filtered MACD crossover", filters: { trendEma: 200 }, methodology: `Signal-line crossover kept only with the trend: buys while close > EMA(200), sells while close < EMA(200). ${MACD_BASE}` }),
  rule({ ...lineCross("macd", "macd", "signal", "Volume-confirmed MACD"), id: "macd.signal_cross_volume", name: "Volume-confirmed MACD crossover", filters: { volume: { mult: 1.5, length: 20 } }, needs: ["ohlcv", "volume"], methodology: `Signal-line crossover kept only when the signal bar's volume is at least 1.5 × its 20-bar average. Unavailable without volume. ${MACD_BASE}` }),
  rule({ ...lineCross("macd", "macd", "signal", "Multi-timeframe MACD"), id: "macd.signal_cross_mtf", name: "Multi-timeframe MACD confirmation", filters: { mtf: { factor: 5 } }, methodology: `Signal-line crossover kept only when, on the last completed higher-timeframe bar (5 chart bars), MACD is on the same side of its signal line. ${MACD_BASE}` }),
];

// ------------------------------------------------------------------------------------------- the rest of the library
/** Moving averages and their output key. */
const MA_LINE: Record<string, string> = {
  sma: "sma", ema: "ema", wma: "wma", hma: "hma", dema: "dema", tema: "tema", kama: "kama", vwma: "vwma", alma: "alma", t3: "t3", trima: "trima",
  zlema: "zlema", smma: "smma", frama: "frama", mcginley: "md", vidya: "vidya", evwma: "evwma", linreg: "lr",
};
export const SIGNAL_RULES: SignalRule[] = [
  // Moving averages: close vs the line, and fast/slow crossovers of the same average.
  ...Object.entries(MA_LINE).map(([id, line]) => priceCross(id, line, CHART_INDICATOR_BY_ID[id].name)),
  fastSlow("sma", "SMA", 50, 200, "sma"),
  fastSlow("ema", "EMA", 9, 21, "ema"),
  fastSlow("wma", "WMA", 10, 30, "wma"),
  fastSlow("hma", "HMA", 9, 21, "hma"),
  fastSlow("dema", "DEMA", 10, 30, "dema"),
  fastSlow("tema", "TEMA", 10, 30, "tema"),
  priceCross("vwap", "vwap", "VWAP", "vwap"),
  priceCross("avwap", "avwap", "anchored VWAP", "vwap"),
  // Trend and trailing stops.
  rule({
    id: "supertrend.flip", indicator: "supertrend", name: "Supertrend flip", template: { kind: "side-flip", up: "up", down: "down" }, family: "trailing-stop",
    bullish: "Supertrend turns from the bearish line (above price) to the bullish line (below price).", bearish: "Supertrend turns from bullish to bearish.",
    methodology: "Bullish when the bullish line is defined on bar t and the bearish line on bar t−1; bearish in reverse.",
  }),
  rule({ ...priceCross("psar", "sar", "Parabolic SAR", "trailing-stop"), id: "psar.flip", name: "Parabolic SAR flip", methodology: "Close moves to the other side of the SAR dot: bullish when close[t] > SAR[t] and close[t−1] ≤ SAR[t−1]." }),
  stopCross("chandelier", "Chandelier Exit"),
  stopCross("ckstop", "Chande Kroll stop"),
  rule({ ...dirFlip("volstop", "dir", "Volatility stop (ATR trailing)") }),
  dirFlip("hilo", "dir", "Gann HiLo activator"),
  rule({
    id: "ichimoku.tk_cross", indicator: "ichimoku", name: "Ichimoku Tenkan/Kijun cross", template: { kind: "line-cross", a: "tenkan", b: "kijun" }, family: "ichimoku",
    bullish: "Tenkan crosses above Kijun.", bearish: "Tenkan crosses below Kijun.", methodology: "Conversion line crosses the base line, using the chart's Ichimoku settings.",
  }),
  rule({
    id: "ichimoku.cloud_break", indicator: "ichimoku", name: "Ichimoku cloud breakout", template: { kind: "cloud-break", a: "spanA", b: "spanB" }, family: "ichimoku",
    bullish: "Close crosses above the top of the cloud.", bearish: "Close crosses below the bottom of the cloud.",
    methodology: "The cloud at bar t is the span values plotted at t (computed from bars up to t − displacement, so no future data). Bullish when close[t] > max(A, B)[t] and close[t−1] ≤ max(A, B)[t−1].",
  }),
  rule({ ...lineCross("adx", "pdi", "mdi", "DMI"), id: "adx.dmi_cross", name: "DMI crossover with ADX ≥ 20", filters: { gate: { output: "adx", min: 20 } }, family: "adx", methodology: "+DI crosses −DI while ADX is at least 20 (a trending market); crossovers in a flat market are dropped." }),
  lineCross("vortex", "plus", "minus", "Vortex VI+/VI−"),
  lineCross("aroon", "up", "down", "Aroon up/down"),
  zeroCross("aroonosc", "osc", "Aroon oscillator", "aroon"),
  // Bands and channels.
  ...bands("bb", "Bollinger"),
  ...bands("keltner", "Keltner"),
  ...bands("donchian", "Donchian", true, false),
  ...bands("envelopes", "envelope"),
  ...bands("pricechannel", "price channel", true, false),
  // Oscillators.
  levelExit("rsi", "rsi", 30, 70, "RSI"),
  rule({ ...levelExit("rsi", "rsi", 30, 70, "RSI"), id: "rsi.divergence", name: "RSI divergence", template: { kind: "divergence", a: "rsi", pivot: 3, maxGap: 60 }, bullish: "Lower swing low in price with a higher RSI low.", bearish: "Higher swing high in price with a lower RSI high.", confirmation: "Dated at the bar that confirms the second swing (3 bars after it).", methodology: "Regular divergence of confirmed swings (3 bars each side) within 60 bars, comparing the RSI at the two swing bars.", invalidation: undefined }),
  rule({ ...zeroCross("rsi", "rsi", "RSI", "oscillator", 50), id: "rsi.midline", name: "RSI crosses 50" }),
  levelExit("stoch", "k", 20, 80, "Stochastic %K"),
  rule({ ...lineCross("stoch", "k", "d", "Stochastic %K/%D", "oscillator") }),
  levelExit("stochrsi", "k", 20, 80, "Stochastic RSI %K"),
  rule({ ...lineCross("stochrsi", "k", "d", "Stochastic RSI %K/%D", "oscillator") }),
  levelExit("mfi", "mfi", 20, 80, "MFI", "volume-oscillator"),
  levelExit("willr", "wr", -80, -20, "Williams %R"),
  levelExit("cci", "cci", -100, 100, "CCI"),
  levelExit("uo", "uo", 30, 70, "Ultimate oscillator"),
  levelExit("cmo", "cmo", -50, 50, "Chande momentum oscillator"),
  levelExit("stc", "stc", 25, 75, "Schaff trend cycle"),
  levelExit("crsi", "crsi", 10, 90, "Connors RSI"),
  levelExit("demarker", "dem", 0.3, 0.7, "DeMarker"),
  levelExit("imi", "imi", 30, 70, "Intraday momentum index"),
  levelExit("laguerrersi", "lrsi", 20, 80, "Laguerre RSI"),
  levelExit("dymoi", "dymoi", 30, 70, "Dynamic momentum index"),
  levelExit("dss", "dss", 20, 80, "Double smoothed stochastic"),
  levelExit("smi", "smi", -40, 40, "Stochastic momentum index"),
  levelExit("ebsw", "wave", -0.9, 0.9, "Even better sinewave"),
  levelExit("bbpb", "pb", 0, 1, "Bollinger %B", "bb-reversion"),
  levelExit("zscore", "z", -2, 2, "Z-score", "mean-reversion"),
  levelExit("vzo", "vzo", -40, 40, "Volume zone oscillator", "volume-oscillator"),
  levelExit("pzo", "pzo", -40, 40, "Price zone oscillator"),
  zeroCross("roc", "roc", "Rate of change", "momentum"),
  zeroCross("mom", "mom", "Momentum", "momentum"),
  zeroCross("ao", "ao", "Awesome oscillator", "momentum"),
  rule({ id: "ao.saucer", indicator: "ao", name: "Awesome oscillator histogram turn", template: { kind: "hist-turn", a: "ao" }, family: "momentum", bullish: "AO below zero and rising after falling.", bearish: "AO above zero and falling after rising.", methodology: "Bullish when ao[t] < 0, ao[t] > ao[t−1] and ao[t−1] ≤ ao[t−2]; bearish in reverse (a simplified saucer)." }),
  zeroCross("ac", "ac", "Accelerator oscillator", "momentum"),
  zeroCross("trix", "trix", "TRIX", "momentum"),
  lineCross("tsi", "tsi", "signal", "TSI/signal"),
  lineCross("rvgi", "rvi", "signal", "RVGI/signal"),
  lineCross("kst", "kst", "signal", "KST/signal"),
  lineCross("pmo", "pmo", "signal", "PMO/signal"),
  lineCross("ppo", "ppo", "signal", "PPO/signal", "macd"),
  lineCross("fisher", "fisher", "trigger", "Fisher transform/trigger"),
  lineCross("cybercycle", "cycle", "trigger", "Cyber cycle/trigger"),
  rule({ ...lineCross("itrend", "trigger", "it", "Instantaneous trendline trigger"), methodology: "The trigger (2·IT − IT[2], a leading line) crosses above the trendline for bullish and below for bearish." }),
  zeroCross("coppock", "cc", "Coppock curve", "momentum"),
  zeroCross("cfo", "cfo", "Chande forecast oscillator", "momentum"),
  zeroCross("dti", "dti", "Directional trend index", "momentum"),
  zeroCross("qstick", "qstick", "Qstick", "momentum"),
  zeroCross("lrslope", "slope", "Linear-regression slope", "momentum"),
  zeroCross("pfe", "pfe", "Polarized fractal efficiency", "momentum"),
  rule({
    ...zeroCross("tdi", "dir", "Trend detection index direction", "momentum"), name: "TDI direction crosses 0 while trending", filters: { gate: { output: "tdi", min: 0 } },
    methodology: "The TDI line measures trend strength (positive when trending), not direction; its signed direction output (sum of n-bar momentum) crossing zero is the signal, kept only while TDI is at least 0.",
  }),
  // Volume.
  rule({ id: "obv.ma_cross", indicator: "obv", name: "OBV crosses its 20-bar average", template: { kind: "self-ma-cross", a: "obv", length: 20 }, family: "volume-flow", bullish: "OBV crosses above its 20-bar SMA.", bearish: "OBV crosses below its 20-bar SMA.", methodology: "The OBV line crosses its own 20-bar simple moving average (accumulation / distribution turn)." }),
  rule({ id: "adl.ma_cross", indicator: "adl", name: "A/D line crosses its 20-bar average", template: { kind: "self-ma-cross", a: "adl", length: 20 }, family: "volume-flow", bullish: "A/D line crosses above its 20-bar SMA.", bearish: "A/D line crosses below its 20-bar SMA.", methodology: "The accumulation/distribution line crosses its own 20-bar simple moving average." }),
  zeroCross("cmf", "cmf", "Chaikin money flow", "volume-flow"),
  zeroCross("chaikinosc", "co", "Chaikin oscillator", "volume-flow"),
  zeroCross("fi", "fi", "Force index", "volume-flow"),
  zeroCross("eom", "eom", "Ease of movement", "volume-flow"),
  zeroCross("vfi", "vfi", "Volume flow indicator", "volume-flow"),
  zeroCross("twiggs", "tmf", "Twiggs money flow", "volume-flow"),
  lineCross("kvo", "kvo", "signal", "Klinger/signal", "volume-flow"),
  lineCross("pvo", "pvo", "signal", "PVO/signal", "volume-flow"),
  ...MACD_RULES,
];

export const SIGNAL_RULE_BY_ID: Readonly<Record<string, SignalRule>> = Object.fromEntries(SIGNAL_RULES.map((r) => [r.id, r]));
export const rulesForIndicator = (id: string) => SIGNAL_RULES.filter((r) => r.indicator === id);

/** Why an indicator has no directional rule. Every chart indicator is either covered by a rule or listed here. */
export const NON_DIRECTIONAL_REASONS = {
  volatility: "Measures the size of moves, not their direction",
  statistic: "Statistical or risk measure of returns; no documented buy/sell reading",
  levels: "A set of price levels; drawn by Auto Draw rather than turned into signals",
  "volume-magnitude": "Measures volume or participation, not direction",
  "trend-strength": "Measures trend strength or choppiness without direction",
  "price-transform": "Transforms the price series itself (another chart type)",
  structure: "Swing or structure points; used by pattern detection",
  cycle: "Cycle or noise filter output without a validated directional rule",
  "stop-level": "Stop placed from the current bar's own range, so price cannot cross it on its bar; no flip rule without a ratchet",
} as const;
export type NonDirectionalReason = keyof typeof NON_DIRECTIONAL_REASONS;

export const NON_DIRECTIONAL: Readonly<Record<string, NonDirectionalReason>> = {
  atr: "volatility", natr: "volatility", hv: "volatility", parkinson: "volatility", garmanklass: "volatility", rogerssatchell: "volatility", yangzhang: "volatility",
  stddev: "volatility", bbw: "volatility", chaikinvol: "volatility", rvol: "volatility", massindex: "volatility", ulcer: "volatility", squeeze: "volatility", thermometer: "volatility",
  projbands: "volatility", accbands: "volatility", lrchannel: "volatility", gapo: "volatility",
  volume: "volume-magnitude", volosc: "volume-magnitude", vroc: "volume-magnitude", pvt: "volume-magnitude", nvi: "volume-magnitude", pvi: "volume-magnitude", volratio: "volume-magnitude",
  bwmfi: "volume-magnitude", vpci: "volume-magnitude", udvr: "volume-magnitude", williamsad: "volume-magnitude", asi: "volume-magnitude", elderray: "volume-magnitude", bop: "volume-magnitude",
  chop: "trend-strength", vhf: "trend-strength", er: "trend-strength", ravi: "trend-strength", tii: "trend-strength", fdi: "trend-strength", rwi: "trend-strength", trendscore: "trend-strength", hurst: "trend-strength",
  r2: "statistic", stderr: "statistic", variance: "statistic", median: "statistic", percentile: "statistic", skew: "statistic", kurtosis: "statistic", maxdd: "statistic", sharpe: "statistic",
  sortino: "statistic", autocorr: "statistic", meandev: "statistic", spearman: "statistic", entropy: "statistic", varratio: "statistic", calmar: "statistic", omega: "statistic", cv: "statistic",
  hvar: "statistic", hes: "statistic", martin: "statistic", tailratio: "statistic", gainpain: "statistic", halflife: "statistic", painindex: "statistic", mad: "statistic", kratio: "statistic",
  ddduration: "statistic", lrintercept: "statistic", disparity: "statistic", pgo: "statistic", psy: "statistic", cog: "statistic",
  pivots: "levels", fibpivots: "levels", camarilla: "levels", woodie: "levels", demark: "levels", cpr: "levels", prevhl: "levels", highesthigh: "levels", lowestlow: "levels",
  openingrange: "levels", fibretrace: "levels", vprofile: "levels", gaps: "levels",
  fractals: "structure", swings: "structure", zigzag: "structure", tdsetup: "structure",
  heikinashi: "price-transform", safezone: "stop-level",
  supersmoother: "cycle", roofing: "cycle", decycler: "cycle", laguerre: "cycle", swma: "cycle", ultsmoother: "cycle", gaussian: "cycle", butterworth: "cycle", bandpass: "cycle",
  reflex: "cycle", trendflex: "cycle", ttf: "cycle", dpo: "cycle",
};

/** Indicator ids that have at least one rule. */
export const SIGNAL_INDICATORS = [...new Set(SIGNAL_RULES.map((r) => r.indicator))];

/** Inventory row for every chart indicator (the generated inventory document reads this). */
export function signalInventory() {
  return CHART_INDICATORS.map((d) => {
    const rules = rulesForIndicator(d.id);
    return { id: d.id, name: d.name, rules: rules.map((r) => r.id), nonDirectional: rules.length ? null : (NON_DIRECTIONAL[d.id] ?? null) };
  });
}

/** A filtered rule whose template also exists unfiltered on the same indicator (a variant, not a new method). */
export const isFilteredVariant = (r: SignalRule) =>
  !!r.filters && SIGNAL_RULES.some((x) => x !== r && !x.filters && x.indicator === r.indicator && JSON.stringify(x.template) === JSON.stringify(r.template));

/** Distinct signal methods: rules minus declared equivalents and minus filtered variants of an unfiltered rule. */
export function distinctMethodCount(): number {
  return SIGNAL_RULES.filter((r) => !r.equivalentTo && !isFilteredVariant(r)).length;
}
