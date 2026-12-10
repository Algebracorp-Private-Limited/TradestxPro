# XChart PRO — Technical Strategy Library (B.20)

## 1. Counts

| | Count |
|---|---|
| Registry strategies (`lib/xchart-pro/strategy/registry.ts`) | **66** = 4 ported in B.19 + 62 new in B.20 (`library.ts`) |
| Distinct technical strategies on the platform | **67** = 66 registry strategies + the equity setup engine (`lib/intelligence/equity/setup.ts`) |
| Previous count (B.19) | 5 |
| Programme target | ~230 |
| Remaining to target | ~163 |

**Counting rule.** A strategy counts only if its entry and exit logic differs from every other strategy's. The following do not count as separate strategies:

* parameter presets (for example EMA 9/21 vs 20/50);
* moving-average type swaps (SMA, EMA, WMA and HMA are treated as one family);
* colour or display variants;
* the long and short mirrors of one rule (a two-sided strategy counts once).

`tests/xchart-pro-strategy-library.test.ts` enforces this rule. It computes a logic signature for each strategy and rejects duplicates, both for the strategy as a whole and for each side separately. In the signature:

* numbers and parameters are erased;
* moving-average types are merged;
* exits are reduced to their kinds.

A mutation test checks that the signature catches a moving-average swap, a preset and a one-sided copy.

Strategies built on different indicators (for example a Bollinger vs a Keltner breakout, or a MACD vs a TRIX cross) are counted separately, because their signals differ.

**Not included.** Some categories need data the platform does not yet verify, so they have no strategies yet:

| Category | Data needed | Package |
|---|---|---|
| Open Interest | OI history | B.24 |
| Futures and Basis | Basis and rollover series | B.24 |
| Options Technical | Verified chain and Greeks | B.28 / B.42 |
| Order Flow | Classified trades | B.34 |
| Liquidity | Depth | B.40 |
| Gamma Exposure | Verified chain | B.42 |
| Multi-timeframe | Higher-timeframe series in the engine | B.22 |
| Chart Pattern | Rules on detector output | B.22 |

These categories make up most of the remaining distance to ~230. The rest is further OHLCV and volume strategies in later extension packages.

## 2. How the strategies are built

Every strategy is a declarative spec executed by the B.19 engine. The engine's methodology is in `XCHART_STRATEGY_ENGINE_METHODOLOGY.md`: signals at the close, fills at the next open, the stated stop, target and trail rules, and costs.

B.20 adds 23 derived building blocks to the indicator resolver. They are computed from `lib/ta` primitives and covered by the causality test. The rule contract has no arithmetic, so these blocks are how rules express things like a z-score or relative volume:

* z-score; distance from an MA;
* Bollinger %B, bandwidth and its minimum; bar range and its minimum (NR7);
* close extremes; relative volume; OBV and its average; RSI and its average;
* Stochastic RSI;
* Ichimoku: tenkan, kijun and the spans as plotted at each bar. The chikou is excluded because it reads future bars.
* Chandelier levels; previous close ± k·ATR; ATR ratio;
* rolling regression (value, slope and bands); TRIX; Aroon; Chaikin money flow;
* Heikin-Ashi; close streaks; internal bar strength; candle geometry;
* previous IST session levels and the opening gap; session VWAP bands.

Candlestick strategies use explicit geometric rules on OHLC (for example the engulfing body test and the wick and body fractions). They are not the TA-Lib detectors.

## 3. Library

