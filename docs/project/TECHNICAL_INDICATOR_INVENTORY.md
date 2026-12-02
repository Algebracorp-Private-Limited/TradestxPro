# Technical indicator inventory

Generated 2026-12-01 from the unified registry (`services/quant-engine/app/indicators/registry.py`, specification `catalog.json` exported from the XChart SDK); do not edit by hand.

**Counting rule.** One row per mathematically distinct indicator. Parameter variants (RSI 9 vs RSI 14), aliases and extra output series (MACD's signal and histogram) are not counted separately. Patterns are counted separately from indicators.

| | Count |
|---|---|
| Distinct indicators | **121** |
| — Momentum | 24 |
| — Statistics | 23 |
| — Structure | 14 |
| — Trend | 25 |
| — Volatility | 18 |
| — Volume | 17 |
| Cross-validated (TypeScript = Python on all complete datasets) | 121 |
| Candlestick patterns (TA-Lib) | 61 |
| Chart patterns (deterministic, no look-ahead) | 19 |

**Target gap.** The brief asks for 200 or more distinct indicators. There are 121 today, so 79 short. Candidates for the next tranche, each to be added with a formula, a TypeScript implementation and cross-validation, never as a parameter variant:
- **Trend:** FRAMA, Ehlers Instantaneous Trendline, Linear-Regression Forecast Oscillator.
- **Momentum:** Pring Special K, Relative Momentum Index, Inertia, Ehlers Center of Gravity.
- **Volatility:** EWMA volatility, GARCH(1,1) conditional volatility, Starc bands, volatility percentile rank.
- **Volume:** Volume Profile (OHLCV approximation, labelled as such), Market Facilitation Index, Twiggs Money Flow, Accumulative Swing Index.
- **Statistics:** ADF/KPSS stationarity, Engle-Granger cointegration, rolling information ratio, Calmar ratio.
- **Structure:** supply/demand zones, gap detection, previous-week and previous-month levels.

**Order flow.** Order-flow and true volume-profile measures need trade-level data, which the platform does not have. They will be labelled as OHLCV approximations if built.

## Registry

| Id | Name | Category | Inputs | Parameters (default [min–max]) | Outputs | Warm-up at defaults | Formula | Conventions / repaint | Validation |
|---|---|---|---|---|---|---|---|---|---|
| `ac` | Accelerator Oscillator | Momentum | high, low | fast=5 [1–500], slow=34 [1–500], signal=5 [1–500] | ac | 37 | AC = AO − SMA(AO, 5). | — | cross-validated |
| `ao` | Awesome Oscillator | Momentum | high, low | fast=5 [1–500], slow=34 [1–500] | ao | 33 | AO = SMA(hl2, 5) − SMA(hl2, 34). | — | cross-validated |
| `bop` | Balance of Power | Momentum | open, high, low, close | smooth=14 [1–500] | bop | 13 | BOP = SMA((C − O)/(H − L), k); a bar with H = L contributes 0. | — | cross-validated |
| `cci` | Commodity Channel Index | Momentum | high, low, close | length=20 [1–500] | cci | 19 | CCI = (TP − SMA(TP))/(0.015·mean absolute deviation), TP = (H+L+C)/3. | — | cross-validated |
| `cmo` | Chande Momentum Oscillator | Momentum | close | length=9 [1–500] | cmo | 9 | CMO = 100·(Σup − Σdown)/(Σup + Σdown) over n changes (0 when there is no movement). | — | cross-validated |
| `coppock` | Coppock Curve | Momentum | close | wma=10 [1–500], long=14 [1–500], short=11 [1–500] | cc | 23 | Coppock = WMA(ROC(x, long) + ROC(x, short), w). | — | cross-validated |
| `crsi` | Connors RSI | Momentum | close | rsi=3 [1–500], streak=2 [1–500], rank=100 [1–500] | crsi | 101 | CRSI = (RSI(C, a) + RSI(streak, b) + PercentRank(ROC(C,1), c))/3; streak = consecutive up (+) / down (−) closes, 0 when unchanged; PercentRank = % of the previous c values below the current one. | — | cross-validated |
| `demarker` | DeMarker | Momentum | high, low | length=14 [1–500] | dem | 14 | DeMax = max(H − H[1], 0), DeMin = max(L[1] − L, 0); DeM = SMA(DeMax)/(SMA(DeMax) + SMA(DeMin)) (0.5 when both are 0). | — | cross-validated |
| `dpo` | Detrended Price Oscillator | Momentum | close | length=20 [1–500] | dpo | 19 | DPO = x[⌊n/2⌋+1] − SMA(x, n). | Causal form: compares the price ⌊n/2⌋+1 bars ago with the current SMA, so no future data is used. | cross-validated |
| `elderray` | Elder Ray Index | Momentum | high, low, close | length=13 [1–500] | bull, bear | 12 | Bull = H − EMA(C, n); Bear = L − EMA(C, n). | — | cross-validated |
| `fisher` | Fisher Transform | Momentum | high, low | length=9 [1–500] | fisher, trigger | 8 | v = 0.66·((hl2 − LL)/(HH − LL) − 0.5) + 0.67·v[1], clamped to ±0.999; F = 0.5·ln((1+v)/(1−v)) + 0.5·F[1]; Trigger = F[1]. | HH = LL gives a normalised value of 0.5 (v carried). | cross-validated |
| `kst` | Know Sure Thing | Momentum | close | signal=9 [1–500] | kst, signal | 44 | KST = SMA(ROC10,10) + 2·SMA(ROC15,10) + 3·SMA(ROC20,10) + 4·SMA(ROC30,15); Signal = SMA(KST, 9). | — | cross-validated |
| `macd` | MACD | Momentum | close | fast=12 [1–500], slow=26 [1–500], signal=9 [1–500] | hist, macd, signal | 25 | MACD = EMA(f) − EMA(s); Signal = EMA(MACD, k); Hist = MACD − Signal. | — | cross-validated |
| `mom` | Momentum | Momentum | close | length=10 [1–500] | mom | 10 | MOM = x − x[n]. | — | cross-validated |
| `ppo` | Percentage Price Oscillator | Momentum | close | fast=12 [1–500], slow=26 [1–500], signal=9 [1–500] | hist, ppo, signal | 25 | PPO = 100·(EMA(x,f) − EMA(x,s))/EMA(x,s); Signal = EMA(PPO, k); Hist = PPO − Signal. | — | cross-validated |
| `roc` | Rate of Change | Momentum | close | length=12 [1–500] | roc | 12 | ROC = 100·(x − x[n])/x[n]. | — | cross-validated |
| `rsi` | Relative Strength Index | Momentum | close | length=14 [1–500], ob=70 [50–100], os=30 [0–50] | rsi | 14 | RSI = 100 − 100/(1 + RMA(up,n)/RMA(down,n)), Wilder smoothing. | — | cross-validated |
| `rvgi` | Relative Vigor Index | Momentum | open, high, low, close | length=10 [1–500] | rvi, signal | 12 | num = (co + 2co[1] + 2co[2] + co[3])/6, co = C − O; den likewise with H − L; RVI = Σnum/Σden (n); Signal = (RVI + 2RVI[1] + 2RVI[2] + RVI[3])/6. | — | cross-validated |
| `stc` | Schaff Trend Cycle | Momentum | close | fast=23 [1–500], slow=50 [1–500], cycle=10 [1–500], factor=0.5 [0.01–1] | stc | 87 (data-dependent) | MACD = EMA(f) − EMA(s); F1 = stoch(MACD, c), PF = PF[1] + f·(F1 − PF[1]); F2 = stoch(PF, c); STC = STC[1] + f·(F2 − STC[1]). | stoch(v, c) = 100·(v − LL)/(HH − LL); when HH = LL the previous stochastic value is kept. PF and STC are seeded with their first stochastic value. | cross-validated |
| `stoch` | Stochastic | Momentum | high, low, close | k=14 [1–500], smooth=3 [1–500], d=3 [1–500] | k, d | 15 | %K raw = 100·(C − LL)/(HH − LL) (50 when HH = LL); %K = SMA(raw, smooth); %D = SMA(%K, d). | — | cross-validated |
| `stochrsi` | Stochastic RSI | Momentum | close | rsi=14 [1–500], stoch=14 [1–500], k=3 [1–500], d=3 [1–500] | k, d | 29 | S = 100·(RSI − LL(RSI,m))/(HH(RSI,m) − LL(RSI,m)) (50 when the range is 0); %K = SMA(S,k); %D = SMA(%K,d). | — | cross-validated |
| `tsi` | True Strength Index | Momentum | close | long=25 [1–500], short=13 [1–500], signal=13 [1–500] | tsi, signal | 37 | m = x − x[1]; TSI = 100·EMA(EMA(m,r),s)/EMA(EMA(\|m\|,r),s); Signal = EMA(TSI, k). | — | cross-validated |
| `uo` | Ultimate Oscillator | Momentum | high, low, close | fast=7 [1–500], mid=14 [1–500], slow=28 [1–500] | uo | 28 | BP = C − min(L, C[1]); TR = max(H, C[1]) − min(L, C[1]); A_k = ΣBP/ΣTR (k bars); UO = 100·(4A₁ + 2A₂ + A₃)/7. | Starts at the second bar (needs C[1]). | cross-validated |
| `willr` | Williams %R | Momentum | high, low, close | length=14 [1–500] | wr | 13 | %R = −100·(HH − C)/(HH − LL) (−50 when HH = LL). | — | cross-validated |
| `alpha` | Rolling Alpha (Jensen) | Statistics | close, benchmark | length=60 [3–500], rf=0 [-100–100], periods=252 [1–1e+06] | alpha | 60 | α = [mean(r − rf/P) − β·mean(rb − rf/P)]·P·100. | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). Requires a benchmark series: call chart.setBenchmarkSeries(series) first. Bars where the benchmark has no value are skipped by the window (a missing value restarts it). | cross-validated |
| `autocorr` | Rolling Autocorrelation | Statistics | close | length=30 [4–500], lag=1 [1–100] | ac | 31 | Pearson correlation of (r_t, r_{t−L}) over the last n pairs of returns. | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). | cross-validated |
| `beta` | Rolling Beta | Statistics | close, benchmark | length=60 [3–500] | beta | 60 | β = cov(r, rb)/var(rb) over n returns. | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). Requires a benchmark series: call chart.setBenchmarkSeries(series) first. Bars where the benchmark has no value are skipped by the window (a missing value restarts it). | cross-validated |
| `correl` | Rolling Correlation | Statistics | close, benchmark | length=20 [3–500] | corr | 20 | ρ = cov(a, b)/(σa·σb) over n bars of returns (or prices). | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). Requires a benchmark series: call chart.setBenchmarkSeries(series) first. Bars where the benchmark has no value are skipped by the window (a missing value restarts it). | cross-validated |
| `covar` | Rolling Covariance | Statistics | close, benchmark | length=20 [3–500] | cov | 20 | cov = Σ(a − ā)(b − b̄)/(n − 1). | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). Requires a benchmark series: call chart.setBenchmarkSeries(series) first. Bars where the benchmark has no value are skipped by the window (a missing value restarts it). | cross-validated |
| `er` | Efficiency Ratio | Statistics | close | length=10 [1–500] | er | 10 | ER = \|x − x[n]\| / Σ\|x_k − x_{k−1}\| over n changes (0 when there is no movement). | — | cross-validated |
| `hurst` | Rolling Hurst Exponent | Statistics | close | length=128 [32–2000] | h | 128 | For chunk sizes s = 8, 16, 32, … ≤ n/2: average R/S over non-overlapping chunks of the window's log returns; H = slope of log(R/S) on log(s). | — | cross-validated |
| `kurtosis` | Rolling Kurtosis | Statistics | close | length=30 [4–500] | kurt | 29 | g2 = m4/m2² − 3 (population moments; NaN when m2 = 0). | — | cross-validated |
| `linreg` | Linear Regression | Statistics | close | length=20 [2–500] | lr | 19 | Fit y = a + b·t to the last n values (t = 0 oldest … n−1 current); LinReg = a + b·(n−1). | — | cross-validated |
| `lrchannel` | Linear Regression Channel | Statistics | close | length=50 [3–500], mult=2 [0.1–10] | upper, mid, lower | 49 | Mid = LinReg; σ = √(Σresidual²/n); Upper/Lower = Mid ± k·σ. | — | cross-validated |
| `lrintercept` | Linear Regression Intercept | Statistics | close | length=20 [2–500] | icpt | 19 | a = (Σy − b·Σt)/n with t = 0 at the oldest bar. | The intercept is anchored at the start of the window (t = 0), not at the current bar. | cross-validated |
| `lrslope` | Linear Regression Slope | Statistics | close | length=20 [2–500] | slope | 19 | b = (nΣty − ΣtΣy)/(nΣt² − (Σt)²). | — | cross-validated |
| `maxdd` | Rolling Maximum Drawdown | Statistics | close | length=252 [2–5000] | mdd | 251 | MDD = min over the window of 100·(x_t / max_{s≤t} x_s − 1), peaks taken inside the window. | — | cross-validated |
| `meandev` | Mean Absolute Deviation | Statistics | close | length=20 [1–500] | mad | 19 | MAD = Σ\|x − mean\|/n. | — | cross-validated |
| `median` | Rolling Median | Statistics | close | length=20 [1–500] | median | 19 | Middle value of the sorted window (mean of the two middle values for even n). | — | cross-validated |
| `percentile` | Rolling Percentile | Statistics | close | length=20 [1–500], q=90 [0–100] | pct | 19 | Linear interpolation between order statistics at rank (n − 1)·q/100. | — | cross-validated |
| `r2` | Coefficient of Determination | Statistics | close | length=20 [3–500] | r2 | 19 | R² = 1 − SSres/SStot (NaN when SStot = 0). | — | cross-validated |
| `sharpe` | Rolling Sharpe Ratio | Statistics | close | length=252 [3–5000], rf=0 [-100–100], periods=252 [1–1e+06] | sharpe | 252 | S = mean(r − rf/P)/sd(r)·√P (sample sd, n − 1). | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). | cross-validated |
| `skew` | Rolling Skewness | Statistics | close | length=30 [3–500] | skew | 29 | g1 = m3/m2^1.5 (population moments; NaN when m2 = 0). | — | cross-validated |
| `sortino` | Rolling Sortino Ratio | Statistics | close | length=252 [3–5000], rf=0 [-100–100], periods=252 [1–1e+06] | sortino | 252 | So = mean(r − rf/P)/DD·√P, DD = √(Σ min(r − rf/P, 0)²/n). | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). | cross-validated |
| `stderr` | Standard Error of Regression | Statistics | close | length=20 [3–500] | se | 19 | SE = √(SSres/(n − 2)). | — | cross-validated |
| `variance` | Rolling Variance | Statistics | close | length=20 [2–500] | var | 19 | Var = Σ(x − mean)²/n (population). | — | cross-validated |
| `zscore` | Rolling Z-Score | Statistics | close | length=20 [2–500] | z | 19 | Z = (x − mean)/σ, population σ over n bars (NaN when σ = 0). | — | cross-validated |
| `camarilla` | Camarilla Pivot Points | Structure | time, open, high, low, close | — | p, r1, s1, r2, s2, r3, s3, r4, s4 | 1 | R/Sₖ = C ± 1.1·(H − L)/{12, 6, 4, 2}; P = (H+L+C)/3. | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `cpr` | Central Pivot Range | Structure | time, open, high, low, close | — | pivot, bc, tc | 1 | Pivot = (H+L+C)/3; BC = (H+L)/2; TC = 2·Pivot − BC. | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `demark` | DeMark Pivot Points | Structure | time, open, high, low, close | — | p, r1, s1 | 1 | X = 2H + L + C if C > O; H + 2L + C if C < O; H + L + 2C otherwise; P = X/4; R1 = X/2 − L; S1 = X/2 − H. | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `fibpivots` | Fibonacci Pivot Points | Structure | time, open, high, low, close | — | p, r1, s1, r2, s2, r3, s3 | 1 | P = (H+L+C)/3; R/Sₖ = P ± {0.382, 0.618, 1}·(H − L). | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `fractals` | Fractal Highs and Lows | Structure | high, low | bars=2 [1–20] | up, down | 4 (data-dependent) | A high H[n] strictly greater than the n highs on each side is a fractal high; shown at the current bar with value H[n]. Lows likewise. | Never repaints: a fractal appears only once the n bars after it exist, on the confirming bar. | cross-validated |
| `highesthigh` | Highest High | Structure | high | length=20 [1–500] | hh | 19 | HH = max(H, n). | — | cross-validated |
| `lowestlow` | Lowest Low | Structure | low | length=20 [1–500] | ll | 19 | LL = min(L, n). | — | cross-validated |
| `openingrange` | Opening Range | Structure | time, high, low | minutes=15 [1–600] | high, low | 0 | From the session's first bar until first-bar time + N minutes: running high/low (provisional while the range is forming); afterwards the final range is carried for the rest of the session. | Values during the first N minutes are provisional (the range is still forming); they never change once the window has passed. | cross-validated |
| `pivots` | Standard Pivot Points | Structure | time, open, high, low, close | — | p, r1, s1, r2, s2, r3, s3 | 1 | P = (H+L+C)/3; R1 = 2P − L; S1 = 2P − H; R2 = P + (H − L); S2 = P − (H − L); R3 = H + 2(P − L); S3 = L − 2(H − P). | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `prevhl` | Previous Period High/Low | Structure | time, open, high, low, close | — | high, low, close | 1 | Previous completed period's high, low and close. | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `pricechannel` | Price Channel | Structure | high, low | length=20 [1–500] | upper, lower | 20 | Upper = max(H[1…n]); Lower = min(L[1…n]) — the current bar is excluded so a breakout can be seen. | — | cross-validated |
| `swings` | Swing Highs and Lows | Structure | high, low | left=5 [1–50], right=5 [1–50] | high, low | 14 (data-dependent) | A bar is a swing high when its high exceeds the `left` highs before and the `right` highs after it; the level is carried forward from the confirming bar. | Never repaints: levels change only on the bar that confirms a new swing (`right` bars later). | cross-validated |
| `woodie` | Woodie Pivot Points | Structure | time, open, high, low, close | — | p, r1, s1, r2, s2 | 1 | P = (H + L + 2C)/4; R1 = 2P − L; S1 = 2P − H; R2 = P + (H − L); S2 = P − (H − L). | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `zigzag` | Zig Zag | Structure | high, low, close | deviation=5 [0.01–100] | confirmed, provisional | 19 (data-dependent) | Tracks the running extreme of the current leg; a swing is confirmed when price reverses by the deviation % from that extreme. | Uses highs for up-legs and lows for down-legs; the first leg direction is set by the first deviation-sized move from the first close. The classic Zig Zag repaints its last leg. Here `confirmed` only changes when a swing is confirmed (never rewritten) and `provisional` shows the current leg's extreme, which may still move. | cross-validated |
| `adx` | ADX / DMI | Trend | high, low, close | length=14 [1–500] | adx, pdi, mdi | 14 | ±DI = 100·RMA(±DM)/RMA(TR); DX = 100·\|+DI − −DI\|/(+DI + −DI); ADX = RMA(DX). | — | cross-validated |
| `alma` | Arnaud Legoux Moving Average | Trend | close | length=9 [1–500], offset=0.85 [0–1], sigma=6 [0.1–50] | alma | 8 | w_k = exp(−(k − m)² / (2s²)), m = offset·(n−1), s = n/σ, k = 0 (oldest) … n−1; ALMA = Σ w_k·x_k / Σ w_k. | — | cross-validated |
| `aroon` | Aroon | Trend | high, low | length=14 [1–500] | up, down | 14 | Up = 100·(n − bars since highest high of the last n+1 bars)/n; Down likewise with the lowest low. | Ties: the most recent extreme counts. | cross-validated |
| `aroonosc` | Aroon Oscillator | Trend | high, low | length=14 [1–500] | osc | 14 | Aroon Up − Aroon Down (see Aroon). | — | cross-validated |
| `chandelier` | Chandelier Exit | Trend | high, low, close | length=22 [1–500], mult=3 [0.1–10] | long, short | 21 | Long = HH(n) − m·ATR(n); Short = LL(n) + m·ATR(n). | — | cross-validated |
| `ckstop` | Chande Kroll Stop | Trend | high, low, close | p=10 [1–500], x=1 [0.1–10], q=9 [1–500] | long, short | 17 | fh = HH(p) − x·ATR(p), fl = LL(p) + x·ATR(p); stop short = HH(fh, q); stop long = LL(fl, q). | — | cross-validated |
| `dema` | Double Exponential Moving Average | Trend | close | length=20 [1–500] | dema | 38 | DEMA = 2·EMA(x,n) − EMA(EMA(x,n),n); EMAs seeded with an SMA of the first n values. | — | cross-validated |
| `ema` | Exponential Moving Average | Trend | close | length=20 [1–500] | ema | 19 | EMA = α·x + (1 − α)·EMA[1], α = 2/(n+1), seeded with the SMA of the first n values. | — | cross-validated |
| `envelopes` | Moving Average Envelopes | Trend | close | length=20 [1–500], percent=2.5 [0.01–50] | upper, mid, lower | 19 | Mid = SMA(x,n); Upper = Mid·(1 + p/100); Lower = Mid·(1 − p/100). | — | cross-validated |
| `hma` | Hull Moving Average | Trend | close | length=21 [1–500] | hma | 23 | HMA = WMA(2·WMA(x, n/2) − WMA(x, n), √n). | — | cross-validated |
| `ichimoku` | Ichimoku Cloud | Trend | high, low | conv=9 [1–500], base=26 [1–500], spanB=52 [1–500], disp=26 [1–500] | tenkan, kijun, spanA, spanB | 8 | Tenkan/Kijun/Span B = (HH + LL)/2 over 9/26/52; Span A = (Tenkan + Kijun)/2; spans plotted displacement − 1 bars ahead; Chikou = close plotted displacement − 1 bars back. | Projected spans occupy future slots without candles; Chikou is a lagging display of past closes. | cross-validated |
| `kama` | Kaufman Adaptive Moving Average | Trend | close | length=10 [1–500], fast=2 [1–500], slow=30 [1–500] | kama | 10 | ER = \|x − x[n]\| / Σ\|Δx\| (n bars); SC = (ER·(2/(fast+1) − 2/(slow+1)) + 2/(slow+1))²; KAMA = KAMA[1] + SC·(x − KAMA[1]). | Seeded with x at the bar before the first efficiency ratio (bar n−1); ER = 0 when Σ\|Δx\| = 0. | cross-validated |
| `mcginley` | McGinley Dynamic | Trend | close | length=14 [1–500] | md | 13 | MD = MD[1] + (x − MD[1]) / (n · (x / MD[1])⁴); seeded with EMA(x, n) at its first value. | — | cross-validated |
| `psar` | Parabolic SAR | Trend | high, low | step=0.02 [0.001–1], max=0.2 [0.01–1] | sar | 1 (data-dependent) | SAR = SAR[1] + AF·(EP − SAR[1]); AF starts at step, +step on each new extreme, capped at max; reverses when price crosses the SAR. | — | cross-validated |
| `sma` | Simple Moving Average | Trend | close | length=20 [1–500] | sma | 19 | SMA = Σx/n over the last n values. | — | cross-validated |
| `smma` | Smoothed Moving Average (RMA) | Trend | close | length=14 [1–500] | smma | 13 | SMMA = (SMMA[1]·(n−1) + x)/n, seeded with SMA(x,n). | — | cross-validated |
| `supertrend` | Supertrend | Trend | high, low, close | length=10 [1–500], mult=3 [0.1–10] | up, down | 9 | Bands = hl2 ± m·ATR(n) with trailing rules; the line follows the lower band in an uptrend and the upper band in a downtrend; direction flips when the close crosses the active band. | — | cross-validated |
| `t3` | Tillson T3 Moving Average | Trend | close | length=5 [1–500], vfactor=0.7 [0–1] | t3 | 24 | e1…e6 = chained EMA(n); T3 = c1·e6 + c2·e5 + c3·e4 + c4·e3 with c1 = −v³, c2 = 3v² + 3v³, c3 = −6v² − 3v − 3v³, c4 = 1 + 3v + v³ + 3v². | — | cross-validated |
| `tema` | Triple Exponential Moving Average | Trend | close | length=20 [1–500] | tema | 57 | TEMA = 3·E1 − 3·E2 + E3, E1 = EMA(x,n), E2 = EMA(E1,n), E3 = EMA(E2,n). | — | cross-validated |
| `trima` | Triangular Moving Average | Trend | close | length=20 [1–500] | trima | 19 | TRIMA = SMA(SMA(x, ⌈n/2⌉), ⌊n/2⌋ + 1). | — | cross-validated |
| `trix` | TRIX | Trend | close | length=15 [1–500] | trix | 43 | E3 = EMA(EMA(EMA(x,n),n),n); TRIX = 100·(E3 − E3[1]) / E3[1]. | — | cross-validated |
| `vidya` | Variable Index Dynamic Average | Trend | close | length=14 [1–500], cmo=9 [1–500] | vidya | 9 | α = 2/(n+1); k = \|CMO(x, m)\|/100; VIDYA = α·k·x + (1 − α·k)·VIDYA[1]. | Seeded with x at the first bar where the CMO exists. | cross-validated |
| `vortex` | Vortex Indicator | Trend | high, low, close | length=14 [1–500] | plus, minus | 14 | VM+ = \|H − L[1]\|, VM− = \|L − H[1]\|; VI± = Σ VM± / Σ TR over n bars. | — | cross-validated |
| `wma` | Weighted Moving Average | Trend | close | length=20 [1–500] | wma | 19 | WMA = Σ (n − k)·x[k] / (n(n+1)/2), k = 0 newest. | — | cross-validated |
| `zlema` | Zero-Lag EMA | Trend | close | length=20 [1–500] | zlema | 28 | lag = ⌊(n−1)/2⌋; ZLEMA = EMA(x + (x − x[lag]), n). | — | cross-validated |
| `atr` | Average True Range | Volatility | high, low, close | length=14 [1–500] | atr | 13 | ATR = RMA(TR, n), TR = max(H − L, \|H − C[1]\|, \|L − C[1]\|). | — | cross-validated |
| `bb` | Bollinger Bands | Volatility | close | length=20 [1–500], mult=2 [0.1–10] | upper, mid, lower | 19 | Mid = SMA(x,n); Upper/Lower = Mid ± m·σ (population σ). | — | cross-validated |
| `bbpb` | Bollinger %B | Volatility | close | length=20 [1–500], mult=2 [0.1–10] | pb | 19 | %B = (x − Lower)/(Upper − Lower) (NaN when the bands coincide). | — | cross-validated |
| `bbw` | Bollinger Bandwidth | Volatility | close | length=20 [1–500], mult=2 [0.1–10] | bbw | 19 | BBW = (Upper − Lower)/Middle, bands = SMA ± m·σ (population σ). | — | cross-validated |
| `chaikinvol` | Chaikin Volatility | Volatility | high, low | ema=10 [1–500], roc=10 [1–500] | cv | 19 | E = EMA(H − L, n); CV = 100·(E − E[m])/E[m]. | — | cross-validated |
| `chop` | Choppiness Index | Volatility | high, low, close | length=14 [2–500] | chop | 13 | CHOP = 100·log10(Σ TR / (HH − LL)) / log10(n) over n bars (TR of the first bar = H − L). | — | cross-validated |
| `donchian` | Donchian Channels | Volatility | high, low | length=20 [1–500] | upper, mid, lower | 19 | Upper = HH(H,n); Lower = LL(L,n); Mid = (Upper + Lower)/2. | — | cross-validated |
| `garmanklass` | Garman-Klass Volatility | Volatility | open, high, low, close | length=20 [1–500], periods=252 [1–1e+06] | vol | 19 | σ² = (1/n)·Σ[0.5·ln(H/L)² − (2 ln 2 − 1)·ln(C/O)²]; annualised. | Annualised as σ·√P·100, where P (periods per year) is a parameter: 252 for daily bars by default; set it for your bar size (e.g. 252·375 for NSE 1-minute bars). | cross-validated |
| `hv` | Historical Volatility | Volatility | close | length=20 [1–500], periods=252 [1–1e+06] | hv | 20 | r = ln(C/C[1]); HV = sd(r, n; sample, n−1)·√P·100. | Annualised as σ·√P·100, where P (periods per year) is a parameter: 252 for daily bars by default; set it for your bar size (e.g. 252·375 for NSE 1-minute bars). | cross-validated |
| `keltner` | Keltner Channels | Volatility | high, low, close | length=20 [1–500], mult=2 [0.1–10], atr=10 [1–500] | upper, mid, lower | 19 | Mid = EMA(C,n); Upper/Lower = Mid ± m·ATR(atr) (Wilder). | — | cross-validated |
| `massindex` | Mass Index | Volatility | high, low | ema=9 [1–500], length=25 [1–500] | mi | 40 | R = EMA(H − L, 9)/EMA(EMA(H − L, 9), 9); MI = Σ R over 25 bars. | — | cross-validated |
| `natr` | Normalized ATR | Volatility | high, low, close | length=14 [1–500] | natr | 13 | NATR = 100·ATR(n)/C (Wilder ATR). | — | cross-validated |
| `parkinson` | Parkinson Volatility | Volatility | high, low | length=20 [1–500], periods=252 [1–1e+06] | vol | 19 | σ² = Σ ln(H/L)² / (4·n·ln 2); annualised σ·√P·100. | Annualised as σ·√P·100, where P (periods per year) is a parameter: 252 for daily bars by default; set it for your bar size (e.g. 252·375 for NSE 1-minute bars). | cross-validated |
| `rogerssatchell` | Rogers-Satchell Volatility | Volatility | open, high, low, close | length=20 [1–500], periods=252 [1–1e+06] | vol | 19 | σ² = (1/n)·Σ[ln(H/C)·ln(H/O) + ln(L/C)·ln(L/O)]; annualised. | Annualised as σ·√P·100, where P (periods per year) is a parameter: 252 for daily bars by default; set it for your bar size (e.g. 252·375 for NSE 1-minute bars). | cross-validated |
| `rvol` | Relative Volatility Index | Volatility | close | std=10 [1–500], length=14 [1–500] | rvi | 22 | u = σ(x,10) if x > x[1] else 0; d = σ(x,10) if x < x[1] else 0; RVI = 100·EMA(u,14)/(EMA(u,14) + EMA(d,14)). | Population σ; EMA smoothing (Dorsey 1993); 50 when both averages are 0. | cross-validated |
| `stddev` | Standard Deviation | Volatility | close | length=20 [1–500] | sd | 19 | σ = √(Σ(x − mean)²/n) (population, same convention as Bollinger Bands). | — | cross-validated |
| `ulcer` | Ulcer Index | Volatility | close | length=14 [1–500] | ui | 26 | D = 100·(x − HH(x,n))/HH(x,n); UI = √(Σ D²/n). | — | cross-validated |
| `yangzhang` | Yang-Zhang Volatility | Volatility | open, high, low, close | length=20 [2–500], periods=252 [1–1e+06] | vol | 20 | σ² = σo² + k·σc² + (1 − k)·σrs², k = 0.34/(1.34 + (n+1)/(n−1)); σo² = sample var of ln(O/C[1]); σc² = sample var of ln(C/O); σrs² = mean RS term. | Annualised as σ·√P·100, where P (periods per year) is a parameter: 252 for daily bars by default; set it for your bar size (e.g. 252·375 for NSE 1-minute bars). | cross-validated |
| `adl` | Accumulation/Distribution | Volume | high, low, close, volume | — | adl | 0 | A/D = Σ MFM·V since the first bar. | — | cross-validated |
| `avwap` | Anchored VWAP | Volume | time, high, low, close, volume | anchor=0 [0–1e+11] | avwap | 0 (data-dependent) | AVWAP = Σ(hlc3·V)/ΣV from the first bar at or after the anchor; the typical price while ΣV = 0. | — | cross-validated |
| `chaikinosc` | Chaikin Oscillator | Volume | high, low, close, volume | fast=3 [1–500], slow=10 [1–500] | co | 9 | CO = EMA(A/D, 3) − EMA(A/D, 10). | — | cross-validated |
| `cmf` | Chaikin Money Flow | Volume | high, low, close, volume | length=20 [1–500] | cmf | 19 | MFM = ((C − L) − (H − C))/(H − L) (0 when H = L); CMF = Σ(MFM·V)/ΣV over n bars (NaN when ΣV = 0). | — | cross-validated |
| `eom` | Ease of Movement | Volume | high, low, volume | length=14 [1–500], divisor=10000 [1–1e+12] | eom | 14 | EMV = (hl2 − hl2[1]) / ((V/div)/(H − L)); EOM = SMA(EMV, n). A bar with V = 0 or H = L gives 0. | — | cross-validated |
| `fi` | Force Index | Volume | close, volume | length=13 [1–500] | fi | 13 | FI = EMA((C − C[1])·V, n). | — | cross-validated |
| `kvo` | Klinger Volume Oscillator | Volume | high, low, close, volume | fast=34 [1–500], slow=55 [1–500], signal=13 [1–500] | kvo, signal | 55 | trend = +1 if hlc3 > hlc3[1] else −1; dm = H − L; cm = cm[1] + dm if trend = trend[1] else dm[1] + dm; VF = V·\|2·dm/cm − 1\|·trend·100; KVO = EMA(VF,34) − EMA(VF,55); Signal = EMA(KVO,13). | VF is 0 when cm = 0; the first bar starts with cm = dm. | cross-validated |
| `mfi` | Money Flow Index | Volume | high, low, close, volume | length=14 [1–500] | mfi | 14 | MFI = 100 − 100/(1 + Σpositive flow/Σnegative flow), flow = TP·V. | — | cross-validated |
| `nvi` | Negative Volume Index | Volume | close, volume | start=1000 [1–1e+09] | nvi | 0 | NVI = NVI[1]·(1 + (C − C[1])/C[1]) when V < V[1], else NVI[1]; starts at 1000. | — | cross-validated |
| `obv` | On-Balance Volume | Volume | close, volume | — | obv | 0 | OBV = Σ ±V by close direction (0 when unchanged). | — | cross-validated |
| `pvi` | Positive Volume Index | Volume | close, volume | start=1000 [1–1e+09] | pvi | 0 | PVI = PVI[1]·(1 + (C − C[1])/C[1]) when V > V[1], else PVI[1]; starts at 1000. | — | cross-validated |
| `pvo` | Percentage Volume Oscillator | Volume | volume | fast=12 [1–500], slow=26 [1–500], signal=9 [1–500] | hist, pvo, signal | 25 | PVO = 100·(EMA(V,12) − EMA(V,26))/EMA(V,26); Signal = EMA(PVO,9); Hist = PVO − Signal. | — | cross-validated |
| `pvt` | Price Volume Trend | Volume | close, volume | — | pvt | 0 | PVT = Σ V·(C − C[1])/C[1] (first bar contributes 0). | — | cross-validated |
| `volosc` | Volume Oscillator | Volume | volume | fast=5 [1–500], slow=10 [1–500] | vo | 9 | VO = 100·(EMA(V,f) − EMA(V,s))/EMA(V,s). | — | cross-validated |
| `vroc` | Volume Rate of Change | Volume | volume | length=14 [1–500] | vroc | 14 | VROC = 100·(V − V[n])/V[n] (NaN when V[n] = 0). | — | cross-validated |
| `vwap` | VWAP | Volume | time, high, low, close, volume | offset=0 [-500–500], mult1=1 [0–50], mult2=2 [0–50], mult3=3 [0–50] | vwap, up1, lo1, up2, lo2, up3, lo3 | 0 | VWAP = Σ(src·V)/ΣV within each anchor period (IST session/week/month); bands = VWAP ± m·σ_vw or ± m%. | Anchors follow the India Standard Time calendar. | cross-validated |
| `vwma` | Volume-Weighted Moving Average | Volume | close, volume | length=20 [1–500] | vwma | 19 | VWMA = Σ(x·V)/ΣV over n bars (NaN when ΣV = 0). | — | cross-validated |

