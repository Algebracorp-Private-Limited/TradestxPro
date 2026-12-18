# XChart indicator signal inventory

Generated from `lib/xchart-pro/signals/registry.ts` by `scripts/signal-inventory-md.ts` (S.01). Do not edit by hand.

Registry version 1. **110 signal rules** on **88 of 195 chart indicators**; **106 distinct methods** once equivalent rules and filtered variants are excluded. The other 107 indicators are not directional and have no rule; the reason for each is listed below.

Every rule reads the outputs of the same indicator calculation the chart draws (`lib/ta/chart-catalog.ts`). Signals are confirmed at the close of the signal bar and are available from that close; developing signals on the forming bar are shown only on request and are labelled. A SELL (bearish) signal is a direction, not an instruction to open a short position.

## Rules

| Rule | Indicator | Template | Bullish | Bearish | Filters | Data | Family | Note |
|---|---|---|---|---|---|---|---|---|
| `sma.price_cross` | Simple Moving Average | price-cross | Close crosses above the Simple Moving Average. | Close crosses below the Simple Moving Average. | — | ohlcv | moving-average |  |
| `ema.price_cross` | Exponential Moving Average | price-cross | Close crosses above the Exponential Moving Average. | Close crosses below the Exponential Moving Average. | — | ohlcv | moving-average |  |
| `wma.price_cross` | Weighted Moving Average | price-cross | Close crosses above the Weighted Moving Average. | Close crosses below the Weighted Moving Average. | — | ohlcv | moving-average |  |
| `hma.price_cross` | Hull Moving Average | price-cross | Close crosses above the Hull Moving Average. | Close crosses below the Hull Moving Average. | — | ohlcv | moving-average |  |
| `dema.price_cross` | Double Exponential Moving Average | price-cross | Close crosses above the Double Exponential Moving Average. | Close crosses below the Double Exponential Moving Average. | — | ohlcv | moving-average |  |
| `tema.price_cross` | Triple Exponential Moving Average | price-cross | Close crosses above the Triple Exponential Moving Average. | Close crosses below the Triple Exponential Moving Average. | — | ohlcv | moving-average |  |
| `kama.price_cross` | Kaufman Adaptive Moving Average | price-cross | Close crosses above the Kaufman Adaptive Moving Average. | Close crosses below the Kaufman Adaptive Moving Average. | — | ohlcv | moving-average |  |
| `vwma.price_cross` | Volume-Weighted Moving Average | price-cross | Close crosses above the Volume-Weighted Moving Average. | Close crosses below the Volume-Weighted Moving Average. | — | ohlcv, volume | moving-average |  |
| `alma.price_cross` | Arnaud Legoux Moving Average | price-cross | Close crosses above the Arnaud Legoux Moving Average. | Close crosses below the Arnaud Legoux Moving Average. | — | ohlcv | moving-average |  |
| `t3.price_cross` | Tillson T3 Moving Average | price-cross | Close crosses above the Tillson T3 Moving Average. | Close crosses below the Tillson T3 Moving Average. | — | ohlcv | moving-average |  |
| `trima.price_cross` | Triangular Moving Average | price-cross | Close crosses above the Triangular Moving Average. | Close crosses below the Triangular Moving Average. | — | ohlcv | moving-average |  |
| `zlema.price_cross` | Zero-Lag EMA | price-cross | Close crosses above the Zero-Lag EMA. | Close crosses below the Zero-Lag EMA. | — | ohlcv | moving-average |  |
| `smma.price_cross` | Smoothed Moving Average (RMA) | price-cross | Close crosses above the Smoothed Moving Average (RMA). | Close crosses below the Smoothed Moving Average (RMA). | — | ohlcv | moving-average |  |
| `frama.price_cross` | Fractal Adaptive Moving Average | price-cross | Close crosses above the Fractal Adaptive Moving Average. | Close crosses below the Fractal Adaptive Moving Average. | — | ohlcv | moving-average |  |
| `mcginley.price_cross` | McGinley Dynamic | price-cross | Close crosses above the McGinley Dynamic. | Close crosses below the McGinley Dynamic. | — | ohlcv | moving-average |  |
| `vidya.price_cross` | Variable Index Dynamic Average | price-cross | Close crosses above the Variable Index Dynamic Average. | Close crosses below the Variable Index Dynamic Average. | — | ohlcv | moving-average |  |
| `evwma.price_cross` | Elastic Volume Weighted Moving Average | price-cross | Close crosses above the Elastic Volume Weighted Moving Average. | Close crosses below the Elastic Volume Weighted Moving Average. | — | ohlcv, volume | moving-average |  |
| `linreg.price_cross` | Linear Regression | price-cross | Close crosses above the Linear Regression. | Close crosses below the Linear Regression. | — | ohlcv | moving-average |  |
| `sma.fast_slow_cross` | Simple Moving Average | fast-slow | SMA(50) crosses above SMA(200). | SMA(50) crosses below SMA(200). | — | ohlcv | moving-average |  |
| `ema.fast_slow_cross` | Exponential Moving Average | fast-slow | EMA(9) crosses above EMA(21). | EMA(9) crosses below EMA(21). | — | ohlcv | moving-average |  |
| `wma.fast_slow_cross` | Weighted Moving Average | fast-slow | WMA(10) crosses above WMA(30). | WMA(10) crosses below WMA(30). | — | ohlcv | moving-average |  |
| `hma.fast_slow_cross` | Hull Moving Average | fast-slow | HMA(9) crosses above HMA(21). | HMA(9) crosses below HMA(21). | — | ohlcv | moving-average |  |
| `dema.fast_slow_cross` | Double Exponential Moving Average | fast-slow | DEMA(10) crosses above DEMA(30). | DEMA(10) crosses below DEMA(30). | — | ohlcv | moving-average |  |
| `tema.fast_slow_cross` | Triple Exponential Moving Average | fast-slow | TEMA(10) crosses above TEMA(30). | TEMA(10) crosses below TEMA(30). | — | ohlcv | moving-average |  |
| `vwap.price_cross` | VWAP | price-cross | Close crosses above the VWAP. | Close crosses below the VWAP. | — | ohlcv, volume | vwap |  |
| `avwap.price_cross` | Anchored VWAP | price-cross | Close crosses above the anchored VWAP. | Close crosses below the anchored VWAP. | — | ohlcv, volume | vwap |  |
| `supertrend.flip` | Supertrend | side-flip | Supertrend turns from the bearish line (above price) to the bullish line (below price). | Supertrend turns from bullish to bearish. | — | ohlcv | trailing-stop |  |
| `psar.flip` | Parabolic SAR | price-cross | Close crosses above the Parabolic SAR. | Close crosses below the Parabolic SAR. | — | ohlcv | trailing-stop |  |
| `chandelier.stop_cross` | Chandelier Exit | stop-cross | Close crosses above the short-side Chandelier Exit level. | Close crosses below the long-side Chandelier Exit level (a long exit, not a short entry). | — | ohlcv | trailing-stop |  |
| `ckstop.stop_cross` | Chande Kroll Stop | stop-cross | Close crosses above the short-side Chande Kroll stop level. | Close crosses below the long-side Chande Kroll stop level (a long exit, not a short entry). | — | ohlcv | trailing-stop |  |
| `volstop.dir_flip` | Volatility Stop | dir-flip | Volatility stop (ATR trailing) direction turns up. | Volatility stop (ATR trailing) direction turns down. | — | ohlcv | trailing-stop |  |
| `hilo.dir_flip` | Gann HiLo Activator | dir-flip | Gann HiLo activator direction turns up. | Gann HiLo activator direction turns down. | — | ohlcv | trailing-stop |  |
| `ichimoku.tk_cross` | Ichimoku Cloud | line-cross | Tenkan crosses above Kijun. | Tenkan crosses below Kijun. | — | ohlcv | ichimoku |  |
| `ichimoku.cloud_break` | Ichimoku Cloud | cloud-break | Close crosses above the top of the cloud. | Close crosses below the bottom of the cloud. | — | ohlcv | ichimoku |  |
| `adx.dmi_cross` | ADX / DMI | line-cross | pdi crosses above mdi. | pdi crosses below mdi. | adx ≥ 20 | ohlcv | adx |  |
| `vortex.line_cross` | Vortex Indicator | line-cross | plus crosses above minus. | plus crosses below minus. | — | ohlcv | vortex |  |
| `aroon.line_cross` | Aroon | line-cross | up crosses above down. | up crosses below down. | — | ohlcv | aroon |  |
| `aroonosc.zero_cross` | Aroon Oscillator | zero-cross | Aroon oscillator crosses above 0. | Aroon oscillator crosses below 0. | — | ohlcv | aroon |  |
| `bb.band_reentry` | Bollinger Bands | band-reentry | Close crosses back above the lower Bollinger band. | Close crosses back below the upper Bollinger band. | — | ohlcv | bb-reversion |  |
| `bb.band_breakout` | Bollinger Bands | band-breakout | Close breaks above the previous bar's upper Bollinger band. | Close breaks below the previous bar's lower Bollinger band. | — | ohlcv | bb-breakout |  |
| `keltner.band_reentry` | Keltner Channels | band-reentry | Close crosses back above the lower Keltner band. | Close crosses back below the upper Keltner band. | — | ohlcv | keltner-reversion |  |
| `keltner.band_breakout` | Keltner Channels | band-breakout | Close breaks above the previous bar's upper Keltner band. | Close breaks below the previous bar's lower Keltner band. | — | ohlcv | keltner-breakout |  |
| `donchian.band_breakout` | Donchian Channels | band-breakout | Close breaks above the previous bar's upper Donchian band. | Close breaks below the previous bar's lower Donchian band. | — | ohlcv | donchian-breakout |  |
| `envelopes.band_reentry` | Moving Average Envelopes | band-reentry | Close crosses back above the lower envelope band. | Close crosses back below the upper envelope band. | — | ohlcv | envelopes-reversion |  |
| `envelopes.band_breakout` | Moving Average Envelopes | band-breakout | Close breaks above the previous bar's upper envelope band. | Close breaks below the previous bar's lower envelope band. | — | ohlcv | envelopes-breakout |  |
| `pricechannel.band_breakout` | Price Channel | band-breakout | Close breaks above the previous bar's upper price channel band. | Close breaks below the previous bar's lower price channel band. | — | ohlcv | pricechannel-breakout |  |
| `rsi.level_exit` | Relative Strength Index | level-exit | RSI crosses back above 30 (leaves the oversold zone). | RSI crosses back below 70 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `rsi.divergence` | Relative Strength Index | divergence | Lower swing low in price with a higher RSI low. | Higher swing high in price with a lower RSI high. | — | ohlcv | oscillator |  |
| `rsi.midline` | Relative Strength Index | zero-cross | RSI crosses above 50. | RSI crosses below 50. | — | ohlcv | oscillator |  |
| `stoch.level_exit` | Stochastic | level-exit | Stochastic %K crosses back above 20 (leaves the oversold zone). | Stochastic %K crosses back below 80 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `stoch.line_cross` | Stochastic | line-cross | k crosses above d. | k crosses below d. | — | ohlcv | oscillator |  |
| `stochrsi.level_exit` | Stochastic RSI | level-exit | Stochastic RSI %K crosses back above 20 (leaves the oversold zone). | Stochastic RSI %K crosses back below 80 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `stochrsi.line_cross` | Stochastic RSI | line-cross | k crosses above d. | k crosses below d. | — | ohlcv | oscillator |  |
| `mfi.level_exit` | Money Flow Index | level-exit | MFI crosses back above 20 (leaves the oversold zone). | MFI crosses back below 80 (leaves the overbought zone). | — | ohlcv, volume | volume-oscillator |  |
| `willr.level_exit` | Williams %R | level-exit | Williams %R crosses back above -80 (leaves the oversold zone). | Williams %R crosses back below -20 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `cci.level_exit` | Commodity Channel Index | level-exit | CCI crosses back above -100 (leaves the oversold zone). | CCI crosses back below 100 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `uo.level_exit` | Ultimate Oscillator | level-exit | Ultimate oscillator crosses back above 30 (leaves the oversold zone). | Ultimate oscillator crosses back below 70 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `cmo.level_exit` | Chande Momentum Oscillator | level-exit | Chande momentum oscillator crosses back above -50 (leaves the oversold zone). | Chande momentum oscillator crosses back below 50 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `stc.level_exit` | Schaff Trend Cycle | level-exit | Schaff trend cycle crosses back above 25 (leaves the oversold zone). | Schaff trend cycle crosses back below 75 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `crsi.level_exit` | Connors RSI | level-exit | Connors RSI crosses back above 10 (leaves the oversold zone). | Connors RSI crosses back below 90 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `demarker.level_exit` | DeMarker | level-exit | DeMarker crosses back above 0.3 (leaves the oversold zone). | DeMarker crosses back below 0.7 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `imi.level_exit` | Intraday Momentum Index | level-exit | Intraday momentum index crosses back above 30 (leaves the oversold zone). | Intraday momentum index crosses back below 70 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `laguerrersi.level_exit` | Ehlers Laguerre RSI | level-exit | Laguerre RSI crosses back above 20 (leaves the oversold zone). | Laguerre RSI crosses back below 80 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `dymoi.level_exit` | Dynamic Momentum Index | level-exit | Dynamic momentum index crosses back above 30 (leaves the oversold zone). | Dynamic momentum index crosses back below 70 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `dss.level_exit` | Double Smoothed Stochastic | level-exit | Double smoothed stochastic crosses back above 20 (leaves the oversold zone). | Double smoothed stochastic crosses back below 80 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `smi.level_exit` | Stochastic Momentum Index | level-exit | Stochastic momentum index crosses back above -40 (leaves the oversold zone). | Stochastic momentum index crosses back below 40 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `ebsw.level_exit` | Ehlers Even Better Sinewave | level-exit | Even better sinewave crosses back above -0.9 (leaves the oversold zone). | Even better sinewave crosses back below 0.9 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `bbpb.level_exit` | Bollinger %B | level-exit | Bollinger %B crosses back above 0 (leaves the oversold zone). | Bollinger %B crosses back below 1 (leaves the overbought zone). | — | ohlcv | bb-reversion |  |
| `zscore.level_exit` | Rolling Z-Score | level-exit | Z-score crosses back above -2 (leaves the oversold zone). | Z-score crosses back below 2 (leaves the overbought zone). | — | ohlcv | mean-reversion |  |
| `vzo.level_exit` | Volume Zone Oscillator | level-exit | Volume zone oscillator crosses back above -40 (leaves the oversold zone). | Volume zone oscillator crosses back below 40 (leaves the overbought zone). | — | ohlcv, volume | volume-oscillator |  |
| `pzo.level_exit` | Price Zone Oscillator | level-exit | Price zone oscillator crosses back above -40 (leaves the oversold zone). | Price zone oscillator crosses back below 40 (leaves the overbought zone). | — | ohlcv | oscillator |  |
| `roc.zero_cross` | Rate of Change | zero-cross | Rate of change crosses above 0. | Rate of change crosses below 0. | — | ohlcv | momentum |  |
| `mom.zero_cross` | Momentum | zero-cross | Momentum crosses above 0. | Momentum crosses below 0. | — | ohlcv | momentum |  |
| `ao.zero_cross` | Awesome Oscillator | zero-cross | Awesome oscillator crosses above 0. | Awesome oscillator crosses below 0. | — | ohlcv | momentum |  |
| `ao.saucer` | Awesome Oscillator | hist-turn | AO below zero and rising after falling. | AO above zero and falling after rising. | — | ohlcv | momentum |  |
| `ac.zero_cross` | Accelerator Oscillator | zero-cross | Accelerator oscillator crosses above 0. | Accelerator oscillator crosses below 0. | — | ohlcv | momentum |  |
| `trix.zero_cross` | TRIX | zero-cross | TRIX crosses above 0. | TRIX crosses below 0. | — | ohlcv | momentum |  |
| `tsi.line_cross` | True Strength Index | line-cross | tsi crosses above signal. | tsi crosses below signal. | — | ohlcv | tsi |  |
| `rvgi.line_cross` | Relative Vigor Index | line-cross | rvi crosses above signal. | rvi crosses below signal. | — | ohlcv | rvgi |  |
| `kst.line_cross` | Know Sure Thing | line-cross | kst crosses above signal. | kst crosses below signal. | — | ohlcv | kst |  |
| `pmo.line_cross` | Price Momentum Oscillator | line-cross | pmo crosses above signal. | pmo crosses below signal. | — | ohlcv | pmo |  |
| `ppo.line_cross` | Percentage Price Oscillator | line-cross | ppo crosses above signal. | ppo crosses below signal. | — | ohlcv | macd |  |
| `fisher.line_cross` | Fisher Transform | line-cross | fisher crosses above trigger. | fisher crosses below trigger. | — | ohlcv | fisher |  |
| `cybercycle.line_cross` | Ehlers Cyber Cycle | line-cross | cycle crosses above trigger. | cycle crosses below trigger. | — | ohlcv | cybercycle |  |
| `itrend.line_cross` | Ehlers Instantaneous Trendline | line-cross | trigger crosses above it. | trigger crosses below it. | — | ohlcv | itrend |  |
| `coppock.zero_cross` | Coppock Curve | zero-cross | Coppock curve crosses above 0. | Coppock curve crosses below 0. | — | ohlcv | momentum |  |
| `cfo.zero_cross` | Chande Forecast Oscillator | zero-cross | Chande forecast oscillator crosses above 0. | Chande forecast oscillator crosses below 0. | — | ohlcv | momentum |  |
| `dti.zero_cross` | Directional Trend Index | zero-cross | Directional trend index crosses above 0. | Directional trend index crosses below 0. | — | ohlcv | momentum |  |
| `qstick.zero_cross` | Qstick | zero-cross | Qstick crosses above 0. | Qstick crosses below 0. | — | ohlcv | momentum |  |
| `lrslope.zero_cross` | Linear Regression Slope | zero-cross | Linear-regression slope crosses above 0. | Linear-regression slope crosses below 0. | — | ohlcv | momentum |  |
| `pfe.zero_cross` | Polarized Fractal Efficiency | zero-cross | Polarized fractal efficiency crosses above 0. | Polarized fractal efficiency crosses below 0. | — | ohlcv | momentum |  |
| `tdi.zero_cross` | Trend Detection Index | zero-cross | Trend detection index direction crosses above 0. | Trend detection index direction crosses below 0. | tdi ≥ 0 | ohlcv | momentum |  |
| `obv.ma_cross` | On-Balance Volume | self-ma-cross | OBV crosses above its 20-bar SMA. | OBV crosses below its 20-bar SMA. | — | ohlcv, volume | volume-flow |  |
| `adl.ma_cross` | Accumulation/Distribution | self-ma-cross | A/D line crosses above its 20-bar SMA. | A/D line crosses below its 20-bar SMA. | — | ohlcv, volume | volume-flow |  |
| `cmf.zero_cross` | Chaikin Money Flow | zero-cross | Chaikin money flow crosses above 0. | Chaikin money flow crosses below 0. | — | ohlcv, volume | volume-flow |  |
| `chaikinosc.zero_cross` | Chaikin Oscillator | zero-cross | Chaikin oscillator crosses above 0. | Chaikin oscillator crosses below 0. | — | ohlcv, volume | volume-flow |  |
| `fi.zero_cross` | Force Index | zero-cross | Force index crosses above 0. | Force index crosses below 0. | — | ohlcv, volume | volume-flow |  |
| `eom.zero_cross` | Ease of Movement | zero-cross | Ease of movement crosses above 0. | Ease of movement crosses below 0. | — | ohlcv, volume | volume-flow |  |
| `vfi.zero_cross` | Volume Flow Indicator | zero-cross | Volume flow indicator crosses above 0. | Volume flow indicator crosses below 0. | — | ohlcv, volume | volume-flow |  |
| `twiggs.zero_cross` | Twiggs Money Flow | zero-cross | Twiggs money flow crosses above 0. | Twiggs money flow crosses below 0. | — | ohlcv, volume | volume-flow |  |
| `kvo.line_cross` | Klinger Volume Oscillator | line-cross | kvo crosses above signal. | kvo crosses below signal. | — | ohlcv, volume | volume-flow |  |
| `pvo.line_cross` | Percentage Volume Oscillator | line-cross | pvo crosses above signal. | pvo crosses below signal. | — | ohlcv, volume | volume-flow |  |
| `macd.signal_cross` | MACD | line-cross | macd crosses above signal. | macd crosses below signal. | — | ohlcv | macd |  |
| `macd.zero_cross` | MACD | zero-cross | MACD line crosses above 0. | MACD line crosses below 0. | — | ohlcv | macd |  |
| `macd.hist_sign` | MACD | zero-cross | MACD histogram crosses above 0. | MACD histogram crosses below 0. | — | ohlcv | macd | Same signals as `macd.signal_cross` (not counted) |
| `macd.hist_turn` | MACD | hist-turn | Histogram is below zero and rises after falling. | Histogram is above zero and falls after rising. | — | ohlcv | macd |  |
| `macd.divergence` | MACD | divergence | Price makes a lower swing low while the MACD line makes a higher low. | Price makes a higher swing high while the MACD line makes a lower high. | — | ohlcv | macd |  |
| `macd.signal_cross_trend` | MACD | line-cross | macd crosses above signal. | macd crosses below signal. | trend EMA(200) | ohlcv | macd | Filtered variant (not counted) |
| `macd.signal_cross_volume` | MACD | line-cross | macd crosses above signal. | macd crosses below signal. | volume ≥ 1.5× SMA(20) | ohlcv, volume | macd | Filtered variant (not counted) |
| `macd.signal_cross_mtf` | MACD | line-cross | macd crosses above signal. | macd crosses below signal. | higher timeframe ×5 | ohlcv | macd | Filtered variant (not counted) |

