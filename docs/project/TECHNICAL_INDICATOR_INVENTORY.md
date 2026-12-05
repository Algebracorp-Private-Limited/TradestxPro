# Technical indicator inventory

Generated 2026-12-05 from the unified registry (`services/quant-engine/app/indicators/registry.py`, specification `catalog.json` exported from the XChart SDK); do not edit by hand.

**Counting rule.** One row per mathematically distinct indicator. Parameter variants (RSI 9 vs RSI 14), aliases and extra output series (MACD's signal and histogram) are not counted separately. Patterns are counted separately from indicators.

| | Count |
|---|---|
| Distinct indicators | **202** |
| — Momentum | 46 |
| — Statistics | 43 |
| — Structure | 19 |
| — Trend | 43 |
| — Volatility | 26 |
| — Volume | 25 |
| Cross-validated (TypeScript = Python on all complete datasets) | 202 |
| Candlestick patterns (TA-Lib) | 61 |
| Chart patterns (deterministic, no look-ahead) | 24 |

**Target gap.** The brief asks for 200 or more distinct indicators. There are 202 today, so -2 short. Candidates for the next tranche, each to be added with a formula, a TypeScript implementation and cross-validation, never as a parameter variant:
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
| `bandpass` | Ehlers Bandpass Filter | Momentum | close | length=20 [2–500], bandwidth=0.3 [0.05–1] | bp | 0 | L = cos(2π/P); G = cos(BW·2π/P); S = 1/G − √(1/G² − 1); BP = 0.5(1 − S)(x − x[2]) + L(1 + S)·BP[1] − S·BP[2]. | BP = 0 on the first two bars. The recursion starts at the first bar where every input exists; earlier bars have no value. The filter is stable only while G > 0, i.e. bandwidth < P/4; outside that range it has no value. | cross-validated |
| `bop` | Balance of Power | Momentum | open, high, low, close | smooth=14 [1–500] | bop | 13 | BOP = SMA((C − O)/(H − L), k); a bar with H = L contributes 0. | — | cross-validated |
| `cci` | Commodity Channel Index | Momentum | high, low, close | length=20 [1–500] | cci | 19 | CCI = (TP − SMA(TP))/(0.015·mean absolute deviation), TP = (H+L+C)/3. | — | cross-validated |
| `cfo` | Chande Forecast Oscillator | Momentum | close | length=14 [2–500] | cfo | 14 | TSF = a + b·n from the least-squares line over the previous n bars (t = 0 … n−1), i.e. the forecast for this bar; CFO = 100·(x − TSF)/x. | No value when x = 0. | cross-validated |
| `cmo` | Chande Momentum Oscillator | Momentum | close | length=9 [1–500] | cmo | 9 | CMO = 100·(Σup − Σdown)/(Σup + Σdown) over n changes (0 when there is no movement). | — | cross-validated |
| `cog` | Ehlers Center of Gravity | Momentum | close | length=10 [1–500] | cog, signal | 9 | COG = −Σ_{k=0}^{n−1} (k + 1)·x[k] / Σ x[k]; Signal = COG[1]. | No value when Σx = 0. | cross-validated |
| `coppock` | Coppock Curve | Momentum | close | wma=10 [1–500], long=14 [1–500], short=11 [1–500] | cc | 23 | Coppock = WMA(ROC(x, long) + ROC(x, short), w). | — | cross-validated |
| `crsi` | Connors RSI | Momentum | close | rsi=3 [1–500], streak=2 [1–500], rank=100 [1–500] | crsi | 101 | CRSI = (RSI(C, a) + RSI(streak, b) + PercentRank(ROC(C,1), c))/3; streak = consecutive up (+) / down (−) closes, 0 when unchanged; PercentRank = % of the previous c values below the current one. | — | cross-validated |
| `cybercycle` | Ehlers Cyber Cycle | Momentum | close | alpha=0.07 [0.01–1] | cycle, trigger | 0 | S = (x + 2x[1] + 2x[2] + x[3])/6; Cycle = (1 − α/2)²(S − 2S[1] + S[2]) + 2(1 − α)Cycle[1] − (1 − α)²Cycle[2]; Trigger = Cycle[1]. | Cycle = 0 on the first two bars and (x − 2x[1] + x[2])/4 on bars 2–6. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `demarker` | DeMarker | Momentum | high, low | length=14 [1–500] | dem | 14 | DeMax = max(H − H[1], 0), DeMin = max(L[1] − L, 0); DeM = SMA(DeMax)/(SMA(DeMax) + SMA(DeMin)) (0.5 when both are 0). | — | cross-validated |
| `disparity` | Disparity Index | Momentum | close | length=14 [2–500] | disparity | 13 | Disparity = 100·(x − SMA(x, n))/SMA(x, n). | No value when the SMA is zero. | cross-validated |
| `dpo` | Detrended Price Oscillator | Momentum | close | length=20 [1–500] | dpo | 19 | DPO = x[⌊n/2⌋+1] − SMA(x, n). | Causal form: compares the price ⌊n/2⌋+1 bars ago with the current SMA, so no future data is used. | cross-validated |
| `dss` | Double Smoothed Stochastic | Momentum | high, low, close | length=13 [1–500], smooth=8 [1–500] | dss | 38 | K1 = 100(C − LL)/(HH − LL) over n; X = EMA(K1, s); K2 = 100(X − min X)/(max X − min X) over n; DSS = EMA(K2, s). | A stochastic of a flat range is 50. | cross-validated |
| `dti` | Directional Trend Index | Momentum | high, low | r=14 [1–500], s=10 [1–500], u=5 [1–500] | dti | 27 | HMU = max(H − H[1], 0); LMD = max(L[1] − L, 0); d = HMU − LMD; DTI = 100·EMA(EMA(EMA(d, r), s), u) / EMA(EMA(EMA(\|d\|, r), s), u). | DTI = 0 when the denominator is zero. | cross-validated |
| `dymoi` | Dynamic Momentum Index | Momentum | close | base=14 [2–100], std=5 [2–100], avg=10 [2–100], min=5 [2–100], max=30 [2–100] | dymoi | 43 | V = σ(close, std)/SMA(σ, avg); length = clamp(⌊base/V⌋, min, max); DMI = 100·Σup/(Σup + Σdown) of the close changes over that length (simple, unsmoothed RSI). σ = population. | length = max when V = 0 (an average σ below 1e-9 of the close counts as zero: unchanged prices); DMI = 50 when there is no change. A value needs `max` + 1 bars with a defined length. A minimum above the maximum is treated as swapped. | cross-validated |
| `ebsw` | Ehlers Even Better Sinewave | Momentum | close | hp=40 [2–500], ss=10 [2–500] | wave | 2 | α = (1 − sin(2π/hp))/cos(2π/hp); HP = 0.5(1 + α)(x − x[1]) + α·HP[1]; F = SuperSmoother(HP, ss); Wave = ((F + F[1] + F[2])/3)/√((F² + F[1]² + F[2]²)/3). | HP = 0 on the first bar; Wave = 0 when the power is zero. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `elderray` | Elder Ray Index | Momentum | high, low, close | length=13 [1–500] | bull, bear | 12 | Bull = H − EMA(C, n); Bear = L − EMA(C, n). | — | cross-validated |
| `fisher` | Fisher Transform | Momentum | high, low | length=9 [1–500] | fisher, trigger | 8 | v = 0.66·((hl2 − LL)/(HH − LL) − 0.5) + 0.67·v[1], clamped to ±0.999; F = 0.5·ln((1+v)/(1−v)) + 0.5·F[1]; Trigger = F[1]. | HH = LL gives a normalised value of 0.5 (v carried). | cross-validated |
| `gapo` | Gopalakrishnan Range Index | Momentum | high, low | length=5 [2–500] | gapo | 4 | GAPO = ln(HH − LL)/ln n over n bars. | No value when HH = LL. | cross-validated |
| `imi` | Intraday Momentum Index | Momentum | open, close | length=14 [1–500] | imi | 13 | G = Σ(close − open) over up bars, L = Σ(open − close) over down bars (n bars); IMI = 100·G/(G + L). | IMI = 50 when G + L = 0. | cross-validated |
| `kst` | Know Sure Thing | Momentum | close | signal=9 [1–500] | kst, signal | 44 | KST = SMA(ROC10,10) + 2·SMA(ROC15,10) + 3·SMA(ROC20,10) + 4·SMA(ROC30,15); Signal = SMA(KST, 9). | — | cross-validated |
| `laguerrersi` | Ehlers Laguerre RSI | Momentum | close | gamma=0.5 [0–0.99] | lrsi | 0 | Laguerre elements L0…L3 (see Laguerre Filter); CU = Σ positive (L0 − L1, L1 − L2, L2 − L3), CD = Σ \|negative\|; LRSI = 100·CU/(CU + CD). | L0…L3 start at x; LRSI = 50 when CU + CD = 0. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `macd` | MACD | Momentum | close | fast=12 [1–500], slow=26 [1–500], signal=9 [1–500] | hist, macd, signal | 25 | MACD = EMA(f) − EMA(s); Signal = EMA(MACD, k); Hist = MACD − Signal. | — | cross-validated |
| `mom` | Momentum | Momentum | close | length=10 [1–500] | mom | 10 | MOM = x − x[n]. | — | cross-validated |
| `pgo` | Pretty Good Oscillator | Momentum | high, low, close | length=14 [2–500] | pgo | 13 | PGO = (x − SMA(x, n)) / EMA(TR, n); TR of the first bar = H − L. | No value when the EMA of TR is zero. | cross-validated |
| `pmo` | Price Momentum Oscillator | Momentum | close | first=35 [2–500], second=20 [2–500], signal=10 [1–500] | pmo, signal | 54 | ROC = 100(x/x[1] − 1); PMO = CS(10·CS(ROC, first), second); Signal = EMA(PMO, signal). CS = custom smoothing with α = 2/n (not 2/(n + 1)), seeded with an SMA. | Each smoothing is seeded with the SMA of its first n values. first and second are at least 2: at 1, α = 2 puts a pole at −1, which amplifies alternating returns instead of smoothing them. | cross-validated |
| `ppo` | Percentage Price Oscillator | Momentum | close | fast=12 [1–500], slow=26 [1–500], signal=9 [1–500] | hist, ppo, signal | 25 | PPO = 100·(EMA(x,f) − EMA(x,s))/EMA(x,s); Signal = EMA(PPO, k); Hist = PPO − Signal. | — | cross-validated |
| `psy` | Psychological Line | Momentum | close | length=12 [1–500] | psy | 12 | PSY = 100·(number of bars with x > x[1] in the last n)/n. | — | cross-validated |
| `qstick` | Qstick | Momentum | open, close | length=8 [1–500] | qstick | 7 | Qstick = SMA(close − open, n). | — | cross-validated |
| `reflex` | Ehlers Reflex | Momentum | close | length=20 [2–500] | reflex | 20 | F = SuperSmoother(x, n/2); slope = (F[n] − F)/n; Sum = Σ_{k=1}^{n}(F + k·slope − F[k])/n; MS = 0.04·Sum² + 0.96·MS[1]; Reflex = Sum/√MS. | MS starts at 0; Reflex = 0 when MS = 0. A Sum below 1e-9 of F counts as zero (rounding residue of the filter on unchanged prices). The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `roc` | Rate of Change | Momentum | close | length=12 [1–500] | roc | 12 | ROC = 100·(x − x[n])/x[n]. | — | cross-validated |
| `rsi` | Relative Strength Index | Momentum | close | length=14 [1–500], ob=70 [50–100], os=30 [0–50] | rsi | 14 | RSI = 100 − 100/(1 + RMA(up,n)/RMA(down,n)), Wilder smoothing. | — | cross-validated |
| `rvgi` | Relative Vigor Index | Momentum | open, high, low, close | length=10 [1–500] | rvi, signal | 12 | num = (co + 2co[1] + 2co[2] + co[3])/6, co = C − O; den likewise with H − L; RVI = Σnum/Σden (n); Signal = (RVI + 2RVI[1] + 2RVI[2] + RVI[3])/6. | — | cross-validated |
| `smi` | Stochastic Momentum Index | Momentum | high, low, close | length=10 [1–500], smooth=3 [1–500], signal=3 [1–500] | smi, signal | 13 | M = (HH + LL)/2, R = HH − LL over n bars; SMI = 100·EMA(EMA(close − M, s), s) / (0.5·EMA(EMA(R, s), s)); Signal = EMA(SMI, signal). | SMI = 0 when the smoothed range is zero. | cross-validated |
| `stc` | Schaff Trend Cycle | Momentum | close | fast=23 [1–500], slow=50 [1–500], cycle=10 [2–500], factor=0.5 [0.01–1] | stc | 87 (data-dependent) | MACD = EMA(f) − EMA(s); F1 = stoch(MACD, c), PF = PF[1] + f·(F1 − PF[1]); F2 = stoch(PF, c); STC = STC[1] + f·(F2 − STC[1]). | stoch(v, c) = 100·(v − LL)/(HH − LL); when HH = LL the previous stochastic value is kept. PF and STC are seeded with their first stochastic value. | cross-validated |
| `stoch` | Stochastic | Momentum | high, low, close | k=14 [1–500], smooth=3 [1–500], d=3 [1–500] | k, d | 15 | %K raw = 100·(C − LL)/(HH − LL) (50 when HH = LL); %K = SMA(raw, smooth); %D = SMA(%K, d). | — | cross-validated |
| `stochrsi` | Stochastic RSI | Momentum | close | rsi=14 [1–500], stoch=14 [1–500], k=3 [1–500], d=3 [1–500] | k, d | 29 | S = 100·(RSI − LL(RSI,m))/(HH(RSI,m) − LL(RSI,m)) (50 when the range is 0); %K = SMA(S,k); %D = SMA(%K,d). | — | cross-validated |
| `trendflex` | Ehlers Trendflex | Momentum | close | length=20 [2–500] | trendflex | 20 | F = SuperSmoother(x, n/2); Sum = Σ_{k=1}^{n}(F − F[k])/n; MS = 0.04·Sum² + 0.96·MS[1]; Trendflex = Sum/√MS. | MS starts at 0; Trendflex = 0 when MS = 0. A Sum below 1e-9 of F counts as zero (rounding residue of the filter on unchanged prices). The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `trendscore` | TrendScore | Momentum | close | start=11 [1–500], end=20 [1–500] | ts | 20 | TS = Σ_{k=start}^{end} sign(x − x[k]). | Requires start ≤ end; a reversed range is swapped. | cross-validated |
| `tsi` | True Strength Index | Momentum | close | long=25 [1–500], short=13 [1–500], signal=13 [1–500] | tsi, signal | 37 | m = x − x[1]; TSI = 100·EMA(EMA(m,r),s)/EMA(EMA(\|m\|,r),s); Signal = EMA(TSI, k). | — | cross-validated |
| `ttf` | Trend Trigger Factor | Momentum | high, low | length=15 [1–500] | ttf | 29 | BP = HH(current n) − LL(previous n); SP = HH(previous n) − LL(current n); TTF = 100·(BP − SP)/(0.5·(BP + SP)). | No value when BP + SP = 0. | cross-validated |
| `uo` | Ultimate Oscillator | Momentum | high, low, close | fast=7 [1–500], mid=14 [1–500], slow=28 [1–500] | uo | 28 | BP = C − min(L, C[1]); TR = max(H, C[1]) − min(L, C[1]); A_k = ΣBP/ΣTR (k bars); UO = 100·(4A₁ + 2A₂ + A₃)/7. | Starts at the second bar (needs C[1]). | cross-validated |
| `williamsad` | Williams Accumulation/Distribution | Momentum | high, low, close | — | wad | 1 | TRH = max(H, C[1]); TRL = min(L, C[1]); AD = C − TRL if C > C[1], C − TRH if C < C[1], else 0; WAD = Σ AD. | Starts with the second bar. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `willr` | Williams %R | Momentum | high, low, close | length=14 [1–500] | wr | 13 | %R = −100·(HH − C)/(HH − LL) (−50 when HH = LL). | — | cross-validated |
| `alpha` | Rolling Alpha (Jensen) | Statistics | close, benchmark | length=60 [3–500], rf=0 [-100–100], periods=252 [1–1e+06] | alpha | 60 | α = [mean(r − rf/P) − β·mean(rb − rf/P)]·P·100. | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). Requires a benchmark series: call chart.setBenchmarkSeries(series) first. Bars where the benchmark has no value are skipped by the window (a missing value restarts it). | cross-validated |
| `autocorr` | Rolling Autocorrelation | Statistics | close | length=30 [4–500], lag=1 [1–100] | ac | 31 | Pearson correlation of (r_t, r_{t−L}) over the last n pairs of returns. | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). | cross-validated |
| `beta` | Rolling Beta | Statistics | close, benchmark | length=60 [3–500] | beta | 60 | β = cov(r, rb)/var(rb) over n returns. | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). Requires a benchmark series: call chart.setBenchmarkSeries(series) first. Bars where the benchmark has no value are skipped by the window (a missing value restarts it). | cross-validated |
| `calmar` | Calmar Ratio | Statistics | close | length=252 [3–5000], periods=252 [1–1e+06] | calmar | 251 | g = (x/x[n−1])^(P/(n−1)) − 1 over the n-bar window; MDD = largest fall from a running peak within the window (fraction); Calmar = g/\|MDD\|. | No value when there was no drawdown. | cross-validated |
| `capture` | Up/Down Capture Ratio | Statistics | close, benchmark | length=60 [3–2000] | up, down | 60 | Up = 100·mean(r \| r_b > 0)/mean(r_b \| r_b > 0); Down = 100·mean(r \| r_b < 0)/mean(r_b \| r_b < 0) (arithmetic means of 1-bar returns). | No value when the benchmark had no up (down) bar in the window. Requires a benchmark series (chart.setBenchmarkSeries). A missing value restarts the window. | cross-validated |
| `correl` | Rolling Correlation | Statistics | close, benchmark | length=20 [3–500] | corr | 20 | ρ = cov(a, b)/(σa·σb) over n bars of returns (or prices). | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). Requires a benchmark series: call chart.setBenchmarkSeries(series) first. Bars where the benchmark has no value are skipped by the window (a missing value restarts it). | cross-validated |
| `covar` | Rolling Covariance | Statistics | close, benchmark | length=20 [3–500] | cov | 20 | cov = Σ(a − ā)(b − b̄)/(n − 1). | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). Requires a benchmark series: call chart.setBenchmarkSeries(series) first. Bars where the benchmark has no value are skipped by the window (a missing value restarts it). | cross-validated |
| `cv` | Coefficient of Variation | Statistics | close | length=20 [2–2000] | cv | 19 | CV = 100·σ(x, n)/mean(x, n), σ with n − 1. | No value when the mean is zero. | cross-validated |
| `ddduration` | Drawdown Duration | Statistics | close | — | bars | 0 | 0 when x ≥ running peak (the peak then updates); otherwise the previous count + 1. | The running peak starts at the first value. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `entropy` | Shannon Entropy of Returns | Statistics | close | length=50 [5–2000], bins=10 [2–100] | entropy | 50 | Returns r = x/x[1] − 1 over n bars in B equal-width bins between their min and max (bin = min(⌊(r − min)/(max − min)·B⌋, B − 1)); H = −Σ p·ln p / ln B. | H = 0 when every return is equal. | cross-validated |
| `er` | Efficiency Ratio | Statistics | close | length=10 [1–500] | er | 10 | ER = \|x − x[n]\| / Σ\|x_k − x_{k−1}\| over n changes (0 when there is no movement). | — | cross-validated |
| `gainpain` | Gain-to-Pain Ratio | Statistics | close | length=252 [3–5000] | gpr | 252 | GPR = Σ r / \|Σ r<0\| over n 1-bar returns. | No value when there was no losing bar. | cross-validated |
| `halflife` | Mean-Reversion Half-Life | Statistics | close | length=100 [5–5000] | hl | 100 | OLS of Δx_t on x_{t−1} (with intercept) over n changes: slope λ; half-life = −ln 2/λ. | No value when λ ≥ 0 (no mean reversion) or the levels do not vary. | cross-validated |
| `hes` | Historical Expected Shortfall | Statistics | close | length=250 [10–5000], confidence=95 [50–99.9] | es | 250 | ES = −100·mean(r \| r ≤ q(1 − c)), q as in Historical VaR. | — | cross-validated |
| `hurst` | Rolling Hurst Exponent | Statistics | close | length=128 [32–2000] | h | 128 | For chunk sizes s = 8, 16, 32, … ≤ n/2: average R/S over non-overlapping chunks of the window's log returns; H = slope of log(R/S) on log(s). | — | cross-validated |
| `hvar` | Historical Value at Risk | Statistics | close | length=250 [10–5000], confidence=95 [50–99.9] | var | 250 | VaR = −100·q(1 − c), q the linearly interpolated percentile (rank (n − 1)·p) of the n 1-bar returns. | — | cross-validated |
| `inforatio` | Information Ratio | Statistics | close, benchmark | length=60 [3–2000], periods=252 [1–1e+06] | ir | 60 | a = r − r_benchmark (1-bar simple returns); IR = mean(a)/σ(a)·√P, σ with n − 1. | No value when the tracking error is zero. Requires a benchmark series (chart.setBenchmarkSeries). A missing value restarts the window. | cross-validated |
| `kratio` | K-Ratio | Statistics | close | length=252 [5–5000] | k | 251 | OLS of ln x on t = 0 … n−1: slope b, SE(b) = √(SSR/(n − 2)/Σ(t − t̄)²); K = b/(SE(b)·√n). | No value when SE(b) = 0 or when the window is flat (σ of ln x below 1e-9: the fit would be rounding residue). | cross-validated |
| `kurtosis` | Rolling Kurtosis | Statistics | close | length=30 [4–500] | kurt | 29 | g2 = m4/m2² − 3 (population moments; NaN when m2 = 0). | — | cross-validated |
| `linreg` | Linear Regression | Statistics | close | length=20 [2–500] | lr | 19 | Fit y = a + b·t to the last n values (t = 0 oldest … n−1 current); LinReg = a + b·(n−1). | — | cross-validated |
| `lrchannel` | Linear Regression Channel | Statistics | close | length=50 [3–500], mult=2 [0.1–10] | upper, mid, lower | 49 | Mid = LinReg; σ = √(Σresidual²/n); Upper/Lower = Mid ± k·σ. | — | cross-validated |
| `lrintercept` | Linear Regression Intercept | Statistics | close | length=20 [2–500] | icpt | 19 | a = (Σy − b·Σt)/n with t = 0 at the oldest bar. | The intercept is anchored at the start of the window (t = 0), not at the current bar. | cross-validated |
| `lrslope` | Linear Regression Slope | Statistics | close | length=20 [2–500] | slope | 19 | b = (nΣty − ΣtΣy)/(nΣt² − (Σt)²). | — | cross-validated |
| `mad` | Median Absolute Deviation | Statistics | close | length=20 [2–2000] | mad | 19 | MAD = median(\|x − median(x)\|) over n bars (the median of an even count averages the middle two). | — | cross-validated |
| `martin` | Martin Ratio (Ulcer Performance Index) | Statistics | close | length=252 [3–5000], rf=0 [-100–100], periods=252 [1–1e+06] | upi | 251 | g = 100·((x/x[n−1])^(P/(n−1)) − 1); UI = √(mean of dd²), dd = 100·(x/running peak − 1) within the window; UPI = (g − rf)/UI. | No value when UI = 0. | cross-validated |
| `maxdd` | Rolling Maximum Drawdown | Statistics | close | length=252 [2–5000] | mdd | 251 | MDD = min over the window of 100·(x_t / max_{s≤t} x_s − 1), peaks taken inside the window. | — | cross-validated |
| `meandev` | Mean Absolute Deviation | Statistics | close | length=20 [1–500] | mad | 19 | MAD = Σ\|x − mean\|/n. | — | cross-validated |
| `median` | Rolling Median | Statistics | close | length=20 [1–500] | median | 19 | Middle value of the sorted window (mean of the two middle values for even n). | — | cross-validated |
| `omega` | Omega Ratio | Statistics | close | length=252 [3–5000], threshold=0 [-100–100], periods=252 [1–1e+06] | omega | 252 | τ = threshold/100/P per bar; Ω = Σ max(r − τ, 0) / Σ max(τ − r, 0) over n returns. | No value when no return fell below τ. | cross-validated |
| `painindex` | Pain Index | Statistics | close | length=252 [2–5000] | pain | 251 | Pain = mean of \|100·(x/running peak − 1)\| within the n-bar window. | — | cross-validated |
| `percentile` | Rolling Percentile | Statistics | close | length=20 [1–500], q=90 [0–100] | pct | 19 | Linear interpolation between order statistics at rank (n − 1)·q/100. | — | cross-validated |
| `r2` | Coefficient of Determination | Statistics | close | length=20 [3–500] | r2 | 19 | R² = 1 − SSres/SStot (NaN when SStot = 0). | — | cross-validated |
| `relstrength` | Comparative Relative Strength | Statistics | close, benchmark | length=50 [1–500] | rs, rsma | 0 | RS = C/benchmark; RS average = SMA(RS, n). | No value when the benchmark is zero. Requires a benchmark series (chart.setBenchmarkSeries). A missing value restarts the window. | cross-validated |
| `sharpe` | Rolling Sharpe Ratio | Statistics | close | length=252 [3–5000], rf=0 [-100–100], periods=252 [1–1e+06] | sharpe | 252 | S = mean(r − rf/P)/sd(r)·√P (sample sd, n − 1). | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). | cross-validated |
| `skew` | Rolling Skewness | Statistics | close | length=30 [3–500] | skew | 29 | g1 = m3/m2^1.5 (population moments; NaN when m2 = 0). | — | cross-validated |
| `sortino` | Rolling Sortino Ratio | Statistics | close | length=252 [3–5000], rf=0 [-100–100], periods=252 [1–1e+06] | sortino | 252 | So = mean(r − rf/P)/DD·√P, DD = √(Σ min(r − rf/P, 0)²/n). | Returns are simple 1-bar returns r = x/x[1] − 1. Annualisation uses P periods per year (parameter; 252 for daily bars). | cross-validated |
| `spearman` | Spearman Rank Correlation (trend) | Statistics | close | length=20 [3–500] | rho | 19 | ρ = Pearson correlation of the ranks of x (ties get their average rank) with the ranks of time (1 … n). | No value when every x in the window is equal. | cross-validated |
| `stderr` | Standard Error of Regression | Statistics | close | length=20 [3–500] | se | 19 | SE = √(SSres/(n − 2)). | — | cross-validated |
| `tailratio` | Tail Ratio | Statistics | close | length=250 [10–5000] | tail | 250 | Tail = \|q(0.95)\|/\|q(0.05)\| of the n 1-bar returns (interpolated percentiles). | No value when q(0.05) = 0. | cross-validated |
| `treynor` | Treynor Ratio | Statistics | close, benchmark | length=60 [3–2000], rf=0 [-100–100], periods=252 [1–1e+06] | treynor | 60 | β = cov(r, r_b)/var(r_b) (n − 1); Treynor = (mean(r) − rf/P)·P/β. | No value when β = 0. Requires a benchmark series (chart.setBenchmarkSeries). A missing value restarts the window. | cross-validated |
| `variance` | Rolling Variance | Statistics | close | length=20 [2–500] | var | 19 | Var = Σ(x − mean)²/n (population). | — | cross-validated |
| `varratio` | Variance Ratio | Statistics | close | length=60 [10–2000], q=2 [2–50] | vr | 60 | Log returns r over n bars, mean μ; σ1² = Σ(r − μ)²/n; σq² = Σ over overlapping q-sums (Σ_q r − qμ)²/(n − q + 1); VR = σq²/(q·σ1²). | No value when σ1² = 0, or when q ≥ n (the window holds no two q-bar returns). | cross-validated |
| `zscore` | Rolling Z-Score | Statistics | close | length=20 [2–500] | z | 19 | Z = (x − mean)/σ, population σ over n bars (NaN when σ = 0). | — | cross-validated |
| `camarilla` | Camarilla Pivot Points | Structure | time, open, high, low, close | — | p, r1, s1, r2, s2, r3, s3, r4, s4 | 1 | R/Sₖ = C ± 1.1·(H − L)/{12, 6, 4, 2}; P = (H+L+C)/3. | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `cpr` | Central Pivot Range | Structure | time, open, high, low, close | — | pivot, bc, tc | 1 | Pivot = (H+L+C)/3; BC = (H+L)/2; TC = 2·Pivot − BC. | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `demark` | DeMark Pivot Points | Structure | time, open, high, low, close | — | p, r1, s1 | 1 | X = 2H + L + C if C > O; H + 2L + C if C < O; H + L + 2C otherwise; P = X/4; R1 = X/2 − L; S1 = X/2 − H. | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `fibpivots` | Fibonacci Pivot Points | Structure | time, open, high, low, close | — | p, r1, s1, r2, s2, r3, s3 | 1 | P = (H+L+C)/3; R/Sₖ = P ± {0.382, 0.618, 1}·(H − L). | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `fibretrace` | Auto Fibonacci Retracement | Structure | high, low | length=100 [5–2000] | l236, l382, l500, l618, l786, dir | 99 | HH, LL over n bars (the most recent bar where each occurred). Up-swing (HH later than or at LL): level = HH − r·(HH − LL); down-swing: level = LL + r·(HH − LL); r = 0.236, 0.382, 0.5, 0.618, 0.786. Direction +1 up, −1 down. | Levels move whenever the look-back window gains a new extreme or drops an old one. | cross-validated |
| `fractals` | Fractal Highs and Lows | Structure | high, low | bars=2 [1–20] | up, down | 4 (data-dependent) | A high H[n] strictly greater than the n highs on each side is a fractal high; shown at the current bar with value H[n]. Lows likewise. | Never repaints: a fractal appears only once the n bars after it exist, on the confirming bar. | cross-validated |
| `gaps` | Price Gaps | Structure | high, low, close | — | gap, pct | 1 | Gap = L − H[1] when L > H[1]; H − L[1] when H < L[1]; else 0. Gap % = 100·Gap/C[1]. | — | cross-validated |
| `heikinashi` | Heikin-Ashi | Structure | open, high, low, close | — | open, high, low, close | 0 | HA close = (O + H + L + C)/4; HA open = (HA open[1] + HA close[1])/2; HA high = max(H, HA open, HA close); HA low = min(L, HA open, HA close). | HA open of the first bar = (O + C)/2. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `highesthigh` | Highest High | Structure | high | length=20 [1–500] | hh | 19 | HH = max(H, n). | — | cross-validated |
| `lowestlow` | Lowest Low | Structure | low | length=20 [1–500] | ll | 19 | LL = min(L, n). | — | cross-validated |
| `openingrange` | Opening Range | Structure | time, high, low | minutes=15 [1–600] | high, low | 0 | From the session's first bar until first-bar time + N minutes: running high/low (provisional while the range is forming); afterwards the final range is carried for the rest of the session. | Values during the first N minutes are provisional (the range is still forming); they never change once the window has passed. | cross-validated |
| `pivots` | Standard Pivot Points | Structure | time, open, high, low, close | — | p, r1, s1, r2, s2, r3, s3 | 1 | P = (H+L+C)/3; R1 = 2P − L; S1 = 2P − H; R2 = P + (H − L); S2 = P − (H − L); R3 = H + 2(P − L); S3 = L − 2(H − P). | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `prevhl` | Previous Period High/Low | Structure | time, open, high, low, close | — | high, low, close | 1 | Previous completed period's high, low and close. | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `pricechannel` | Price Channel | Structure | high, low | length=20 [1–500] | upper, lower | 20 | Upper = max(H[1…n]); Lower = min(L[1…n]) — the current bar is excluded so a breakout can be seen. | — | cross-validated |
| `swings` | Swing Highs and Lows | Structure | high, low | left=5 [1–50], right=5 [1–50] | high, low | 14 (data-dependent) | A bar is a swing high when its high exceeds the `left` highs before and the `right` highs after it; the level is carried forward from the confirming bar. | Never repaints: levels change only on the bar that confirms a new swing (`right` bars later). | cross-validated |
| `tdsetup` | TD Sequential Setup | Structure | close | lookback=4 [1–20] | buy, sell | 4 | Buy count = consecutive bars with C < C[4] (0 otherwise); Sell count = consecutive bars with C > C[4]. | Raw consecutive counts (not reset at 9; a value of 9 or more is a completed setup). Countdown is not included. | cross-validated |
| `vprofile` | Rolling Volume Profile | Structure | high, low, close, volume | length=50 [5–2000], bins=24 [4–200], area=70 [10–99] | poc, vah, val | 49 | Bins of equal width between the window's LL and HH; each bar's volume goes to the bin of its typical price (H + L + C)/3 (bin = ⌊(TP − LL)/(HH − LL)·B⌋ clamped to 0 … B − 1, since the rounded TP of a bar can fall a hair outside its own range). POC = centre of the bin with most volume (lowest such bin on a tie). Value area: from the POC bin, repeatedly add the neighbouring bin with more volume (the upper one on a tie) until it holds area% of the total; VAH/VAL = its upper/lower edges. | Volume is assigned by typical price, not distributed across each bar's range (a common approximation when only OHLCV bars are available). A flat window puts everything at that price. No value when the window's volume is zero. | cross-validated |
| `woodie` | Woodie Pivot Points | Structure | time, open, high, low, close | — | p, r1, s1, r2, s2 | 1 | P = (H + L + 2C)/4; R1 = 2P − L; S1 = 2P − H; R2 = P + (H − L); S2 = P − (H − L). | Periods follow the India Standard Time calendar, matching the VWAP anchors. | cross-validated |
| `zigzag` | Zig Zag | Structure | high, low, close | deviation=5 [0.01–100] | confirmed, provisional | 19 (data-dependent) | Tracks the running extreme of the current leg; a swing is confirmed when price reverses by the deviation % from that extreme. | Uses highs for up-legs and lows for down-legs; the first leg direction is set by the first deviation-sized move from the first close. The classic Zig Zag repaints its last leg. Here `confirmed` only changes when a swing is confirmed (never rewritten) and `provisional` shows the current leg's extreme, which may still move. | cross-validated |
| `adx` | ADX / DMI | Trend | high, low, close | length=14 [1–500] | adx, pdi, mdi | 14 | ±DI = 100·RMA(±DM)/RMA(TR); DX = 100·\|+DI − −DI\|/(+DI + −DI); ADX = RMA(DX). | — | cross-validated |
| `alma` | Arnaud Legoux Moving Average | Trend | close | length=9 [1–500], offset=0.85 [0–1], sigma=6 [0.1–50] | alma | 8 | w_k = exp(−(k − m)² / (2s²)), m = offset·(n−1), s = n/σ, k = 0 (oldest) … n−1; ALMA = Σ w_k·x_k / Σ w_k. | — | cross-validated |
| `aroon` | Aroon | Trend | high, low | length=14 [1–500] | up, down | 14 | Up = 100·(n − bars since highest high of the last n+1 bars)/n; Down likewise with the lowest low. | Ties: the most recent extreme counts. | cross-validated |
| `aroonosc` | Aroon Oscillator | Trend | high, low | length=14 [1–500] | osc | 14 | Aroon Up − Aroon Down (see Aroon). | — | cross-validated |
| `butterworth` | Ehlers Butterworth Filter | Trend | close | length=14 [2–500] | bw | 0 | a = exp(−√2π/n); b = 2a·cos(√2π/n); c1 = (1 − b + a²)/4; BW = c1·(x + 2x[1] + x[2]) + b·BW[1] − a²·BW[2]. | BW = x on the first two bars. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `chandelier` | Chandelier Exit | Trend | high, low, close | length=22 [1–500], mult=3 [0.1–10] | long, short | 21 | Long = HH(n) − m·ATR(n); Short = LL(n) + m·ATR(n). | — | cross-validated |
| `ckstop` | Chande Kroll Stop | Trend | high, low, close | p=10 [1–500], x=1 [0.1–10], q=9 [1–500] | long, short | 17 | fh = HH(p) − x·ATR(p), fl = LL(p) + x·ATR(p); stop short = HH(fh, q); stop long = LL(fl, q). | — | cross-validated |
| `decycler` | Ehlers Decycler | Trend | close | length=60 [2–500] | decycler | 0 | Decycler = x − HP(x, n), HP the two-pole high-pass filter (see Roofing Filter). | HP = 0 on the first two bars. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `dema` | Double Exponential Moving Average | Trend | close | length=20 [1–500] | dema | 38 | DEMA = 2·EMA(x,n) − EMA(EMA(x,n),n); EMAs seeded with an SMA of the first n values. | — | cross-validated |
| `ema` | Exponential Moving Average | Trend | close | length=20 [1–500] | ema | 19 | EMA = α·x + (1 − α)·EMA[1], α = 2/(n+1), seeded with the SMA of the first n values. | — | cross-validated |
| `envelopes` | Moving Average Envelopes | Trend | close | length=20 [1–500], percent=2.5 [0.01–50] | upper, mid, lower | 19 | Mid = SMA(x,n); Upper = Mid·(1 + p/100); Lower = Mid·(1 − p/100). | — | cross-validated |
| `evwma` | Elastic Volume Weighted Moving Average | Trend | close, volume | length=20 [1–500] | evwma | 19 | V = Σ volume over n bars; EVWMA = ((V − v)·EVWMA[1] + v·x) / V. | Seeded with x on the first bar with V; unchanged when V = 0. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `frama` | Fractal Adaptive Moving Average | Trend | high, low, close | length=16 [4–500] | frama | 15 | h = ⌊n/2⌋; N1 = (HH − LL)/h over the latest h bars, N2 the same over the h bars before, N3 = (HH − LL)/(2h) over all 2h; D = (ln(N1+N2) − ln N3)/ln 2; α = clamp(exp(−4.6·(D − 1)), 0.01, 1); FRAMA = α·x + (1 − α)·FRAMA[1]. | D = 1 (α = 1) when N1 + N2 or N3 is zero. Seeded with x on the first bar with a dimension. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `gaussian` | Ehlers Gaussian Filter | Trend | close | length=14 [2–500] | gauss | 0 | β = (1 − cos(2π/n))/(√2 − 1); α = −β + √(β² + 2β); G = α²·x + 2(1 − α)·G[1] − (1 − α)²·G[2]. | G = x on the first two bars. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `hilo` | Gann HiLo Activator | Trend | high, low, close | length=3 [1–500] | hilo, dir | 9 (data-dependent) | Up when close > SMA(H, n)[1]; down when close < SMA(L, n)[1]; otherwise unchanged. HiLo = SMA(L, n) when up, SMA(H, n) when down. | No value until the first change of state. A close within 1e-9 of the line does not count as crossing it. | cross-validated |
| `hma` | Hull Moving Average | Trend | close | length=21 [1–500] | hma | 23 | HMA = WMA(2·WMA(x, n/2) − WMA(x, n), √n). | — | cross-validated |
| `ichimoku` | Ichimoku Cloud | Trend | high, low | conv=9 [1–500], base=26 [1–500], spanB=52 [1–500], disp=26 [1–500] | tenkan, kijun, spanA, spanB | 8 | Tenkan/Kijun/Span B = (HH + LL)/2 over 9/26/52; Span A = (Tenkan + Kijun)/2; spans plotted displacement − 1 bars ahead; Chikou = close plotted displacement − 1 bars back. | Projected spans occupy future slots without candles; Chikou is a lagging display of past closes. | cross-validated |
| `itrend` | Ehlers Instantaneous Trendline | Trend | close | alpha=0.07 [0.01–1] | it, trigger | 0 | IT = (α − α²/4)x + 0.5α²·x[1] − (α − 0.75α²)·x[2] + 2(1 − α)·IT[1] − (1 − α)²·IT[2]; Trigger = 2·IT − IT[2]. | IT = x on the first two bars and (x + 2x[1] + x[2])/4 on bars 2–6. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `kama` | Kaufman Adaptive Moving Average | Trend | close | length=10 [1–500], fast=2 [1–500], slow=30 [1–500] | kama | 10 | ER = \|x − x[n]\| / Σ\|Δx\| (n bars); SC = (ER·(2/(fast+1) − 2/(slow+1)) + 2/(slow+1))²; KAMA = KAMA[1] + SC·(x − KAMA[1]). | Seeded with x at the bar before the first efficiency ratio (bar n−1); ER = 0 when Σ\|Δx\| = 0. | cross-validated |
| `laguerre` | Ehlers Laguerre Filter | Trend | close | gamma=0.8 [0–0.99] | laguerre | 0 | L0 = (1−γ)x + γL0[1]; L1 = −γL0 + L0[1] + γL1[1]; L2 = −γL1 + L1[1] + γL2[1]; L3 = −γL2 + L2[1] + γL3[1]; Filter = (L0 + 2L1 + 2L2 + L3)/6. | L0…L3 start at x on the first bar. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `mcginley` | McGinley Dynamic | Trend | close | length=14 [1–500] | md | 13 | MD = MD[1] + (x − MD[1]) / (n · (x / MD[1])⁴); seeded with EMA(x, n) at its first value. | — | cross-validated |
| `pfe` | Polarized Fractal Efficiency | Trend | close | length=10 [1–500], smooth=5 [1–500] | pfe | 14 | raw = 100·sign(x − x[n])·√((x − x[n])² + n²) / Σ_{k=0}^{n−1} √((x[k] − x[k+1])² + 1); PFE = EMA(raw, smooth). | — | cross-validated |
| `psar` | Parabolic SAR | Trend | high, low | step=0.02 [0.001–1], max=0.2 [0.01–1] | sar | 1 (data-dependent) | SAR = SAR[1] + AF·(EP − SAR[1]); AF starts at step, +step on each new extreme, capped at max; reverses when price crosses the SAR. | — | cross-validated |
| `ravi` | Range Action Verification Index | Trend | close | fast=7 [1–500], slow=65 [1–500] | ravi | 64 | RAVI = 100·\|SMA(x, fast) − SMA(x, slow)\| / SMA(x, slow). | No value when the slow SMA is zero. | cross-validated |
| `roofing` | Ehlers Roofing Filter | Trend | close | hp=48 [2–500], ss=10 [2–500] | roof | 0 | HP = (1 − α/2)²·(x − 2x[1] + x[2]) + 2(1 − α)·HP[1] − (1 − α)²·HP[2], α = (cos(√2π/hp) + sin(√2π/hp) − 1)/cos(√2π/hp); Roof = SuperSmoother(HP, ss). | HP = 0 on the first two bars. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `rwi` | Random Walk Index | Trend | high, low, close | length=14 [1–500] | high, low | 14 | RWI High = (H − L[n]) / (ATR(n)·√n); RWI Low = (H[n] − L) / (ATR(n)·√n); ATR = Wilder. | No value when ATR is zero. | cross-validated |
| `sma` | Simple Moving Average | Trend | close | length=20 [1–500] | sma | 19 | SMA = Σx/n over the last n values. | — | cross-validated |
| `smma` | Smoothed Moving Average (RMA) | Trend | close | length=14 [1–500] | smma | 13 | SMMA = (SMMA[1]·(n−1) + x)/n, seeded with SMA(x,n). | — | cross-validated |
| `supersmoother` | Ehlers Super Smoother | Trend | close | length=10 [2–500] | ss | 0 | a = exp(−√2·π/n); c2 = 2a·cos(√2·π/n); c3 = −a²; c1 = 1 − c2 − c3; SS = c1·(x + x[1])/2 + c2·SS[1] + c3·SS[2]. | The first two bars pass the input through. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `supertrend` | Supertrend | Trend | high, low, close | length=10 [1–500], mult=3 [0.1–10] | up, down | 9 | Bands = hl2 ± m·ATR(n) with trailing rules; the line follows the lower band in an uptrend and the upper band in a downtrend; direction flips when the close crosses the active band. | — | cross-validated |
| `swma` | Sine-Weighted Moving Average | Trend | close | length=21 [1–500] | swma | 20 | w_k = sin(π(k + 1)/(n + 1)), k = 0 … n−1; SWMA = Σ w_k·x_k / Σ w_k. | — | cross-validated |
| `t3` | Tillson T3 Moving Average | Trend | close | length=5 [1–500], vfactor=0.7 [0–1] | t3 | 24 | e1…e6 = chained EMA(n); T3 = c1·e6 + c2·e5 + c3·e4 + c4·e3 with c1 = −v³, c2 = 3v² + 3v³, c3 = −6v² − 3v − 3v³, c4 = 1 + 3v + v³ + 3v². | — | cross-validated |
| `tdi` | Trend Detection Index | Trend | close | length=20 [1–500] | tdi, dir | 39 | Mom = x − x[n]; TDI = \|Σ_n Mom\| − (Σ_{2n}\|Mom\| − Σ_n\|Mom\|); Direction = Σ_n Mom. | — | cross-validated |
| `tema` | Triple Exponential Moving Average | Trend | close | length=20 [1–500] | tema | 57 | TEMA = 3·E1 − 3·E2 + E3, E1 = EMA(x,n), E2 = EMA(E1,n), E3 = EMA(E2,n). | — | cross-validated |
| `tii` | Trend Intensity Index | Trend | close | length=60 [2–500] | tii | 88 | dev = x − SMA(x, n); m = ⌊n/2⌋; SD+ = Σ positive dev, SD− = Σ \|negative dev\| over the last m bars; TII = 100·SD+/(SD+ + SD−). | TII = 50 when every deviation is zero. A deviation smaller than 1e-9 of the SMA counts as zero (rounding residue on unchanged closes). | cross-validated |
| `trima` | Triangular Moving Average | Trend | close | length=20 [1–500] | trima | 19 | TRIMA = SMA(SMA(x, ⌈n/2⌉), ⌊n/2⌋ + 1). | — | cross-validated |
| `trix` | TRIX | Trend | close | length=15 [1–500] | trix | 43 | E3 = EMA(EMA(EMA(x,n),n),n); TRIX = 100·(E3 − E3[1]) / E3[1]. | — | cross-validated |
| `ultsmoother` | Ehlers Ultimate Smoother | Trend | close | length=20 [2–500] | us | 0 | a = exp(−√2π/n); c2 = 2a·cos(√2π/n); c3 = −a²; c1 = (1 + c2 − c3)/4; US = (1 − c1)x + (2c1 − c2)x[1] − (c1 + c3)x[2] + c2·US[1] + c3·US[2]. | US = x on the first three bars. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `vhf` | Vertical Horizontal Filter | Trend | close | length=28 [1–500] | vhf | 28 | VHF = (highest(x, n) − lowest(x, n)) / Σ\|x − x[1]\| over n bars. | No value when the sum of changes is zero. | cross-validated |
| `vidya` | Variable Index Dynamic Average | Trend | close | length=14 [1–500], cmo=9 [1–500] | vidya | 9 | α = 2/(n+1); k = \|CMO(x, m)\|/100; VIDYA = α·k·x + (1 − α·k)·VIDYA[1]. | Seeded with x at the first bar where the CMO exists. | cross-validated |
| `vortex` | Vortex Indicator | Trend | high, low, close | length=14 [1–500] | plus, minus | 14 | VM+ = \|H − L[1]\|, VM− = \|L − H[1]\|; VI± = Σ VM± / Σ TR over n bars. | — | cross-validated |
| `wma` | Weighted Moving Average | Trend | close | length=20 [1–500] | wma | 19 | WMA = Σ (n − k)·x[k] / (n(n+1)/2), k = 0 newest. | — | cross-validated |
| `zlema` | Zero-Lag EMA | Trend | close | length=20 [1–500] | zlema | 28 | lag = ⌊(n−1)/2⌋; ZLEMA = EMA(x + (x − x[lag]), n). | — | cross-validated |
| `accbands` | Acceleration Bands | Volatility | high, low, close | length=20 [1–500], factor=4 [0–50] | upper, mid, lower | 19 | Upper = SMA(H·(1 + f·(H − L)/(H + L)), n); Middle = SMA(C, n); Lower = SMA(L·(1 − f·(H − L)/(H + L)), n). | No value when H + L = 0. | cross-validated |
| `atr` | Average True Range | Volatility | high, low, close | length=14 [1–500] | atr | 13 | ATR = RMA(TR, n), TR = max(H − L, \|H − C[1]\|, \|L − C[1]\|). | — | cross-validated |
| `bb` | Bollinger Bands | Volatility | close | length=20 [1–500], mult=2 [0.1–10] | upper, mid, lower | 19 | Mid = SMA(x,n); Upper/Lower = Mid ± m·σ (population σ). | — | cross-validated |
| `bbpb` | Bollinger %B | Volatility | close | length=20 [2–500], mult=2 [0.1–10] | pb | 19 | %B = (x − Lower)/(Upper − Lower) (NaN when the bands coincide). | — | cross-validated |
| `bbw` | Bollinger Bandwidth | Volatility | close | length=20 [1–500], mult=2 [0.1–10] | bbw | 19 | BBW = (Upper − Lower)/Middle, bands = SMA ± m·σ (population σ). | — | cross-validated |
| `chaikinvol` | Chaikin Volatility | Volatility | high, low | ema=10 [1–500], roc=10 [1–500] | cv | 19 | E = EMA(H − L, n); CV = 100·(E − E[m])/E[m]. | — | cross-validated |
| `chop` | Choppiness Index | Volatility | high, low, close | length=14 [2–500] | chop | 13 | CHOP = 100·log10(Σ TR / (HH − LL)) / log10(n) over n bars (TR of the first bar = H − L). | — | cross-validated |
| `donchian` | Donchian Channels | Volatility | high, low | length=20 [1–500] | upper, mid, lower | 19 | Upper = HH(H,n); Lower = LL(L,n); Mid = (Upper + Lower)/2. | — | cross-validated |
| `fdi` | Fractal Dimension Index | Volatility | close | length=30 [3–500] | fdi | 29 | Prices scaled to [0, 1] by the window range, time by n − 1; L = Σ_{k=1}^{n−1} √(Δy² + 1/(n − 1)²); FDI = 1 + (ln L + ln 2)/ln(2(n − 1)). | A flat window has Δy = 0 (L = 1). | cross-validated |
| `garmanklass` | Garman-Klass Volatility | Volatility | open, high, low, close | length=20 [1–500], periods=252 [1–1e+06] | vol | 19 | σ² = (1/n)·Σ[0.5·ln(H/L)² − (2 ln 2 − 1)·ln(C/O)²]; annualised. | Annualised as σ·√P·100, where P (periods per year) is a parameter: 252 for daily bars by default; set it for your bar size (e.g. 252·375 for NSE 1-minute bars). | cross-validated |
| `hv` | Historical Volatility | Volatility | close | length=20 [2–500], periods=252 [1–1e+06] | hv | 20 | r = ln(C/C[1]); HV = sd(r, n; sample, n−1)·√P·100. | Annualised as σ·√P·100, where P (periods per year) is a parameter: 252 for daily bars by default; set it for your bar size (e.g. 252·375 for NSE 1-minute bars). | cross-validated |
| `keltner` | Keltner Channels | Volatility | high, low, close | length=20 [1–500], mult=2 [0.1–10], atr=10 [1–500] | upper, mid, lower | 19 | Mid = EMA(C,n); Upper/Lower = Mid ± m·ATR(atr) (Wilder). | — | cross-validated |
| `massindex` | Mass Index | Volatility | high, low | ema=9 [1–500], length=25 [1–500] | mi | 40 | R = EMA(H − L, 9)/EMA(EMA(H − L, 9), 9); MI = Σ R over 25 bars. | — | cross-validated |
| `natr` | Normalized ATR | Volatility | high, low, close | length=14 [1–500] | natr | 13 | NATR = 100·ATR(n)/C (Wilder ATR). | — | cross-validated |
| `parkinson` | Parkinson Volatility | Volatility | high, low | length=20 [1–500], periods=252 [1–1e+06] | vol | 19 | σ² = Σ ln(H/L)² / (4·n·ln 2); annualised σ·√P·100. | Annualised as σ·√P·100, where P (periods per year) is a parameter: 252 for daily bars by default; set it for your bar size (e.g. 252·375 for NSE 1-minute bars). | cross-validated |
| `projbands` | Projection Bands | Volatility | high, low | length=14 [2–500] | upper, lower | 13 | b_H, b_L = least-squares slopes of highs and lows over n bars; Upper = max_k (H[k] + b_H·k); Lower = min_k (L[k] + b_L·k), k = 0 … n−1 bars ago. | — | cross-validated |
| `rogerssatchell` | Rogers-Satchell Volatility | Volatility | open, high, low, close | length=20 [1–500], periods=252 [1–1e+06] | vol | 19 | σ² = (1/n)·Σ[ln(H/C)·ln(H/O) + ln(L/C)·ln(L/O)]; annualised. | Annualised as σ·√P·100, where P (periods per year) is a parameter: 252 for daily bars by default; set it for your bar size (e.g. 252·375 for NSE 1-minute bars). | cross-validated |
| `rvol` | Relative Volatility Index | Volatility | close | std=10 [1–500], length=14 [1–500] | rvi | 22 | u = σ(x,10) if x > x[1] else 0; d = σ(x,10) if x < x[1] else 0; RVI = 100·EMA(u,14)/(EMA(u,14) + EMA(d,14)). | Population σ; EMA smoothing (Dorsey 1993); 50 when both averages are 0. | cross-validated |
| `safezone` | SafeZone Stops | Volatility | high, low | length=10 [1–500], coef=2.5 [0.1–10] | long, short | 10 | Downside penetration p = L[1] − L when positive; Long = L − c·(Σp / number of penetrations) over n bars; upside penetration q = H − H[1] when positive; Short = H + c·(Σq / number of penetrations). | The average is 0 when there was no penetration in the window. | cross-validated |
| `squeeze` | Squeeze Momentum | Volatility | high, low, close | length=20 [2–500], bbMult=2 [0.1–10], kcMult=1.5 [0.1–10] | mom, on | 19 | BB = SMA(C, n) ± bb·σ(C, n) (population σ); KC = SMA(C, n) ± kc·SMA(TR, n); On = 1 when BB lies inside KC, else 0; Momentum = linear-regression value at the current bar, over n bars, of C − ((HH + LL)/2 + SMA(C, n))/2. | TR of the first bar = H − L. | cross-validated |
| `stddev` | Standard Deviation | Volatility | close | length=20 [1–500] | sd | 19 | σ = √(Σ(x − mean)²/n) (population, same convention as Bollinger Bands). | — | cross-validated |
| `thermometer` | Market Thermometer | Volatility | high, low | length=22 [1–500] | temp, ema | 1 | T = 0 for an inside bar (H < H[1] and L > L[1]), otherwise max(\|H − H[1]\|, \|L[1] − L\|); EMA(T, n). | — | cross-validated |
| `ulcer` | Ulcer Index | Volatility | close | length=14 [1–500] | ui | 26 | D = 100·(x − HH(x,n))/HH(x,n); UI = √(Σ D²/n). | — | cross-validated |
| `volratio` | Volatility Ratio | Volatility | high, low, close | length=14 [1–500] | vr | 14 | VR = TR / ATR(n)[1]; TR of the first bar = H − L; ATR = Wilder. | No value when the previous ATR is zero. | cross-validated |
| `volstop` | Volatility Stop | Volatility | high, low, close | length=7 [1–500], mult=3 [0.1–20] | stop, dir | 6 | ARC = m·ATR(n) (Wilder). Long: SIC = highest close since the reversal, Stop = SIC − ARC; a close below the stop reverses to short with SIC = close, Stop = SIC + ARC (and symmetrically). | Starts long with SIC = close on the first bar with an ATR. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `yangzhang` | Yang-Zhang Volatility | Volatility | open, high, low, close | length=20 [2–500], periods=252 [1–1e+06] | vol | 20 | σ² = σo² + k·σc² + (1 − k)·σrs², k = 0.34/(1.34 + (n+1)/(n−1)); σo² = sample var of ln(O/C[1]); σc² = sample var of ln(C/O); σrs² = mean RS term. | Annualised as σ·√P·100, where P (periods per year) is a parameter: 252 for daily bars by default; set it for your bar size (e.g. 252·375 for NSE 1-minute bars). | cross-validated |
| `adl` | Accumulation/Distribution | Volume | high, low, close, volume | — | adl | 0 | A/D = Σ MFM·V since the first bar. | — | cross-validated |
| `asi` | Accumulative Swing Index | Volume | open, high, low, close | limit=20 [0.1–100] | asi | 1 | K = max(\|H − C[1]\|, \|L − C[1]\|); R = \|H − C[1]\| − 0.5\|L − C[1]\| + 0.25\|C[1] − O[1]\| if \|H − C[1]\| is largest, \|L − C[1]\| − 0.5\|H − C[1]\| + 0.25\|C[1] − O[1]\| if \|L − C[1]\| is largest, else (H − L) + 0.25\|C[1] − O[1]\|; SI = 50·((C − C[1]) + 0.5(C − O) + 0.25(C[1] − O[1]))/R·K/T; ASI = Σ SI. | T, Wilder's limit move, is taken as limit% of the previous close (equity markets have no fixed limit move; NSE price bands are up to 20%). SI = 0 when R = 0. Starts with the second bar. The recursion starts at the first bar where every input exists; earlier bars have no value. | cross-validated |
| `avwap` | Anchored VWAP | Volume | time, high, low, close, volume | anchor=0 [0–1e+11] | avwap | 0 (data-dependent) | AVWAP = Σ(hlc3·V)/ΣV from the first bar at or after the anchor; the typical price while ΣV = 0. | — | cross-validated |
| `bwmfi` | Market Facilitation Index | Volume | high, low, volume | — | mfi | 0 | BW MFI = (H − L)/V. | No value when V = 0. | cross-validated |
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
| `pzo` | Price Zone Oscillator | Volume | close | length=14 [1–500] | pzo | 14 | R = sign(C − C[1])·C; PZO = 100·EMA(R, n)/EMA(C, n). | No value when the EMA of the close is zero. | cross-validated |
| `twiggs` | Twiggs Money Flow | Volume | high, low, close, volume | length=21 [1–500] | tmf | 21 | TRH = max(H, C[1]); TRL = min(L, C[1]); AD = V·((C − TRL) − (TRH − C))/(TRH − TRL); TMF = Wilder(AD, n)/Wilder(V, n). | AD = 0 when TRH = TRL; starts with the second bar; no value when the smoothed volume is zero. | cross-validated |
| `udvr` | Up/Down Volume Ratio | Volume | close, volume | length=50 [1–500] | udvr | 50 | U/D = Σ V on bars with C > C[1] / Σ V on bars with C < C[1] over n bars. | No value when there was no down volume. | cross-validated |
| `vfi` | Volume Flow Indicator | Volume | high, low, close, volume | length=130 [1–500], coef=0.2 [0–5], vcoef=2.5 [0.1–20], smooth=3 [1–500] | vfi | 261 | TP = (H + L + C)/3; cutoff = coef·σ(ln TP − ln TP[1], 30)·C; Vave = SMA(V, n)[1]; Vc = min(V, vcoef·Vave); flow = Vc if TP − TP[1] > cutoff, −Vc if < −cutoff, else 0; VFI = EMA(Σ_n flow / Vave, smooth). σ = population. | No value when Vave = 0. | cross-validated |
| `volosc` | Volume Oscillator | Volume | volume | fast=5 [1–500], slow=10 [1–500] | vo | 9 | VO = 100·(EMA(V,f) − EMA(V,s))/EMA(V,s). | — | cross-validated |
| `vpci` | Volume Price Confirmation Indicator | Volume | close, volume | short=5 [2–500], long=20 [2–500] | vpci | 19 | VWMA(n) = Σ(C·V)/ΣV; VPC = VWMA(long) − SMA(C, long); VPR = VWMA(short)/SMA(C, short); VM = SMA(V, short)/SMA(V, long); VPCI = VPC·VPR·VM. | No value when a volume sum or average is zero. | cross-validated |
| `vroc` | Volume Rate of Change | Volume | volume | length=14 [1–500] | vroc | 14 | VROC = 100·(V − V[n])/V[n] (NaN when V[n] = 0). | — | cross-validated |
| `vwap` | VWAP | Volume | time, high, low, close, volume | offset=0 [-500–500], mult1=1 [0–50], mult2=2 [0–50], mult3=3 [0–50] | vwap, up1, lo1, up2, lo2, up3, lo3 | 0 | VWAP = Σ(src·V)/ΣV within each anchor period (IST session/week/month); bands = VWAP ± m·σ_vw or ± m%. | Anchors follow the India Standard Time calendar. | cross-validated |
| `vwma` | Volume-Weighted Moving Average | Volume | close, volume | length=20 [1–500] | vwma | 19 | VWMA = Σ(x·V)/ΣV over n bars (NaN when ΣV = 0). | — | cross-validated |
| `vzo` | Volume Zone Oscillator | Volume | close, volume | length=14 [1–500] | vzo | 14 | R = sign(C − C[1])·V; VZO = 100·EMA(R, n)/EMA(V, n). | No value when the EMA of volume is zero. | cross-validated |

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

double top, double bottom, triple top, triple bottom, head and shoulders, inverse head and shoulders, ascending triangle, descending triangle, symmetrical triangle, rising wedge, falling wedge, rectangle, ascending channel, descending channel, bull flag, bear flag, pennant (bullish), pennant (bearish), breakout and retest, cup and handle, inverted cup and handle, rounding bottom, rounding top, broadening formation.

Rounded bases (cup and handle, inverted cup and handle, rounding bottom/top) pass a curvature test: closes between the rims fit a parabola with R² ≥ 0.6, a turning point in the middle half of the base, at least 40% of bars in the third of the range nearest the extreme (a V spends about 33% there), at least 15 bars, and a cup no deeper than 50%; a handle retraces at most half the cup and lasts at most half as long. Broadening formations (higher highs and lower lows) are bidirectional, like rectangles. Status values: forming, confirmed, invalidated, expired. Detection is reported at the bar where the last swing is confirmed, so no future data is used. Thresholds are parameters and are reported with every result.