## Candlestick patterns

| Code | Name | Usual bias |
|---|---|---|
| `CDL2CROWS` | Two Crows | bearish |
| `CDL3BLACKCROWS` | Three Black Crows | bearish |
| `CDL3INSIDE` | Three Inside Up/Down | either |
| `CDL3LINESTRIKE` | Three-Line Strike | either |
| `CDL3OUTSIDE` | Three Outside Up/Down | either |
| `CDL3STARSINSOUTH` | Three Stars in the South | bullish |
| `CDL3WHITESOLDIERS` | Three White Soldiers | bullish |
| `CDLABANDONEDBABY` | Abandoned Baby | either |
| `CDLADVANCEBLOCK` | Advance Block | bearish |
| `CDLBELTHOLD` | Belt-hold | either |
| `CDLBREAKAWAY` | Breakaway | either |
| `CDLCLOSINGMARUBOZU` | Closing Marubozu | either |
| `CDLCONCEALBABYSWALL` | Concealing Baby Swallow | bullish |
| `CDLCOUNTERATTACK` | Counterattack | either |
| `CDLDARKCLOUDCOVER` | Dark Cloud Cover | bearish |
| `CDLDOJI` | Doji | indecision |
| `CDLDOJISTAR` | Doji Star | either |
| `CDLDRAGONFLYDOJI` | Dragonfly Doji | bullish |
| `CDLENGULFING` | Engulfing | either |
| `CDLEVENINGDOJISTAR` | Evening Doji Star | bearish |
| `CDLEVENINGSTAR` | Evening Star | bearish |
| `CDLGAPSIDESIDEWHITE` | Up/Down-gap Side-by-side White Lines | either |
| `CDLGRAVESTONEDOJI` | Gravestone Doji | bearish |
| `CDLHAMMER` | Hammer | bullish |
| `CDLHANGINGMAN` | Hanging Man | bearish |
| `CDLHARAMI` | Harami | either |
| `CDLHARAMICROSS` | Harami Cross | either |
| `CDLHIGHWAVE` | High-Wave Candle | indecision |
| `CDLHIKKAKE` | Hikkake | either |
| `CDLHIKKAKEMOD` | Modified Hikkake | either |
| `CDLHOMINGPIGEON` | Homing Pigeon | bullish |
| `CDLIDENTICAL3CROWS` | Identical Three Crows | bearish |
| `CDLINNECK` | In-Neck | bearish |
| `CDLINVERTEDHAMMER` | Inverted Hammer | bullish |
| `CDLKICKING` | Kicking | either |
| `CDLKICKINGBYLENGTH` | Kicking by Length | either |
| `CDLLADDERBOTTOM` | Ladder Bottom | bullish |
| `CDLLONGLEGGEDDOJI` | Long-Legged Doji | indecision |
| `CDLLONGLINE` | Long Line Candle | either |
| `CDLMARUBOZU` | Marubozu | either |
| `CDLMATCHINGLOW` | Matching Low | bullish |
| `CDLMATHOLD` | Mat Hold | either |
| `CDLMORNINGDOJISTAR` | Morning Doji Star | bullish |
| `CDLMORNINGSTAR` | Morning Star | bullish |
| `CDLONNECK` | On-Neck | bearish |
| `CDLPIERCING` | Piercing | bullish |
| `CDLRICKSHAWMAN` | Rickshaw Man | indecision |
| `CDLRISEFALL3METHODS` | Rising/Falling Three Methods | either |
| `CDLSEPARATINGLINES` | Separating Lines | either |
| `CDLSHOOTINGSTAR` | Shooting Star | bearish |
| `CDLSHORTLINE` | Short Line Candle | either |
| `CDLSPINNINGTOP` | Spinning Top | indecision |
| `CDLSTALLEDPATTERN` | Stalled Pattern | bearish |
| `CDLSTICKSANDWICH` | Stick Sandwich | bullish |
| `CDLTAKURI` | Takuri (Dragonfly Doji with very long lower shadow) | bullish |
| `CDLTASUKIGAP` | Tasuki Gap | either |
| `CDLTHRUSTING` | Thrusting | bearish |
| `CDLTRISTAR` | Tristar | either |
| `CDLUNIQUE3RIVER` | Unique 3 River | bullish |
| `CDLUPSIDEGAP2CROWS` | Upside Gap Two Crows | bearish |
| `CDLXSIDEGAP3METHODS` | Upside/Downside Gap Three Methods | either |

## Chart patterns

double top, double bottom, triple top, triple bottom, head and shoulders, inverse head and shoulders, ascending triangle, descending triangle, symmetrical triangle, rising wedge, falling wedge, rectangle, ascending channel, descending channel, bull flag, bear flag, pennant (bullish), pennant (bearish), breakout and retest.

Not implemented: cup and handle, which needs a curvature test. Status values: forming, confirmed, invalidated. Detection is reported at the bar where the last swing is confirmed, so no future data is used. Thresholds are parameters and are reported with every result.
