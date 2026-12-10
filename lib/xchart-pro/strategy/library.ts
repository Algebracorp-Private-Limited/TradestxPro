/**
 * Technical strategy library (B.20). Declarative specs on the B.19 engine; each entry has entry/exit logic that differs
 * from every other entry. Moving-average type swaps, parameter presets and long/short mirrors of one rule are not added
 * as separate strategies; `strategySignature` in tests enforces this (see XCHART_STRATEGY_LIBRARY.md).
 * Categories that need data the platform does not yet verify (order flow, liquidity, gamma, options, basis, OI history,
 * multi-timeframe series) are not included.
 */
import type { IndicatorRef, Num, ParamDef, StrategyCategory, StrategySpec, TCondition, TOperand } from "./spec.ts";

type Op = TOperand;
const P = (key: string) => ({ param: key });
const I = (id: string, output?: string, params?: Record<string, Num>, offset?: number): Op => ({ kind: "indicator", id, ...(output ? { output } : {}), ...(params ? { params } : {}), ...(offset ? { offset } : {}) });
const F = (f: "open" | "high" | "low" | "close" | "volume", offset?: number): Op => ({ kind: "field", field: f, ...(offset ? { offset } : {}) });
const K = (v: Num): Op => ({ kind: "const", value: v });
const c = (op: "gt" | "gte" | "lt" | "lte" | "crossesAbove" | "crossesBelow") => (a: Op, b: Op): TCondition => ({ op, left: a, right: b });
const gt = c("gt"), lt = c("lt"), gte = c("gte"), lte = c("lte"), xa = c("crossesAbove"), xb = c("crossesBelow");
const and = (...args: TCondition[]): TCondition => ({ op: "and", args });
const or = (...args: TCondition[]): TCondition => ({ op: "or", args });
const prm = (key: string, label: string, def: number, min: number, max: number, integer = true): ParamDef => ({ key, label, default: def, min, max, integer });
const ref = (id: string, output?: string, params?: Record<string, Num>): IndicatorRef => ({ id, ...(output ? { output } : {}), ...(params ? { params } : {}) });
const ema = (p: Num, off?: number) => I("ema", "value", { length: p }, off);
const sma = (p: Num, off?: number) => I("sma", "value", { length: p }, off);
const close = F("close");
const S = (id: string, name: string, category: StrategyCategory, description: string, rest: Omit<StrategySpec, "id" | "name" | "category" | "description" | "version" | "origin">): StrategySpec =>
  ({ id, name, category, description, version: 1, origin: "B.20 library", ...rest });
const TREND = prm("trend", "Trend SMA", 200, 20, 400);