## Indicators without a directional rule

| Indicator | Reason |
|---|---|
| Average True Range (`atr`) | Measures the size of moves, not their direction |
| Volume (`volume`) | Measures volume or participation, not direction |
| Detrended Price Oscillator (`dpo`) | Cycle or noise filter output without a validated directional rule |
| Balance of Power (`bop`) | Measures volume or participation, not direction |
| Elder Ray Index (`elderray`) | Measures volume or participation, not direction |
| Bollinger Bandwidth (`bbw`) | Measures the size of moves, not their direction |
| Normalized ATR (`natr`) | Measures the size of moves, not their direction |
| Historical Volatility (`hv`) | Measures the size of moves, not their direction |
| Parkinson Volatility (`parkinson`) | Measures the size of moves, not their direction |
| Garman-Klass Volatility (`garmanklass`) | Measures the size of moves, not their direction |
| Rogers-Satchell Volatility (`rogerssatchell`) | Measures the size of moves, not their direction |
| Yang-Zhang Volatility (`yangzhang`) | Measures the size of moves, not their direction |
| Standard Deviation (`stddev`) | Measures the size of moves, not their direction |
| Choppiness Index (`chop`) | Measures trend strength or choppiness without direction |
| Mass Index (`massindex`) | Measures the size of moves, not their direction |
| Ulcer Index (`ulcer`) | Measures the size of moves, not their direction |
| Chaikin Volatility (`chaikinvol`) | Measures the size of moves, not their direction |
| Relative Volatility Index (`rvol`) | Measures the size of moves, not their direction |
| Volume Oscillator (`volosc`) | Measures volume or participation, not direction |
| Price Volume Trend (`pvt`) | Measures volume or participation, not direction |
| Negative Volume Index (`nvi`) | Measures volume or participation, not direction |
| Positive Volume Index (`pvi`) | Measures volume or participation, not direction |
| Volume Rate of Change (`vroc`) | Measures volume or participation, not direction |
| Linear Regression Intercept (`lrintercept`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Linear Regression Channel (`lrchannel`) | Measures the size of moves, not their direction |
| Coefficient of Determination (`r2`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Standard Error of Regression (`stderr`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Rolling Variance (`variance`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Rolling Median (`median`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Rolling Percentile (`percentile`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Rolling Skewness (`skew`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Rolling Kurtosis (`kurtosis`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Rolling Maximum Drawdown (`maxdd`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Rolling Sharpe Ratio (`sharpe`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Rolling Sortino Ratio (`sortino`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Rolling Hurst Exponent (`hurst`) | Measures trend strength or choppiness without direction |
| Rolling Autocorrelation (`autocorr`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Efficiency Ratio (`er`) | Measures trend strength or choppiness without direction |
| Mean Absolute Deviation (`meandev`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Standard Pivot Points (`pivots`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| Fibonacci Pivot Points (`fibpivots`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| Camarilla Pivot Points (`camarilla`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| Woodie Pivot Points (`woodie`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| DeMark Pivot Points (`demark`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| Central Pivot Range (`cpr`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| Previous Period High/Low (`prevhl`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| Highest High (`highesthigh`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| Lowest Low (`lowestlow`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| Fractal Highs and Lows (`fractals`) | Swing or structure points; used by pattern detection |
| Swing Highs and Lows (`swings`) | Swing or structure points; used by pattern detection |
| Zig Zag (`zigzag`) | Swing or structure points; used by pattern detection |
| Opening Range (`openingrange`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| Ehlers Super Smoother (`supersmoother`) | Cycle or noise filter output without a validated directional rule |
| Ehlers Roofing Filter (`roofing`) | Cycle or noise filter output without a validated directional rule |
| Ehlers Decycler (`decycler`) | Cycle or noise filter output without a validated directional rule |
| Ehlers Laguerre Filter (`laguerre`) | Cycle or noise filter output without a validated directional rule |
| Sine-Weighted Moving Average (`swma`) | Cycle or noise filter output without a validated directional rule |
| Vertical Horizontal Filter (`vhf`) | Measures trend strength or choppiness without direction |
| Random Walk Index (`rwi`) | Measures trend strength or choppiness without direction |
| Ehlers Ultimate Smoother (`ultsmoother`) | Cycle or noise filter output without a validated directional rule |
| Ehlers Gaussian Filter (`gaussian`) | Cycle or noise filter output without a validated directional rule |
| Ehlers Butterworth Filter (`butterworth`) | Cycle or noise filter output without a validated directional rule |
| Range Action Verification Index (`ravi`) | Measures trend strength or choppiness without direction |
| Trend Intensity Index (`tii`) | Measures trend strength or choppiness without direction |
| Psychological Line (`psy`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Ehlers Center of Gravity (`cog`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Disparity Index (`disparity`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Pretty Good Oscillator (`pgo`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Gopalakrishnan Range Index (`gapo`) | Measures the size of moves, not their direction |
| Ehlers Bandpass Filter (`bandpass`) | Cycle or noise filter output without a validated directional rule |
| Ehlers Reflex (`reflex`) | Cycle or noise filter output without a validated directional rule |
| Ehlers Trendflex (`trendflex`) | Cycle or noise filter output without a validated directional rule |
| Trend Trigger Factor (`ttf`) | Cycle or noise filter output without a validated directional rule |
| TrendScore (`trendscore`) | Measures trend strength or choppiness without direction |
| Williams Accumulation/Distribution (`williamsad`) | Measures volume or participation, not direction |
| Volatility Ratio (`volratio`) | Measures volume or participation, not direction |
| Acceleration Bands (`accbands`) | Measures the size of moves, not their direction |
| Projection Bands (`projbands`) | Measures the size of moves, not their direction |
| Squeeze Momentum (`squeeze`) | Measures the size of moves, not their direction |
| Market Thermometer (`thermometer`) | Measures the size of moves, not their direction |
| SafeZone Stops (`safezone`) | Stop placed from the current bar's own range, so price cannot cross it on its bar; no flip rule without a ratchet |
| Fractal Dimension Index (`fdi`) | Measures trend strength or choppiness without direction |
| Market Facilitation Index (`bwmfi`) | Measures volume or participation, not direction |
| Volume Price Confirmation Indicator (`vpci`) | Measures volume or participation, not direction |
| Accumulative Swing Index (`asi`) | Measures volume or participation, not direction |
| Up/Down Volume Ratio (`udvr`) | Measures volume or participation, not direction |
| Spearman Rank Correlation (trend) (`spearman`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Shannon Entropy of Returns (`entropy`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Variance Ratio (`varratio`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Calmar Ratio (`calmar`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Omega Ratio (`omega`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Coefficient of Variation (`cv`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Historical Value at Risk (`hvar`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Historical Expected Shortfall (`hes`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Martin Ratio (Ulcer Performance Index) (`martin`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Tail Ratio (`tailratio`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Gain-to-Pain Ratio (`gainpain`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Mean-Reversion Half-Life (`halflife`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Pain Index (`painindex`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Median Absolute Deviation (`mad`) | Statistical or risk measure of returns; no documented buy/sell reading |
| K-Ratio (`kratio`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Drawdown Duration (`ddduration`) | Statistical or risk measure of returns; no documented buy/sell reading |
| Price Gaps (`gaps`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| TD Sequential Setup (`tdsetup`) | Swing or structure points; used by pattern detection |
| Heikin-Ashi (`heikinashi`) | Transforms the price series itself (another chart type) |
| Auto Fibonacci Retracement (`fibretrace`) | A set of price levels; drawn by Auto Draw rather than turned into signals |
| Rolling Volume Profile (`vprofile`) | A set of price levels; drawn by Auto Draw rather than turned into signals |

## Methodology per rule

- `sma.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Simple Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Simple Moving Average.
- `ema.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Exponential Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Exponential Moving Average.
- `wma.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Weighted Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Weighted Moving Average.
- `hma.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Hull Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Hull Moving Average.
- `dema.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Double Exponential Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Double Exponential Moving Average.
- `tema.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Triple Exponential Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Triple Exponential Moving Average.
- `kama.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Kaufman Adaptive Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Kaufman Adaptive Moving Average.
- `vwma.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Volume-Weighted Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Volume-Weighted Moving Average.
- `alma.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Arnaud Legoux Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Arnaud Legoux Moving Average.
- `t3.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Tillson T3 Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Tillson T3 Moving Average.
- `trima.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Triangular Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Triangular Moving Average.
- `zlema.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Zero-Lag EMA settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Zero-Lag EMA.
- `smma.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Smoothed Moving Average (RMA) settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Smoothed Moving Average (RMA).
- `frama.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Fractal Adaptive Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Fractal Adaptive Moving Average.
- `mcginley.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's McGinley Dynamic settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the McGinley Dynamic.
- `vidya.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Variable Index Dynamic Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Variable Index Dynamic Average.
- `evwma.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Elastic Volume Weighted Moving Average settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Elastic Volume Weighted Moving Average.
- `linreg.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's Linear Regression settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Linear Regression.
- `sma.fast_slow_cross` — The indicator is computed twice with length = 50 and 200 (other settings from the chart); a crossover of the two lines is the signal. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `ema.fast_slow_cross` — The indicator is computed twice with length = 9 and 21 (other settings from the chart); a crossover of the two lines is the signal. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `wma.fast_slow_cross` — The indicator is computed twice with length = 10 and 30 (other settings from the chart); a crossover of the two lines is the signal. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `hma.fast_slow_cross` — The indicator is computed twice with length = 9 and 21 (other settings from the chart); a crossover of the two lines is the signal. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `dema.fast_slow_cross` — The indicator is computed twice with length = 10 and 30 (other settings from the chart); a crossover of the two lines is the signal. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `tema.fast_slow_cross` — The indicator is computed twice with length = 10 and 30 (other settings from the chart); a crossover of the two lines is the signal. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `vwap.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's VWAP settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the VWAP.
- `avwap.price_cross` — Bar t is bullish when close[t] > line[t] and close[t−1] ≤ line[t−1]; bearish in reverse. Uses the chart's anchored VWAP settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the anchored VWAP.
- `supertrend.flip` — Bullish when the bullish line is defined on bar t and the bearish line on bar t−1; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `psar.flip` — Close moves to the other side of the SAR dot: bullish when close[t] > SAR[t] and close[t−1] ≤ SAR[t−1]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: A close back on the other side of the Parabolic SAR.
- `chandelier.stop_cross` — Bullish when close[t] > short[t] and close[t−1] ≤ short[t−1]; bearish when close[t] < long[t] and close[t−1] ≥ long[t−1]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `ckstop.stop_cross` — Bullish when close[t] > short[t] and close[t−1] ≤ short[t−1]; bearish when close[t] < long[t] and close[t−1] ≥ long[t−1]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `volstop.dir_flip` — Bullish when dir[t] > 0 and dir[t−1] < 0; bearish when dir[t] < 0 and dir[t−1] > 0. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `hilo.dir_flip` — Bullish when dir[t] > 0 and dir[t−1] < 0; bearish when dir[t] < 0 and dir[t−1] > 0. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `ichimoku.tk_cross` — Conversion line crosses the base line, using the chart's Ichimoku settings. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `ichimoku.cloud_break` — The cloud at bar t is the span values plotted at t (computed from bars up to t − displacement, so no future data). Bullish when close[t] > max(A, B)[t] and close[t−1] ≤ max(A, B)[t−1]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `adx.dmi_cross` — +DI crosses −DI while ADX is at least 20 (a trending market); crossovers in a flat market are dropped. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `vortex.line_cross` — Bullish when plus[t] > minus[t] and plus[t−1] ≤ minus[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `aroon.line_cross` — Bullish when up[t] > down[t] and up[t−1] ≤ down[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `aroonosc.zero_cross` — Bullish when osc[t] > 0 and osc[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `bb.band_reentry` — Mean-reversion reading: bullish when close[t] > lower[t] and close[t−1] ≤ lower[t−1]; bearish when close[t] < upper[t] and close[t−1] ≥ upper[t−1]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `bb.band_breakout` — Breakout reading against the previous bar's band (so a band that includes the current bar cannot hide the break): bullish when close[t] > upper[t−1] and close[t−1] ≤ upper[t−2]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `keltner.band_reentry` — Mean-reversion reading: bullish when close[t] > lower[t] and close[t−1] ≤ lower[t−1]; bearish when close[t] < upper[t] and close[t−1] ≥ upper[t−1]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `keltner.band_breakout` — Breakout reading against the previous bar's band (so a band that includes the current bar cannot hide the break): bullish when close[t] > upper[t−1] and close[t−1] ≤ upper[t−2]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `donchian.band_breakout` — Breakout reading against the previous bar's band (so a band that includes the current bar cannot hide the break): bullish when close[t] > upper[t−1] and close[t−1] ≤ upper[t−2]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `envelopes.band_reentry` — Mean-reversion reading: bullish when close[t] > lower[t] and close[t−1] ≤ lower[t−1]; bearish when close[t] < upper[t] and close[t−1] ≥ upper[t−1]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `envelopes.band_breakout` — Breakout reading against the previous bar's band (so a band that includes the current bar cannot hide the break): bullish when close[t] > upper[t−1] and close[t−1] ≤ upper[t−2]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `pricechannel.band_breakout` — Breakout reading against the previous bar's band (so a band that includes the current bar cannot hide the break): bullish when close[t] > upper[t−1] and close[t−1] ≤ upper[t−2]. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `rsi.level_exit` — Bullish when value[t] > 30 and value[t−1] ≤ 30; bearish when value[t] < 70 and value[t−1] ≥ 70. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: RSI returns into the zone it left.
- `rsi.divergence` — Regular divergence of confirmed swings (3 bars each side) within 60 bars, comparing the RSI at the two swing bars. Dated at the bar that confirms the second swing (3 bars after it).
- `rsi.midline` — Bullish when rsi[t] > 50 and rsi[t−1] ≤ 50; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `stoch.level_exit` — Bullish when value[t] > 20 and value[t−1] ≤ 20; bearish when value[t] < 80 and value[t−1] ≥ 80. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Stochastic %K returns into the zone it left.
- `stoch.line_cross` — Bullish when k[t] > d[t] and k[t−1] ≤ d[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `stochrsi.level_exit` — Bullish when value[t] > 20 and value[t−1] ≤ 20; bearish when value[t] < 80 and value[t−1] ≥ 80. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Stochastic RSI %K returns into the zone it left.
- `stochrsi.line_cross` — Bullish when k[t] > d[t] and k[t−1] ≤ d[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `mfi.level_exit` — Bullish when value[t] > 20 and value[t−1] ≤ 20; bearish when value[t] < 80 and value[t−1] ≥ 80. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: MFI returns into the zone it left.
- `willr.level_exit` — Bullish when value[t] > -80 and value[t−1] ≤ -80; bearish when value[t] < -20 and value[t−1] ≥ -20. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Williams %R returns into the zone it left.
- `cci.level_exit` — Bullish when value[t] > -100 and value[t−1] ≤ -100; bearish when value[t] < 100 and value[t−1] ≥ 100. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: CCI returns into the zone it left.
- `uo.level_exit` — Bullish when value[t] > 30 and value[t−1] ≤ 30; bearish when value[t] < 70 and value[t−1] ≥ 70. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Ultimate oscillator returns into the zone it left.
- `cmo.level_exit` — Bullish when value[t] > -50 and value[t−1] ≤ -50; bearish when value[t] < 50 and value[t−1] ≥ 50. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Chande momentum oscillator returns into the zone it left.
- `stc.level_exit` — Bullish when value[t] > 25 and value[t−1] ≤ 25; bearish when value[t] < 75 and value[t−1] ≥ 75. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Schaff trend cycle returns into the zone it left.
- `crsi.level_exit` — Bullish when value[t] > 10 and value[t−1] ≤ 10; bearish when value[t] < 90 and value[t−1] ≥ 90. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Connors RSI returns into the zone it left.
- `demarker.level_exit` — Bullish when value[t] > 0.3 and value[t−1] ≤ 0.3; bearish when value[t] < 0.7 and value[t−1] ≥ 0.7. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: DeMarker returns into the zone it left.
- `imi.level_exit` — Bullish when value[t] > 30 and value[t−1] ≤ 30; bearish when value[t] < 70 and value[t−1] ≥ 70. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Intraday momentum index returns into the zone it left.
- `laguerrersi.level_exit` — Bullish when value[t] > 20 and value[t−1] ≤ 20; bearish when value[t] < 80 and value[t−1] ≥ 80. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Laguerre RSI returns into the zone it left.
- `dymoi.level_exit` — Bullish when value[t] > 30 and value[t−1] ≤ 30; bearish when value[t] < 70 and value[t−1] ≥ 70. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Dynamic momentum index returns into the zone it left.
- `dss.level_exit` — Bullish when value[t] > 20 and value[t−1] ≤ 20; bearish when value[t] < 80 and value[t−1] ≥ 80. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Double smoothed stochastic returns into the zone it left.
- `smi.level_exit` — Bullish when value[t] > -40 and value[t−1] ≤ -40; bearish when value[t] < 40 and value[t−1] ≥ 40. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Stochastic momentum index returns into the zone it left.
- `ebsw.level_exit` — Bullish when value[t] > -0.9 and value[t−1] ≤ -0.9; bearish when value[t] < 0.9 and value[t−1] ≥ 0.9. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Even better sinewave returns into the zone it left.
- `bbpb.level_exit` — Bullish when value[t] > 0 and value[t−1] ≤ 0; bearish when value[t] < 1 and value[t−1] ≥ 1. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Bollinger %B returns into the zone it left.
- `zscore.level_exit` — Bullish when value[t] > -2 and value[t−1] ≤ -2; bearish when value[t] < 2 and value[t−1] ≥ 2. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Z-score returns into the zone it left.
- `vzo.level_exit` — Bullish when value[t] > -40 and value[t−1] ≤ -40; bearish when value[t] < 40 and value[t−1] ≥ 40. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Volume zone oscillator returns into the zone it left.
- `pzo.level_exit` — Bullish when value[t] > -40 and value[t−1] ≤ -40; bearish when value[t] < 40 and value[t−1] ≥ 40. Levels are configurable. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved. Invalidation: Price zone oscillator returns into the zone it left.
- `roc.zero_cross` — Bullish when roc[t] > 0 and roc[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `mom.zero_cross` — Bullish when mom[t] > 0 and mom[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `ao.zero_cross` — Bullish when ao[t] > 0 and ao[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `ao.saucer` — Bullish when ao[t] < 0, ao[t] > ao[t−1] and ao[t−1] ≤ ao[t−2]; bearish in reverse (a simplified saucer). Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `ac.zero_cross` — Bullish when ac[t] > 0 and ac[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `trix.zero_cross` — Bullish when trix[t] > 0 and trix[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `tsi.line_cross` — Bullish when tsi[t] > signal[t] and tsi[t−1] ≤ signal[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `rvgi.line_cross` — Bullish when rvi[t] > signal[t] and rvi[t−1] ≤ signal[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `kst.line_cross` — Bullish when kst[t] > signal[t] and kst[t−1] ≤ signal[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `pmo.line_cross` — Bullish when pmo[t] > signal[t] and pmo[t−1] ≤ signal[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `ppo.line_cross` — Bullish when ppo[t] > signal[t] and ppo[t−1] ≤ signal[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `fisher.line_cross` — Bullish when fisher[t] > trigger[t] and fisher[t−1] ≤ trigger[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `cybercycle.line_cross` — Bullish when cycle[t] > trigger[t] and cycle[t−1] ≤ trigger[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `itrend.line_cross` — The trigger (2·IT − IT[2], a leading line) crosses above the trendline for bullish and below for bearish. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `coppock.zero_cross` — Bullish when cc[t] > 0 and cc[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `cfo.zero_cross` — Bullish when cfo[t] > 0 and cfo[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `dti.zero_cross` — Bullish when dti[t] > 0 and dti[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `qstick.zero_cross` — Bullish when qstick[t] > 0 and qstick[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `lrslope.zero_cross` — Bullish when slope[t] > 0 and slope[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `pfe.zero_cross` — Bullish when pfe[t] > 0 and pfe[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `tdi.zero_cross` — The TDI line measures trend strength (positive when trending), not direction; its signed direction output (sum of n-bar momentum) crossing zero is the signal, kept only while TDI is at least 0. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `obv.ma_cross` — The OBV line crosses its own 20-bar simple moving average (accumulation / distribution turn). Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `adl.ma_cross` — The accumulation/distribution line crosses its own 20-bar simple moving average. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `cmf.zero_cross` — Bullish when cmf[t] > 0 and cmf[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `chaikinosc.zero_cross` — Bullish when co[t] > 0 and co[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `fi.zero_cross` — Bullish when fi[t] > 0 and fi[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `eom.zero_cross` — Bullish when eom[t] > 0 and eom[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `vfi.zero_cross` — Bullish when vfi[t] > 0 and vfi[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `twiggs.zero_cross` — Bullish when tmf[t] > 0 and tmf[t−1] ≤ 0; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `kvo.line_cross` — Bullish when kvo[t] > signal[t] and kvo[t−1] ≤ signal[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `pvo.line_cross` — Bullish when pvo[t] > signal[t] and pvo[t−1] ≤ signal[t−1]; bearish in reverse. Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `macd.signal_cross` — MACD line crosses its signal line. Uses the chart's MACD settings (defaults fast EMA 12, slow EMA 26, signal 9; all configurable). Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `macd.zero_cross` — MACD line crosses zero (fast EMA crosses slow EMA). Uses the chart's MACD settings (defaults fast EMA 12, slow EMA 26, signal 9; all configurable). Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `macd.hist_sign` — Histogram = MACD − signal, so its sign reversal happens on exactly the same bar as the signal-line crossover. Listed because it is requested; not counted as a separate method. Uses the chart's MACD settings (defaults fast EMA 12, slow EMA 26, signal 9; all configurable). Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `macd.hist_turn` — Bullish when h[t] < 0, h[t] > h[t−1] and h[t−1] ≤ h[t−2]; bearish in reverse. Earlier and noisier than the crossover. Uses the chart's MACD settings (defaults fast EMA 12, slow EMA 26, signal 9; all configurable). Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `macd.divergence` — Swing lows/highs are bars whose low/high is the extreme of the 3 bars on each side; the two most recent confirmed swings within 60 bars are compared with the MACD line at those bars. Uses the chart's MACD settings (defaults fast EMA 12, slow EMA 26, signal 9; all configurable). Dated at the bar that confirms the second swing (3 bars after it), never at the swing itself.
- `macd.signal_cross_trend` — Signal-line crossover kept only with the trend: buys while close > EMA(200), sells while close < EMA(200). Uses the chart's MACD settings (defaults fast EMA 12, slow EMA 26, signal 9; all configurable). Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `macd.signal_cross_volume` — Signal-line crossover kept only when the signal bar's volume is at least 1.5 × its 20-bar average. Unavailable without volume. Uses the chart's MACD settings (defaults fast EMA 12, slow EMA 26, signal 9; all configurable). Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
- `macd.signal_cross_mtf` — Signal-line crossover kept only when, on the last completed higher-timeframe bar (5 chart bars), MACD is on the same side of its signal line. Uses the chart's MACD settings (defaults fast EMA 12, slow EMA 26, signal 9; all configurable). Confirmed at the close of the signal bar; the signal is available from that bar's close and is never moved.
