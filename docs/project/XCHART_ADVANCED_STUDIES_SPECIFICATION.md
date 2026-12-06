# XChart PRO — Advanced Original Studies: Preliminary Specifications (B.01.4)

These are **original TradestXPro methodologies**. They do not reproduce, and are not claimed to reproduce, any
DeepCharts (or third-party) proprietary study. Full implementation belongs to B.52–B.58; B.01 fixes scope,
inputs, outputs, data classes (see capability matrix) and validation. Every study emits analytical overlays using
the B.03 overlay contract (module, snapshot, calculation version, formation/confirmation timestamps, evidence, data
quality, methodology, strength score — **never a probability** — invalidation, lifecycle, expiry).

Common rules: computations at bar *t* use bars ≤ *t* only; historical statistics are walk-forward/out-of-sample;
approximations (e.g. OHLCV-derived volume-at-price) are labelled; missing data returns an unavailable state.

## 1. XFrame Intelligence (B.52) — statistical market framing
- **Profile:** session volume-at-price histogram (true: trade-level; approximation: each bar's volume spread uniformly over [low, high] in tick-size bins). POC = argmax; Value Area = smallest contiguous range around POC holding 70% (configurable) of volume → VAH/VAL.
- **Opening location:** open vs previous VAH/VAL/POC → {above value, in value, below value}.
- **Value migration:** sign of POC/VA mid change over sessions; acceptance = ≥N closes (or time share ≥ x%) beyond a level; rejection = probe and close back inside.
- **Statistical bias & persistence:** conditional frequency tables of next-session outcomes given opening location and migration, with sample size and Wilson intervals; persistence = autocorrelation of bias sign.
- **Conditional ranges:** empirical quantiles of session range/close-to-open given conditions; volatility-adjusted levels = level ± k·ATR or ±k·σ_EWMA.
- **Multi-session / multi-timeframe framing:** composite profiles (weekly/monthly) by aggregation; scenario projections presented as conditional historical distributions, not forecasts.
- **Data:** S/A on daily OHLCV (approximate profile); true intraday profile **D/R**.

## 2. XReversal Intelligence (B.53)
Components (each optional, each with an availability flag): large trade events (**N**), absorption (**N** true / A proxy), delta divergence (**N**), volume exhaustion (S: climactic volume percentile + range contraction), failed breakout (S), OI reversal (S daily), liquidity withdrawal (**D/R**), candlestick confirmation (S, 61 detectors), gamma concentration (**D**, B.42).
States: FORMING (≥2 components) → CONFIRMED (confirmation rule on a later bar) → INVALIDATED (beyond invalidation level) / EXPIRED (time limit). Conditional targets = prior swing / VA edges. Score = documented weighted count of independent components (correlated components de-duplicated).

## 3. XMarket Radar (B.54)
Per instrument features: buying/selling pressure (close location value × volume), relative volume (vs 20-session median), OI expansion/contraction (Δ OI with price direction quadrant), liquidity strength (**D**), trend strength (regression t-stat), volatility regime (EWMA vol percentile), gamma concentration (**D**), abnormal activity (robust z-score). Cross-instrument ranking and historical percentiles from past data only; signal-conflict detection lists disagreeing features; market-wide alerts reuse migration 006 alerts.

## 4. XVolume Tracker (B.55)
Significant clusters = volume-at-price bins above the 90th percentile of the session profile; persistent zones = clusters overlapping across ≥N sessions; migration = cluster centre drift; imbalance (**N** true); accumulation/exhaustion = rising cluster volume with contracting price range / climactic then fading; untested POC = prior POC not traded since; lifecycle FORMING → CONFIRMED → TESTED → WEAKENED → INVALIDATED; multi-timeframe clusters by aggregation; OI-confirmed zones when OI rises in the zone (S daily).

## 5. XFlow Momentum (B.56)
Trade arrival rate, aggressive buy/sell volume, delta velocity/acceleration, price impact (Δprice / signed volume), flow persistence/reversal, spread expansion, liquidity withdrawal, short-term volatility, conditional entry/exit and time-based invalidation. **Data class N/D:** requires classified trades and depth; until verified the study is registered as unavailable. No cumulative-volume differencing is used as a substitute.

## 6. XSmart Zones (B.57)
Factors: market structure (swing pivots), supply/demand (base + impulsive departure, B.04), volume profile, order-flow imbalance (N), liquidity concentration (D/R), OI (S daily), modelled GEX (D, B.42), anchored VWAP (S), Fibonacci confluence (S, B.06 clusters), previous-session levels (S), multi-timeframe confirmation (S). Zone = merged price interval from factors within tolerance (ATR-scaled). Each zone: source factors, formation time, methodology version, **strength score** (documented additive score of de-correlated factors, not a probability), lifecycle, invalidation (close beyond zone by k·ATR).

## 7. XEffort Intelligence (B.58)
Volume-adjusted efficiency E = |Δclose| / volume (scaled per instrument by median); price movement per unit volume; delta efficiency (N); OI-adjusted movement = |Δclose| / |ΔOI| (S daily F&O); liquidity resistance (D); aggression vs movement (N); absorption proxies (A: high volume, low range, labelled); historical efficiency percentiles (rolling, past-only).

## Validation plan (applies to all)
Unit tests on synthetic series with known answers; cross-validation of statistics against the Python engine
(statsmodels/SciPy); event studies with walk-forward splits; recorded data-quality flags; UI shows data class and
approximation labels.