| # | Id | Name | Category | Sides | Logic | Exits | Data | Package |
|---|---|---|---|---|---|---|---|---|
| 1 | `ema-cross` | EMA crossover trend follower | Moving Average | long | Buy when the fast EMA crosses above the slow EMA while close is above the trend EMA; exit when the fast EMA crosses back below. | signal, stop: percent, target: percent | ohlcv | B.19 (ported) |
| 2 | `ma-cross-reversal` | Moving-average crossover (always in the market) | Moving Average | both | Long when the fast EMA crosses above the slow EMA, short when it crosses below; each cross reverses the position. | reverse | ohlcv | B.20 |
| 3 | `price-ma-cross` | Close crosses its moving average | Moving Average | long | Buy when the close crosses above the SMA; exit when it crosses back below. | signal | ohlcv | B.20 |
| 4 | `triple-ma-alignment` | Triple moving-average alignment | Moving Average | long | Buy when fast > medium > slow EMA first holds; exit when the fast EMA falls below the medium. | signal | ohlcv | B.20 |
| 5 | `ma-pullback` | Pullback to the moving average in an uptrend | Moving Average | long | In an uptrend (close above the trend SMA), buy when the low dips below the 20 EMA but the bar closes above it; exit on a close below the 50 EMA. | signal | ohlcv | B.20 |
| 6 | `ma-slope-turn` | Moving-average slope turn | Moving Average | long | Buy when the EMA turns up (rises after falling); exit when it turns down. | signal | ohlcv | B.20 |
| 7 | `rsi-pullback` | RSI pullback in an uptrend | RSI and Momentum | long | Buy when RSI falls below the oversold level while close is above the trend EMA; exit when RSI recovers, after a time limit, or at an ATR stop. | signal, stop: atr, time | ohlcv | B.19 (ported) |
| 8 | `time-series-momentum` | Time-series momentum | RSI and Momentum | long | Buy when the n-bar rate of change turns positive; exit when it turns negative. | signal | ohlcv | B.20 |
| 9 | `dual-horizon-momentum` | Dual-horizon momentum | RSI and Momentum | long | Buy when short- and long-horizon rate of change are both positive (the short one just turned); exit when the long one turns negative. | signal | ohlcv | B.20 |
| 10 | `trix-signal` | TRIX signal cross | RSI and Momentum | both | Long when TRIX crosses above its signal line, short on the opposite cross. | reverse | ohlcv | B.20 |
| 11 | `rsi-band-reversal` | RSI overbought/oversold reversal | RSI and Momentum | both | Long when RSI crosses back above 30, short when it crosses back below 70; exit at RSI 50. | signal | ohlcv | B.20 |
| 12 | `rsi-midline` | RSI 50 momentum | RSI and Momentum | long | Buy when RSI crosses above 50; exit when it crosses below. | signal | ohlcv | B.20 |
| 13 | `rsi-signal-cross` | RSI crosses its average | RSI and Momentum | long | Buy when RSI crosses above its moving average while below 50; exit when it crosses back below. | signal | ohlcv | B.20 |
| 14 | `stochastic-cross` | Stochastic %K/%D cross in extremes | RSI and Momentum | long | Buy when %K crosses above %D below 20; exit when %K crosses below %D above 80. | signal | ohlcv | B.20 |
| 15 | `stoch-rsi-cycle` | Stochastic RSI cycle | RSI and Momentum | long | Buy when Stochastic RSI %K rises through 20; exit when it falls through 80. | signal | ohlcv | B.20 |
| 16 | `cci-reversal` | CCI extreme reversal | RSI and Momentum | long | Buy when CCI rises back above −100; exit when it reaches +100 or falls back below −100. | signal | ohlcv | B.20 |
| 17 | `cci-trend` | CCI trend entry | RSI and Momentum | long | Buy when CCI crosses above +100; exit when it falls below zero. | signal | ohlcv | B.20 |
| 18 | `williams-r-reversal` | Williams %R reversal | RSI and Momentum | long | Buy when %R rises back above −80; exit when it rises above −20. | signal | ohlcv | B.20 |
| 19 | `opening-range-breakout` | Opening range breakout (ORB) | Breakout | both | Intraday: buy a close above the opening-range high, or short a close below its low, with volume above its average; stop at the other side of the range; square off at 15:15 IST. | stop: level, square-off 15:15, reverse | ohlcv, volume, intraday | B.19 (ported) |
| 20 | `inside-bar-breakout` | Inside-bar breakout | Breakout | long | After an inside bar, buy a close above its high; stop at the two-bar low, target 2R, time exit after 10 bars. | stop: level, target: rMultiple, time | ohlcv | B.20 |
| 21 | `nr7-breakout` | Narrowest-range breakout (NR7) | Breakout | long | After the narrowest bar of the last 7, buy a close above its high; stop at its low; exit after 5 bars. | stop: level, time | ohlcv | B.20 |
| 22 | `volume-confirmed-high` | New high on expanded volume | Breakout | long | Buy when the close crosses above the prior n-bar high with volume at least 1.5× its average; exit on a close below the 20 SMA. | signal | ohlcv, volume | B.20 |
| 23 | `supertrend-trail` | Supertrend with trailing stop | Supertrend | both | Go long when Supertrend turns up and short when it turns down, only while ADX shows a trend; the Supertrend line is the trailing stop. | signal, trailing | ohlcv | B.19 (ported) |
| 24 | `supertrend-rsi-pullback` | Supertrend pullback entry | Supertrend | long | While Supertrend is up, buy when RSI rises back above 40 after a dip; exit when Supertrend turns down. | signal | ohlcv | B.20 |
| 25 | `ma-envelope-reversion` | Moving-average envelope reversion | Mean Reversion | long | Buy when the close is more than a set % below its SMA; exit when it returns to the SMA. | signal | ohlcv | B.20 |
| 26 | `short-rsi-reversion` | Short-period RSI reversion | Mean Reversion | long | In an uptrend, buy when 2-period RSI is below 10; exit when the close rises above the 5-bar SMA. | signal | ohlcv | B.20 |
| 27 | `zscore-reversion` | Z-score reversion | Mean Reversion | both | Long when the close is 2 SD below its mean, short when 2 SD above; exit when the z-score crosses zero. | signal | ohlcv | B.20 |
| 28 | `consecutive-down-closes` | Consecutive down closes in an uptrend | Mean Reversion | long | In an uptrend, buy after n consecutive lower closes; exit on a close above the prior bar's high. | signal | ohlcv | B.20 |
| 29 | `ibs-reversion` | Internal bar strength reversion | Mean Reversion | long | In an uptrend, buy a close in the bottom 20% of the bar's range; exit on a close in the top 20%. | signal | ohlcv | B.20 |
| 30 | `dmi-crossover` | DMI crossover with ADX filter | Trend Following | both | Long when +DI crosses above −DI and ADX is above the threshold; short on the opposite cross. | signal | ohlcv | B.20 |
| 31 | `ichimoku-tk-cross` | Ichimoku tenkan/kijun cross above the cloud | Trend Following | long | Buy when tenkan crosses above kijun while the close is above both cloud spans; exit when tenkan crosses back below kijun. | signal | ohlcv | B.20 |
| 32 | `ichimoku-cloud-breakout` | Ichimoku cloud breakout | Trend Following | long | Buy when the close breaks above the cloud (above both spans after being below span B); exit on a close back below span B. | signal | ohlcv | B.20 |
| 33 | `psar-reversal` | Parabolic SAR stop-and-reverse | Trend Following | both | Long when the close crosses above the SAR, short when it crosses below; always in the market. | reverse | ohlcv | B.20 |
| 34 | `aroon-trend` | Aroon trend start | Trend Following | long | Buy when Aroon up crosses above Aroon down and is above 70; exit when Aroon down crosses above Aroon up. | signal | ohlcv | B.20 |
| 35 | `heikin-ashi-trend` | Heikin-Ashi colour change | Trend Following | long | Buy when the Heikin-Ashi candle turns green after a red one, with the close above the trend SMA; exit when it turns red. | signal | ohlcv | B.20 |
| 36 | `linreg-slope` | Regression slope turn | Statistical | long | Buy when the rolling regression slope turns positive; exit when it turns negative. | signal | ohlcv | B.20 |
| 37 | `linreg-channel-reversion` | Regression channel reversion | Statistical | long | Buy a close below the lower regression band; exit when the close returns to the regression line. | signal | ohlcv | B.20 |
| 38 | `bb-mean-reversion` | Bollinger lower-band reversion | Bollinger Bands | long | Buy a close below the lower band; exit when the close reaches the middle band. | signal | ohlcv | B.20 |
| 39 | `bb-breakout` | Bollinger upper-band breakout | Bollinger Bands | long | Buy when the close crosses above the upper band; exit on a close below the middle band. | signal | ohlcv | B.20 |
| 40 | `bb-rsi-reversal` | Bollinger and RSI two-sided reversal | Bollinger Bands | both | Long below the lower band with RSI oversold, short above the upper band with RSI overbought; exit at the middle band. | signal | ohlcv | B.20 |
| 41 | `bb-pctb-trend` | %B strength in an uptrend | Bollinger Bands | long | Buy when %B crosses above 0.8 with the close above the trend SMA; exit when %B falls below 0.2. | signal | ohlcv | B.20 |
| 42 | `bb-squeeze-breakout` | Bollinger squeeze breakout | Volatility | long | After bandwidth reaches its lowest level of the lookback, buy a close above the upper band; ATR stop, exit below the middle band. | signal, stop: atr | ohlcv | B.20 |
| 43 | `bb-keltner-squeeze` | Bollinger-inside-Keltner squeeze release | Volatility | long | Buy when the Bollinger upper band moves back outside the Keltner upper band (squeeze release) with the close above the middle; exit below the middle. | signal | ohlcv | B.20 |
| 44 | `atr-volatility-breakout` | ATR volatility breakout | Volatility | long | Buy when the close exceeds the previous close by more than k × ATR; exit after a fixed number of bars. | time | ohlcv | B.20 |
| 45 | `volatility-contraction-breakout` | Volatility contraction breakout | Volatility | long | When short ATR is below 70% of long ATR, buy a close above the prior 10-bar high; chandelier trail. | trailing | ohlcv | B.20 |
| 46 | `chandelier-trend` | Chandelier trend reversal | Volatility | long | Buy when the close rises above the short-side chandelier level (lowest low + k·ATR); trail with the long-side chandelier. | trailing | ohlcv | B.20 |
| 47 | `macd-signal-cross` | MACD signal-line crossover | MACD | both | Long when MACD crosses above its signal line, short when it crosses below. | reverse | ohlcv | B.20 |
| 48 | `macd-zero-cross` | MACD zero-line cross | MACD | long | Buy when MACD crosses above zero; exit when it crosses below. | signal | ohlcv | B.20 |
| 49 | `macd-histogram-turn` | MACD histogram turn below zero | MACD | long | Buy when a negative histogram starts rising; exit when the histogram starts falling. | signal | ohlcv | B.20 |
| 50 | `macd-trend-pullback` | MACD cross below zero in an uptrend | MACD | long | In an uptrend, buy a MACD/signal cross that happens below the zero line; exit when MACD crosses back below its signal. | signal | ohlcv | B.20 |
| 51 | `donchian-breakout` | Donchian channel breakout | Donchian | both | Long on a close above the prior n-bar high, short below the prior n-bar low; exit on the opposite shorter channel. | signal | ohlcv | B.20 |
| 52 | `keltner-breakout` | Keltner channel breakout | Keltner | long | Buy when the close crosses above the upper Keltner band; exit below the middle line. | signal | ohlcv | B.20 |
| 53 | `price-channel-chandelier` | Price-channel breakout with chandelier trail | Channels | long | Buy a close above the highest close of the prior n bars; trail with the chandelier level. | trailing | ohlcv | B.20 |
| 54 | `outside-bar-reversal` | Outside-bar bullish reversal | Candlestick | long | Buy when a bar takes out the prior high and low and closes above the prior high, below the trend SMA (a reversal attempt); stop at its low, target 2R. | stop: level, target: rMultiple | ohlcv | B.20 |
| 55 | `engulfing-oversold` | Bullish engulfing when oversold | Candlestick | long | Buy a bullish engulfing bar (up bar whose body covers the prior down bar's body) with RSI below 40; stop at the two-bar low, target 2R. | stop: level, target: rMultiple | ohlcv | B.20 |
| 56 | `hammer-support` | Long lower wick at the lows | Candlestick | long | Buy a bar whose lower wick is over 60% of its range and body under 30%, at a 20-bar low area (close below the 20 SMA); stop at its low, exit after 5 bars. | stop: level, time | ohlcv | B.20 |
| 57 | `three-up-closes` | Three rising closes continuation | Candlestick | long | In an uptrend, buy after three consecutive higher closes; exit on a close below the prior bar's low. | signal | ohlcv | B.20 |
| 58 | `obv-trend` | On-balance volume trend | Volume | long | Buy when OBV crosses above its average with the close above the 50 SMA; exit when OBV crosses below. | signal | ohlcv, volume | B.20 |
| 59 | `cmf-flow` | Chaikin money-flow regime | Volume | long | Buy when money flow turns positive above +0.05; exit when it falls below −0.05. | signal | ohlcv, volume | B.20 |
| 60 | `mfi-reversal` | Money flow index reversal | Volume | long | Buy when MFI rises back above 20; exit when it rises above 80. | signal | ohlcv, volume | B.20 |
| 61 | `volume-climax-reversal` | Volume climax reversal | Volume | long | In an uptrend, buy a bar with at least 2.5× average volume that closes in its upper half after a down close; stop at its low, exit after 5 bars. | stop: level, time | ohlcv, volume | B.20 |
| 62 | `vwap-cross-intraday` | VWAP cross (intraday) | Intraday | both | Long when the close crosses above session VWAP, short when it crosses below; square off at 15:15 IST. | square-off 15:15, reverse | ohlcv, volume, intraday | B.20 |
| 63 | `vwap-band-reversion` | VWAP band reversion (intraday) | Intraday | both | Long below the lower VWAP band, short above the upper band; exit at VWAP; square off at 15:15 IST. | signal, square-off 15:15 | ohlcv, volume, intraday | B.20 |
| 64 | `prev-day-breakout` | Previous-day high/low breakout (intraday) | Intraday | both | Long on a close above the previous session high, short below its low; 0.5% stop; square off at 15:15 IST. | stop: percent, square-off 15:15, reverse | ohlcv, intraday | B.20 |
| 65 | `gap-fade` | Opening-gap fade (intraday) | Intraday | both | After a gap of more than 1%, fade it when price crosses back through the session open; exit at the previous close; square off at 15:15 IST. | signal, square-off 15:15 | ohlcv, intraday | B.20 |
| 66 | `gap-and-go` | Gap-and-go (intraday) | Intraday | long | After a gap up of more than 1%, buy when price makes a new session high above the 15-minute range with the close above VWAP; stop at the range low; square off at 15:15 IST. | stop: level, square-off 15:15 | ohlcv, volume, intraday | B.20 |

By category: Moving Average 6 · RSI and Momentum 12 · Breakout 4 · Supertrend 2 · Mean Reversion 5 · Trend Following 6 · Statistical 2 · Bollinger Bands 4 · Volatility 5 · MACD 4 · Donchian 1 · Keltner 1 · Channels 1 · Candlestick 4 · Volume 4 · Intraday 5.

The Data column lists the capabilities each strategy needs. Strategies marked intraday return `unavailable` on daily bars.

## 4. Tests

The library tests are in `tests/xchart-pro-strategy-library.test.ts` (7 tests). The engine tests from B.19 still apply.

* **Composition.** Size, unique ids and valid categories.
* **Distinctness.** The signature checks described above.
* **Validation.** Every strategy resolves with its default parameters, and every declared parameter is referenced.
* **No dead rules.** Every strategy trades on at least one of six synthetic samples. The samples have regime-varying volatility, heavy-tailed volume, and opening gaps on daily and intraday bars.
* **No look-ahead.** Run for all 66 strategies: trades closed on a 900-bar prefix are identical when later bars are appended or replaced.
* **Performance.** The whole registry of 66 strategies runs on 5,000 bars each in under 5 s.

## 5. Limitations

* There are no performance claims. Synthetic samples are used only to show that each rule can fire. Whether any strategy is profitable is a question for the B.22 Strategy Tester, with out-of-sample evaluation on real data.
* Thresholds that would need arithmetic are fixed in the rule, for example a z-score of ±2 or relative volume of 1.5×. Where a threshold matters, it is a parameter.
* The intraday strategies use IST session boundaries and the 09:15 open. Holidays and special sessions follow the bars supplied.