export const LIBRARY: StrategySpec[] = [
  // ---------------- Moving Average ----------------
  S("ma-cross-reversal", "Moving-average crossover (always in the market)", "Moving Average", "Long when the fast EMA crosses above the slow EMA, short when it crosses below; each cross reverses the position.", {
    direction: "both", params: [prm("fast", "Fast EMA", 20, 2, 200), prm("slow", "Slow EMA", 50, 3, 400)],
    entryLong: xa(ema(P("fast")), ema(P("slow"))), entryShort: xb(ema(P("fast")), ema(P("slow"))),
  }),
  S("price-ma-cross", "Close crosses its moving average", "Moving Average", "Buy when the close crosses above the SMA; exit when it crosses back below.", {
    direction: "long", params: [prm("length", "SMA", 50, 5, 400)],
    entryLong: xa(close, sma(P("length"))), exitLong: xb(close, sma(P("length"))),
  }),
  S("triple-ma-alignment", "Triple moving-average alignment", "Moving Average", "Buy when fast > medium > slow EMA first holds; exit when the fast EMA falls below the medium.", {
    direction: "long", params: [prm("fast", "Fast EMA", 10, 2, 100), prm("mid", "Medium EMA", 30, 3, 200), prm("slow", "Slow EMA", 100, 5, 400)],
    entryLong: and(xa(ema(P("fast")), ema(P("mid"))), gt(ema(P("mid")), ema(P("slow")))), exitLong: lt(ema(P("fast")), ema(P("mid"))),
  }),
  S("ma-pullback", "Pullback to the moving average in an uptrend", "Moving Average", "In an uptrend (close above the trend SMA), buy when the low dips below the 20 EMA but the bar closes above it; exit on a close below the 50 EMA.", {
    direction: "long", params: [prm("ma", "Pullback EMA", 20, 5, 100), prm("exitMa", "Exit EMA", 50, 10, 200), TREND],
    entryLong: and(gt(close, sma(P("trend"))), lt(F("low"), ema(P("ma"))), gt(close, ema(P("ma")))), exitLong: lt(close, ema(P("exitMa"))),
  }),
  S("ma-slope-turn", "Moving-average slope turn", "Moving Average", "Buy when the EMA turns up (rises after falling); exit when it turns down.", {
    direction: "long", params: [prm("length", "EMA", 30, 3, 200)],
    entryLong: xa(ema(P("length")), ema(P("length"), 1)), exitLong: xb(ema(P("length")), ema(P("length"), 1)),
  }),
  S("ma-envelope-reversion", "Moving-average envelope reversion", "Mean Reversion", "Buy when the close is more than a set % below its SMA; exit when it returns to the SMA.", {
    direction: "long", params: [prm("length", "SMA", 20, 5, 200), prm("dev", "Entry distance % (negative)", -5, -30, -0.5, false)],
    entryLong: lt(I("ma_dev", "value", { length: P("length") }), K(P("dev"))), exitLong: gt(I("ma_dev", "value", { length: P("length") }), K(0)),
  }),
  // ---------------- Trend Following ----------------
  S("dmi-crossover", "DMI crossover with ADX filter", "Trend Following", "Long when +DI crosses above −DI and ADX is above the threshold; short on the opposite cross.", {
    direction: "both", params: [prm("length", "DMI length", 14, 2, 100), prm("adxMin", "Minimum ADX", 25, 0, 60)],
    entryLong: and(xa(I("adx", "pdi", { length: P("length") }), I("adx", "mdi", { length: P("length") })), gt(I("adx", "adx", { length: P("length") }), K(P("adxMin")))),
    entryShort: and(xb(I("adx", "pdi", { length: P("length") }), I("adx", "mdi", { length: P("length") })), gt(I("adx", "adx", { length: P("length") }), K(P("adxMin")))),
    exitLong: xb(I("adx", "pdi", { length: P("length") }), I("adx", "mdi", { length: P("length") })), exitShort: xa(I("adx", "pdi", { length: P("length") }), I("adx", "mdi", { length: P("length") })),
  }),
  S("ichimoku-tk-cross", "Ichimoku tenkan/kijun cross above the cloud", "Trend Following", "Buy when tenkan crosses above kijun while the close is above both cloud spans; exit when tenkan crosses back below kijun.", {
    direction: "long", params: [],
    entryLong: and(xa(I("ichimoku", "tenkan"), I("ichimoku", "kijun")), gt(close, I("ichimoku", "spanA")), gt(close, I("ichimoku", "spanB"))), exitLong: xb(I("ichimoku", "tenkan"), I("ichimoku", "kijun")),
  }),
  S("ichimoku-cloud-breakout", "Ichimoku cloud breakout", "Trend Following", "Buy when the close breaks above the cloud (above both spans after being below span B); exit on a close back below span B.", {
    direction: "long", params: [],
    entryLong: and(xa(close, I("ichimoku", "spanB")), gt(close, I("ichimoku", "spanA"))), exitLong: lt(close, I("ichimoku", "spanB")),
  }),
  S("psar-reversal", "Parabolic SAR stop-and-reverse", "Trend Following", "Long when the close crosses above the SAR, short when it crosses below; always in the market.", {
    direction: "both", params: [prm("step", "Step", 0.02, 0.005, 0.2, false), prm("max", "Maximum", 0.2, 0.05, 1, false)],
    entryLong: xa(close, I("psar", "value", { step: P("step"), max: P("max") })), entryShort: xb(close, I("psar", "value", { step: P("step"), max: P("max") })),
  }),
  S("aroon-trend", "Aroon trend start", "Trend Following", "Buy when Aroon up crosses above Aroon down and is above 70; exit when Aroon down crosses above Aroon up.", {
    direction: "long", params: [prm("length", "Aroon length", 25, 5, 200)],
    entryLong: and(xa(I("aroon", "up", { length: P("length") }), I("aroon", "down", { length: P("length") })), gt(I("aroon", "up", { length: P("length") }), K(70))),
    exitLong: xa(I("aroon", "down", { length: P("length") }), I("aroon", "up", { length: P("length") })),
  }),
  S("linreg-slope", "Regression slope turn", "Statistical", "Buy when the rolling regression slope turns positive; exit when it turns negative.", {
    direction: "long", params: [prm("length", "Regression bars", 50, 10, 300)],
    entryLong: xa(I("linreg", "slope", { length: P("length") }), K(0)), exitLong: xb(I("linreg", "slope", { length: P("length") }), K(0)),
  }),
  S("heikin-ashi-trend", "Heikin-Ashi colour change", "Trend Following", "Buy when the Heikin-Ashi candle turns green after a red one, with the close above the trend SMA; exit when it turns red.", {
    direction: "long", params: [TREND],
    entryLong: and(xa(I("heikin_ashi", "close"), I("heikin_ashi", "open")), gt(close, sma(P("trend")))), exitLong: xb(I("heikin_ashi", "close"), I("heikin_ashi", "open")),
  }),
  S("time-series-momentum", "Time-series momentum", "RSI and Momentum", "Buy when the n-bar rate of change turns positive; exit when it turns negative.", {
    direction: "long", params: [prm("length", "ROC bars", 60, 5, 400)],
    entryLong: xa(I("roc", "value", { length: P("length") }), K(0)), exitLong: xb(I("roc", "value", { length: P("length") }), K(0)),
  }),
  S("dual-horizon-momentum", "Dual-horizon momentum", "RSI and Momentum", "Buy when short- and long-horizon rate of change are both positive (the short one just turned); exit when the long one turns negative.", {
    direction: "long", params: [prm("short", "Short ROC", 20, 2, 100), prm("long", "Long ROC", 120, 20, 400)],
    entryLong: and(xa(I("roc", "value", { length: P("short") }), K(0)), gt(I("roc", "value", { length: P("long") }), K(0))), exitLong: lt(I("roc", "value", { length: P("long") }), K(0)),
  }),
  S("trix-signal", "TRIX signal cross", "RSI and Momentum", "Long when TRIX crosses above its signal line, short on the opposite cross.", {
    direction: "both", params: [prm("length", "TRIX length", 15, 2, 100), prm("signal", "Signal", 9, 1, 50)],
    entryLong: xa(I("trix", "trix", { length: P("length"), signal: P("signal") }), I("trix", "signal", { length: P("length"), signal: P("signal") })),
    entryShort: xb(I("trix", "trix", { length: P("length"), signal: P("signal") }), I("trix", "signal", { length: P("length"), signal: P("signal") })),
  }),
  // ---------------- Bollinger Bands ----------------
  S("bb-mean-reversion", "Bollinger lower-band reversion", "Bollinger Bands", "Buy a close below the lower band; exit when the close reaches the middle band.", {
    direction: "long", params: [prm("length", "Length", 20, 5, 200), prm("mult", "Width (SD)", 2, 1, 4, false)],
    entryLong: lt(close, I("bb", "lower", { length: P("length"), mult: P("mult") })), exitLong: gt(close, I("bb", "mid", { length: P("length"), mult: P("mult") })),
  }),
  S("bb-breakout", "Bollinger upper-band breakout", "Bollinger Bands", "Buy when the close crosses above the upper band; exit on a close below the middle band.", {
    direction: "long", params: [prm("length", "Length", 20, 5, 200), prm("mult", "Width (SD)", 2, 1, 4, false)],
    entryLong: xa(close, I("bb", "upper", { length: P("length"), mult: P("mult") })), exitLong: lt(close, I("bb", "mid", { length: P("length"), mult: P("mult") })),
  }),
  S("bb-squeeze-breakout", "Bollinger squeeze breakout", "Volatility", "After bandwidth reaches its lowest level of the lookback, buy a close above the upper band; ATR stop, exit below the middle band.", {
    direction: "long", params: [prm("length", "Length", 20, 5, 200), prm("lookback", "Squeeze lookback", 120, 20, 500), prm("atrMult", "ATR stop ×", 2, 0.5, 10, false)],
    entryLong: and(lte(I("bb_stats", "width", { length: P("length"), lookback: P("lookback") }, 3), I("bb_stats", "minWidth", { length: P("length"), lookback: P("lookback") }, 3)), xa(close, I("bb", "upper", { length: P("length") }))),
    exitLong: lt(close, I("bb", "mid", { length: P("length") })), stop: { kind: "atr", mult: P("atrMult"), length: 14 },
  }),
  S("bb-rsi-reversal", "Bollinger and RSI two-sided reversal", "Bollinger Bands", "Long below the lower band with RSI oversold, short above the upper band with RSI overbought; exit at the middle band.", {
    direction: "both", params: [prm("length", "Length", 20, 5, 200), prm("rsiLen", "RSI", 14, 2, 50)],
    entryLong: and(lt(close, I("bb", "lower", { length: P("length") })), lt(I("rsi", "value", { length: P("rsiLen") }), K(30))),
    entryShort: and(gt(close, I("bb", "upper", { length: P("length") })), gt(I("rsi", "value", { length: P("rsiLen") }), K(70))),
    exitLong: gt(close, I("bb", "mid", { length: P("length") })), exitShort: lt(close, I("bb", "mid", { length: P("length") })),
  }),
  S("bb-pctb-trend", "%B strength in an uptrend", "Bollinger Bands", "Buy when %B crosses above 0.8 with the close above the trend SMA; exit when %B falls below 0.2.", {
    direction: "long", params: [prm("length", "Length", 20, 5, 200), TREND],
    entryLong: and(xa(I("bb_stats", "pctb", { length: P("length") }), K(0.8)), gt(close, sma(P("trend")))), exitLong: lt(I("bb_stats", "pctb", { length: P("length") }), K(0.2)),
  }),
  // ---------------- MACD ----------------
  S("macd-signal-cross", "MACD signal-line crossover", "MACD", "Long when MACD crosses above its signal line, short when it crosses below.", {
    direction: "both", params: [prm("fast", "Fast", 12, 2, 100), prm("slow", "Slow", 26, 3, 200), prm("signal", "Signal", 9, 1, 50)],
    entryLong: xa(I("macd", "macd", { fast: P("fast"), slow: P("slow"), signal: P("signal") }), I("macd", "signal", { fast: P("fast"), slow: P("slow"), signal: P("signal") })),
    entryShort: xb(I("macd", "macd", { fast: P("fast"), slow: P("slow"), signal: P("signal") }), I("macd", "signal", { fast: P("fast"), slow: P("slow"), signal: P("signal") })),
  }),
  S("macd-zero-cross", "MACD zero-line cross", "MACD", "Buy when MACD crosses above zero; exit when it crosses below.", {
    direction: "long", params: [prm("fast", "Fast", 12, 2, 100), prm("slow", "Slow", 26, 3, 200)],
    entryLong: xa(I("macd", "macd", { fast: P("fast"), slow: P("slow") }), K(0)), exitLong: xb(I("macd", "macd", { fast: P("fast"), slow: P("slow") }), K(0)),
  }),
  S("macd-histogram-turn", "MACD histogram turn below zero", "MACD", "Buy when a negative histogram starts rising; exit when the histogram starts falling.", {
    direction: "long", params: [],
    entryLong: and(lt(I("macd", "hist"), K(0)), xa(I("macd", "hist"), I("macd", "hist", undefined, 1))), exitLong: xb(I("macd", "hist"), I("macd", "hist", undefined, 1)),
  }),
  S("macd-trend-pullback", "MACD cross below zero in an uptrend", "MACD", "In an uptrend, buy a MACD/signal cross that happens below the zero line; exit when MACD crosses back below its signal.", {
    direction: "long", params: [TREND],
    entryLong: and(xa(I("macd", "macd"), I("macd", "signal")), lt(I("macd", "macd"), K(0)), gt(close, sma(P("trend")))), exitLong: xb(I("macd", "macd"), I("macd", "signal")),
  }),
  // ---------------- RSI and Momentum ----------------
  S("rsi-band-reversal", "RSI overbought/oversold reversal", "RSI and Momentum", "Long when RSI crosses back above 30, short when it crosses back below 70; exit at RSI 50.", {
    direction: "both", params: [prm("length", "RSI", 14, 2, 100), prm("os", "Oversold", 30, 5, 45), prm("ob", "Overbought", 70, 55, 95)],
    entryLong: xa(I("rsi", "value", { length: P("length") }), K(P("os"))), entryShort: xb(I("rsi", "value", { length: P("length") }), K(P("ob"))),
    exitLong: gt(I("rsi", "value", { length: P("length") }), K(50)), exitShort: lt(I("rsi", "value", { length: P("length") }), K(50)),
  }),
  S("rsi-midline", "RSI 50 momentum", "RSI and Momentum", "Buy when RSI crosses above 50; exit when it crosses below.", {
    direction: "long", params: [prm("length", "RSI", 14, 2, 100)],
    entryLong: xa(I("rsi", "value", { length: P("length") }), K(50)), exitLong: xb(I("rsi", "value", { length: P("length") }), K(50)),
  }),
  S("short-rsi-reversion", "Short-period RSI reversion", "Mean Reversion", "In an uptrend, buy when 2-period RSI is below 10; exit when the close rises above the 5-bar SMA.", {
    direction: "long", params: [prm("length", "RSI", 2, 2, 10), prm("level", "Entry RSI", 10, 1, 40), TREND],
    entryLong: and(lt(I("rsi", "value", { length: P("length") }), K(P("level"))), gt(close, sma(P("trend")))), exitLong: gt(close, sma(5)),
  }),
  S("rsi-signal-cross", "RSI crosses its average", "RSI and Momentum", "Buy when RSI crosses above its moving average while below 50; exit when it crosses back below.", {
    direction: "long", params: [prm("length", "RSI", 14, 2, 100), prm("smooth", "RSI average", 9, 2, 50)],
    entryLong: and(xa(I("rsi_sma", "rsi", { length: P("length"), smooth: P("smooth") }), I("rsi_sma", "sma", { length: P("length"), smooth: P("smooth") })), lt(I("rsi_sma", "rsi", { length: P("length"), smooth: P("smooth") }), K(50))),
    exitLong: xb(I("rsi_sma", "rsi", { length: P("length"), smooth: P("smooth") }), I("rsi_sma", "sma", { length: P("length"), smooth: P("smooth") })),
  }),
  S("stochastic-cross", "Stochastic %K/%D cross in extremes", "RSI and Momentum", "Buy when %K crosses above %D below 20; exit when %K crosses below %D above 80.", {
    direction: "long", params: [prm("k", "%K", 14, 2, 100)],
    entryLong: and(xa(I("stoch", "k", { k: P("k") }), I("stoch", "d", { k: P("k") })), lt(I("stoch", "d", { k: P("k") }), K(20))),
    exitLong: and(xb(I("stoch", "k", { k: P("k") }), I("stoch", "d", { k: P("k") })), gt(I("stoch", "d", { k: P("k") }), K(80))),
  }),
  S("stoch-rsi-cycle", "Stochastic RSI cycle", "RSI and Momentum", "Buy when Stochastic RSI %K rises through 20; exit when it falls through 80.", {
    direction: "long", params: [prm("length", "RSI/stoch length", 14, 3, 100)],
    entryLong: xa(I("stoch_rsi", "k", { length: P("length") }), K(20)), exitLong: xb(I("stoch_rsi", "k", { length: P("length") }), K(80)),
  }),
  S("cci-reversal", "CCI extreme reversal", "RSI and Momentum", "Buy when CCI rises back above −100; exit when it reaches +100 or falls back below −100.", {
    direction: "long", params: [prm("length", "CCI", 20, 5, 200)],
    entryLong: xa(I("cci", "value", { length: P("length") }), K(-100)), exitLong: or(gt(I("cci", "value", { length: P("length") }), K(100)), xb(I("cci", "value", { length: P("length") }), K(-100))),
  }),
  S("cci-trend", "CCI trend entry", "RSI and Momentum", "Buy when CCI crosses above +100; exit when it falls below zero.", {
    direction: "long", params: [prm("length", "CCI", 20, 5, 200)],
    entryLong: xa(I("cci", "value", { length: P("length") }), K(100)), exitLong: lt(I("cci", "value", { length: P("length") }), K(0)),
  }),
  S("williams-r-reversal", "Williams %R reversal", "RSI and Momentum", "Buy when %R rises back above −80; exit when it rises above −20.", {
    direction: "long", params: [prm("length", "%R length", 14, 2, 100)],
    entryLong: xa(I("willr", "value", { length: P("length") }), K(-80)), exitLong: gt(I("willr", "value", { length: P("length") }), K(-20)),
  }),
  // ---------------- Supertrend ----------------
  S("supertrend-rsi-pullback", "Supertrend pullback entry", "Supertrend", "While Supertrend is up, buy when RSI rises back above 40 after a dip; exit when Supertrend turns down.", {
    direction: "long", params: [prm("length", "ATR length", 10, 2, 100), prm("mult", "Multiplier", 3, 0.5, 10, false)],
    entryLong: and(gt(I("supertrend", "dir", { length: P("length"), mult: P("mult") }), K(0)), xa(I("rsi", "value", { length: 14 }), K(40))),
    exitLong: lt(I("supertrend", "dir", { length: P("length"), mult: P("mult") }), K(0)),
  }),
  // ---------------- Channels, Keltner, Donchian ----------------
  S("donchian-breakout", "Donchian channel breakout", "Donchian", "Long on a close above the prior n-bar high, short below the prior n-bar low; exit on the opposite shorter channel.", {
    direction: "both", params: [prm("entry", "Entry channel", 20, 5, 200), prm("exit", "Exit channel", 10, 2, 100)],
    entryLong: gt(close, I("donchian", "upper", { length: P("entry") }, 1)), entryShort: lt(close, I("donchian", "lower", { length: P("entry") }, 1)),
    exitLong: lt(close, I("donchian", "lower", { length: P("exit") }, 1)), exitShort: gt(close, I("donchian", "upper", { length: P("exit") }, 1)),
  }),
  S("keltner-breakout", "Keltner channel breakout", "Keltner", "Buy when the close crosses above the upper Keltner band; exit below the middle line.", {
    direction: "long", params: [prm("length", "Length", 20, 5, 200), prm("mult", "ATR ×", 2, 0.5, 5, false)],
    entryLong: xa(close, I("keltner", "upper", { length: P("length"), mult: P("mult") })), exitLong: lt(close, I("keltner", "mid", { length: P("length"), mult: P("mult") })),
  }),
  S("bb-keltner-squeeze", "Bollinger-inside-Keltner squeeze release", "Volatility", "Buy when the Bollinger upper band moves back outside the Keltner upper band (squeeze release) with the close above the middle; exit below the middle.", {
    direction: "long", params: [prm("length", "Length", 20, 5, 200)],
    entryLong: and(xa(I("bb", "upper", { length: P("length") }), I("keltner", "upper", { length: P("length"), mult: 1.5 })), gt(close, I("bb", "mid", { length: P("length") }))),
    exitLong: lt(close, I("bb", "mid", { length: P("length") })),
  }),
  S("price-channel-chandelier", "Price-channel breakout with chandelier trail", "Channels", "Buy a close above the highest close of the prior n bars; trail with the chandelier level.", {
    direction: "long", params: [prm("length", "Breakout bars", 55, 10, 300), prm("mult", "Chandelier ATR ×", 3, 1, 8, false)],
    entryLong: gt(close, I("close_extremes", "highest", { length: P("length") }, 1)), trail: { long: ref("chandelier", "long", { mult: P("mult") }) },
  }),
  S("linreg-channel-reversion", "Regression channel reversion", "Statistical", "Buy a close below the lower regression band; exit when the close returns to the regression line.", {
    direction: "long", params: [prm("length", "Regression bars", 50, 10, 300), prm("mult", "Band (residual SD)", 2, 1, 4, false)],
    entryLong: lt(close, I("linreg", "lower", { length: P("length"), mult: P("mult") })), exitLong: gt(close, I("linreg", "value", { length: P("length"), mult: P("mult") })),
  }),
  // ---------------- Breakout ----------------
  S("inside-bar-breakout", "Inside-bar breakout", "Breakout", "After an inside bar, buy a close above its high; stop at the two-bar low, target 2R, time exit after 10 bars.", {
    direction: "long", params: [prm("target", "Target (R)", 2, 0.5, 10, false)],
    entryLong: and(lt(F("high", 1), F("high", 2)), gt(F("low", 1), F("low", 2)), gt(close, F("high", 1))),
    stop: { kind: "level", long: ref("lowest_low", "value", { length: 2 }) }, target: { kind: "rMultiple", value: P("target") }, timeExitBars: 10,
  }),
  S("nr7-breakout", "Narrowest-range breakout (NR7)", "Breakout", "After the narrowest bar of the last 7, buy a close above its high; stop at its low; exit after 5 bars.", {
    direction: "long", params: [prm("length", "NR length", 7, 4, 20), prm("hold", "Hold bars", 5, 1, 50)],
    entryLong: and(lte(I("bar_range", "range", { length: P("length") }, 1), I("bar_range", "lowest", { length: P("length") }, 1)), gt(close, F("high", 1))),
    stop: { kind: "level", long: ref("lowest_low", "value", { length: 2 }) }, timeExitBars: P("hold"),
  }),
  S("volume-confirmed-high", "New high on expanded volume", "Breakout", "Buy when the close crosses above the prior n-bar high with volume at least 1.5× its average; exit on a close below the 20 SMA.", {
    direction: "long", params: [prm("length", "High lookback", 50, 10, 300), prm("exitMa", "Exit SMA", 20, 5, 100)],
    entryLong: and(xa(close, I("highest_high", "value", { length: P("length") }, 1)), gt(I("rel_volume", "value", { length: 20 }), K(1.5))), exitLong: lt(close, sma(P("exitMa"))),
  }),
  S("atr-volatility-breakout", "ATR volatility breakout", "Volatility", "Buy when the close exceeds the previous close by more than k × ATR; exit after a fixed number of bars.", {
    direction: "long", params: [prm("mult", "ATR ×", 1, 0.3, 5, false), prm("hold", "Hold bars", 5, 1, 50)],
    entryLong: gt(close, I("atr_band", "upper", { mult: P("mult") })), timeExitBars: P("hold"),
  }),
  S("volatility-contraction-breakout", "Volatility contraction breakout", "Volatility", "When short ATR is below 70% of long ATR, buy a close above the prior 10-bar high; chandelier trail.", {
    direction: "long", params: [prm("ratio", "Short/long ATR below", 0.7, 0.3, 1, false)],
    entryLong: and(lt(I("atr_ratio", "value", undefined, 1), K(P("ratio"))), gt(close, I("highest_high", "value", { length: 10 }, 1))), trail: { long: ref("chandelier", "long") },
  }),
  S("outside-bar-reversal", "Outside-bar bullish reversal", "Candlestick", "Buy when a bar takes out the prior high and low and closes above the prior high, below the trend SMA (a reversal attempt); stop at its low, target 2R.", {
    direction: "long", params: [prm("trend", "Trend SMA", 50, 10, 400)],
    entryLong: and(gt(F("high"), F("high", 1)), lt(F("low"), F("low", 1)), gt(close, F("high", 1)), lt(close, sma(P("trend")))),
    stop: { kind: "level", long: ref("lowest_low", "value", { length: 1 }) }, target: { kind: "rMultiple", value: 2 },
  }),
  // ---------------- Mean Reversion ----------------
  S("zscore-reversion", "Z-score reversion", "Mean Reversion", "Long when the close is 2 SD below its mean, short when 2 SD above; exit when the z-score crosses zero.", {
    direction: "both", params: [prm("length", "Window", 20, 5, 200)],
    entryLong: lt(I("zscore", "value", { length: P("length") }), K(-2)), entryShort: gt(I("zscore", "value", { length: P("length") }), K(2)),
    exitLong: gt(I("zscore", "value", { length: P("length") }), K(0)), exitShort: lt(I("zscore", "value", { length: P("length") }), K(0)),
  }),
  S("consecutive-down-closes", "Consecutive down closes in an uptrend", "Mean Reversion", "In an uptrend, buy after n consecutive lower closes; exit on a close above the prior bar's high.", {
    direction: "long", params: [prm("n", "Down closes", 3, 2, 10), TREND],
    entryLong: and(gte(I("streak", "down"), K(P("n"))), gt(close, sma(P("trend")))), exitLong: gt(close, F("high", 1)),
  }),
  S("ibs-reversion", "Internal bar strength reversion", "Mean Reversion", "In an uptrend, buy a close in the bottom 20% of the bar's range; exit on a close in the top 20%.", {
    direction: "long", params: [TREND],
    entryLong: and(lt(I("ibs"), K(0.2)), gt(close, sma(P("trend")))), exitLong: gt(I("ibs"), K(0.8)),
  }),
  // ---------------- Volatility ----------------
  S("chandelier-trend", "Chandelier trend reversal", "Volatility", "Buy when the close rises above the short-side chandelier level (lowest low + k·ATR); trail with the long-side chandelier.", {
    direction: "long", params: [prm("mult", "ATR ×", 3, 1, 8, false)],
    entryLong: xa(close, I("chandelier", "short", { mult: P("mult") })), trail: { long: ref("chandelier", "long", { mult: P("mult") }) },
  }),
  // ---------------- Volume ----------------
  S("obv-trend", "On-balance volume trend", "Volume", "Buy when OBV crosses above its average with the close above the 50 SMA; exit when OBV crosses below.", {
    direction: "long", params: [prm("length", "OBV average", 20, 5, 200)],
    entryLong: and(xa(I("obv_sma", "obv", { length: P("length") }), I("obv_sma", "sma", { length: P("length") })), gt(close, sma(50))), exitLong: xb(I("obv_sma", "obv", { length: P("length") }), I("obv_sma", "sma", { length: P("length") })),
  }),
  S("cmf-flow", "Chaikin money-flow regime", "Volume", "Buy when money flow turns positive above +0.05; exit when it falls below −0.05.", {
    direction: "long", params: [prm("length", "CMF", 20, 5, 100)],
    entryLong: xa(I("cmf", "value", { length: P("length") }), K(0.05)), exitLong: lt(I("cmf", "value", { length: P("length") }), K(-0.05)),
  }),
  S("mfi-reversal", "Money flow index reversal", "Volume", "Buy when MFI rises back above 20; exit when it rises above 80.", {
    direction: "long", params: [prm("length", "MFI", 14, 2, 100)],
    entryLong: xa(I("mfi", "value", { length: P("length") }), K(20)), exitLong: gt(I("mfi", "value", { length: P("length") }), K(80)),
  }),
  S("volume-climax-reversal", "Volume climax reversal", "Volume", "In an uptrend, buy a bar with at least 2.5× average volume that closes in its upper half after a down close; stop at its low, exit after 5 bars.", {
    direction: "long", params: [TREND],
    entryLong: and(gt(I("rel_volume", "value", { length: 20 }), K(2.5)), gt(I("ibs"), K(0.5)), lt(F("close", 1), F("close", 2)), gt(close, sma(P("trend")))),
    stop: { kind: "level", long: ref("lowest_low", "value", { length: 1 }) }, timeExitBars: 5,
  }),
  // ---------------- Candlestick (geometry rules) ----------------
  S("engulfing-oversold", "Bullish engulfing when oversold", "Candlestick", "Buy a bullish engulfing bar (up bar whose body covers the prior down bar's body) with RSI below 40; stop at the two-bar low, target 2R.", {
    direction: "long", params: [],
    entryLong: and(lt(F("close", 1), F("open", 1)), gt(close, F("open")), gt(close, F("open", 1)), lt(F("open"), F("close", 1)), lt(I("rsi", "value", { length: 14 }), K(40))),
    stop: { kind: "level", long: ref("lowest_low", "value", { length: 2 }) }, target: { kind: "rMultiple", value: 2 },
  }),
  S("hammer-support", "Long lower wick at the lows", "Candlestick", "Buy a bar whose lower wick is over 60% of its range and body under 30%, at a 20-bar low area (close below the 20 SMA); stop at its low, exit after 5 bars.", {
    direction: "long", params: [],
    entryLong: and(gt(I("candle", "lowerWick"), K(0.6)), lt(I("candle", "body"), K(0.3)), lte(F("low"), I("lowest_low", "value", { length: 20 })), lt(close, sma(20))),
    stop: { kind: "level", long: ref("lowest_low", "value", { length: 1 }) }, timeExitBars: 5,
  }),
  S("three-up-closes", "Three rising closes continuation", "Candlestick", "In an uptrend, buy after three consecutive higher closes; exit on a close below the prior bar's low.", {
    direction: "long", params: [prm("trend", "Trend SMA", 50, 10, 400)],
    entryLong: and(gte(I("streak", "up"), K(3)), gt(close, sma(P("trend")))), exitLong: lt(close, F("low", 1)),
  }),
  // ---------------- Intraday ----------------
  S("vwap-cross-intraday", "VWAP cross (intraday)", "Intraday", "Long when the close crosses above session VWAP, short when it crosses below; square off at 15:15 IST.", {
    direction: "both", params: [], intradayOnly: true, squareOff: "15:15",
    entryLong: xa(close, I("vwap")), entryShort: xb(close, I("vwap")),
  }),
  S("vwap-band-reversion", "VWAP band reversion (intraday)", "Intraday", "Long below the lower VWAP band, short above the upper band; exit at VWAP; square off at 15:15 IST.", {
    direction: "both", params: [prm("mult", "Band (SD)", 2, 0.5, 4, false)], intradayOnly: true, squareOff: "15:15",
    entryLong: lt(close, I("vwap_bands", "lower", { mult: P("mult") })), entryShort: gt(close, I("vwap_bands", "upper", { mult: P("mult") })),
    exitLong: gt(close, I("vwap_bands", "vwap", { mult: P("mult") })), exitShort: lt(close, I("vwap_bands", "vwap", { mult: P("mult") })),
  }),
  S("prev-day-breakout", "Previous-day high/low breakout (intraday)", "Intraday", "Long on a close above the previous session high, short below its low; 0.5% stop; square off at 15:15 IST.", {
    direction: "both", params: [prm("stopPct", "Stop %", 0.5, 0.1, 5, false)], intradayOnly: true, squareOff: "15:15",
    entryLong: xa(close, I("prev_day", "high")), entryShort: xb(close, I("prev_day", "low")), stop: { kind: "percent", value: P("stopPct") },
  }),
  S("gap-fade", "Opening-gap fade (intraday)", "Intraday", "After a gap of more than 1%, fade it when price crosses back through the session open; exit at the previous close; square off at 15:15 IST.", {
    direction: "both", params: [prm("gap", "Gap up %", 1, 0.2, 5, false), prm("gapDown", "Gap down % (negative)", -1, -5, -0.2, false)], intradayOnly: true, squareOff: "15:15",
    entryShort: and(gt(I("prev_day", "gapPct"), K(P("gap"))), xb(close, I("prev_day", "sessionOpen"))),
    entryLong: and(lt(I("prev_day", "gapPct"), K(P("gapDown"))), xa(close, I("prev_day", "sessionOpen"))),
    exitShort: lt(close, I("prev_day", "close")), exitLong: gt(close, I("prev_day", "close")),
  }),
  S("gap-and-go", "Gap-and-go (intraday)", "Intraday", "After a gap up of more than 1%, buy when price makes a new session high above the 15-minute range with the close above VWAP; stop at the range low; square off at 15:15 IST.", {
    direction: "long", params: [prm("gap", "Gap %", 1, 0.2, 5, false)], intradayOnly: true, squareOff: "15:15",
    entryLong: and(gt(I("prev_day", "gapPct"), K(P("gap"))), xa(close, I("session_range", "high", { minutes: 15 })), gt(close, I("vwap"))),
    stop: { kind: "level", long: ref("session_range", "low", { minutes: 15 }) },
  }),
];
