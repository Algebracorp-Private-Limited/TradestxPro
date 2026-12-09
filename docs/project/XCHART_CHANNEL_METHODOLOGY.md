# XChart Pro — Channel methodology (Phase 4.1B.05)

This document covers the 18 channel capabilities. Code:
- Anchored analytics: `lib/xchart-pro/analytics/channel.ts`.
- Automatic channels: `lib/xchart-pro/analytics/channel-auto.ts`.
- Drawing tools: `lib/xchart-pro/tools/channels.ts`, plus the SDK `parallel-channel` and `regression-channel`.
- Alerts: `lib/xchart-pro/alerts.ts`.

Tests: `tests/xchart-pro-channels.test.ts`. They include a cross-check against the existing Python quant-engine `regression()` service and statsmodels `QuantReg`.

> Every band below is a **statistical or volatility envelope fitted to past bars**. It is not a guaranteed price boundary, and the share of bars it contained in the past is not a probability of future containment.

## 1. Anchored channels compared with indicators

- The Keltner, Donchian and VWAP **indicators** in the indicator catalogue are rolling series: every bar is computed from the bars before it, across the whole chart.
- The **anchored channel drawings** compute one band from the bars **between the two anchors only**, and are fixed to that range.

Consequences:
- An anchored channel never reads a bar after its right anchor.
- If the right anchor lies beyond the last loaded bar, the window grows as new bars arrive. Each refit uses only completed bars.
- Warm-up periods (EMA, ATR) start at the left anchor. Values can therefore differ from the indicator, which has warmed up on earlier history. This is intended and is shown in the label ("anchored").

The indicator and the drawing are counted separately because they are different objects: a rolling series versus one anchored, editable band.

## 2. Catalogue

| # | Capability | Tool / id | Kind | Data |
|---|---|---|---|---|
| 1 | Parallel channel | `parallel-channel` (SDK, enhanced) | geometric, 3 anchors | — |
| 2 | Regression trend channel | `regression-channel` (SDK, enhanced) | anchored OLS | close |
| 3 | Flat top/bottom channel | `flat-channel` | geometric, 3 anchors | — |
| 4 | Disjoint channel | `disjoint-channel` | geometric, 4 anchors | — |
| 5 | ATR channel | `atr-channel` | anchored | OHLC |
| 6 | Standard deviation channel | `stdev-channel` | anchored | close |
| 7 | Quantile regression channel | `quantile-channel` | anchored | close |
| 8 | Adaptive trend channel | `adaptive-channel` | anchored | close |
| 9 | Volume-weighted channel | `volume-channel` | anchored | OHLCV |
| 10 | OI-confirmed channel | `auto-oi-channel` | automatic | OHLC + OI |
| 11 | VWAP deviation channel | `vwap-channel` | anchored | OHLCV |
| 12 | Keltner channel drawing | `keltner-channel` | anchored | OHLC |
| 13 | Donchian range drawing | `donchian-channel` | anchored | OHLC |
| 14 | Volatility-adjusted channel | `volatility-channel` | anchored | close |
| 15 | Multi-timeframe channel | `auto-mtf-channel` | automatic | OHLC |
| 16 | Liquidity channel | `auto-liquidity-channel` | **unavailable** (B.40) | depth |
| 17 | Order-flow-confirmed channel | `auto-orderflow-channel` | **unavailable** (B.34) | classified trades |
| 18 | Gamma-confluence channel | `auto-gamma-channel` | unavailable without a verified chain (B.42) | option chain |

## 3. Formulas

Notation:
- The window holds bars `j = 0..n−1` at absolute indices `x = off + j`.
- `k` = `multiplier`.
- `TP = (h + l + c)/3`.

Every channel draws a midline. Internal levels (`levels`, fractions between the lower boundary at 0 and the upper boundary at 1) are drawn dotted.

| # | Centre | Half-width | Defaults |
|---|---|---|---|
| 2 | OLS of close on `x`: `b = Sxy/Sxx`, `a = ȳ − b·x̄` | `k·σ_pop`, where `σ_pop = √(Σ r²/n)` | k = 2 |
| 6 | Mean `μ = Σc/n` (horizontal) | `k·s`, where `s = √(Σ(c−μ)²/(n−1))` | k = 2 |
| 5 | OLS as in #2 | `k·ATR(p)` at the last bar of the window. Wilder ATR, seeded with the mean of the first p true ranges inside the window; it needs p + 1 bars. | k = 2, p = 14 |
| 7 | Exact linear quantile regression of close at τ, 0.5 and 1 − τ. It minimises `Σ ρτ(c − a − b·x)`; the algorithm is in the B.04 methodology §4. | Lower boundary = τ line, upper = (1 − τ) line. They are not parallel in general. | τ = 0.1; n ≤ 600 |
| 8 | WLS with `wⱼ = 0.5^((to − x)/HL)` and `HL = 50 − 45·ER`. `ER = |c_t − c_{t−p}| / Σ|Δc|` over the last p bars. | `k·√(Σw·r²/Σw)` | k = 2, p = 20 |
| 9 | WLS of TP, weighted by volume | `k·√(Σv·r²/Σv)` | k = 2 |
| 11 | Cumulative anchored VWAP: `VWAP_i = Σ TP·v / Σ v` from the left anchor | `k·σ_i`, where `σ_i = √(Σ v·TP²/Σ v − VWAP_i²)`, also cumulative | k = 2 |
| 12 | EMA(p) of close, seeded with the SMA of the first p closes in the window; `α = 2/(p+1)` | `k·ATR(10)` (Wilder, within the window) | k = 2, p = 20 |
| 13 | `(HH + LL)/2` | Upper = highest high, lower = lowest low of the window | — |
| 14 | OLS as in #2 | `k·σ_i·√p·centre_i`. `σ_i² = λσ²_{i−1} + (1−λ)r_i²` with λ = 0.94, where `r = ln(c_i/c_{i−1})`, seeded with the mean of the first ≤ 20 squared returns. | k = 2, p = 20 |
| 1 | Line through anchors 1–2; parallel offset through anchor 3 | — | levels = [0.5] |
| 3 | Line through anchors 1–2; horizontal boundary at anchor 3's price | — | — |
| 4 | Line through anchors 1–2 and an independent line through anchors 3–4 | — | — |

**Regression statistics** are shown in the label and stored in the stats: slope per bar, R², t of the slope, σ and n.

Population versus sample σ:
- The regression channel uses the population σ (`/n`), the SDK's long-standing definition.
- The quant-engine reports the degrees-of-freedom-corrected `residualStd = √(SSR/(n−2))`.
- The test checks `σ_pop·√(n/(n−2)) = residualStd`.

**Why #2 and #6 are not the same calculation.**
- #2 measures dispersion around a fitted **trend** (σ of the OLS residuals).
- #6 measures dispersion around the **mean level** (σ of the closes).

On a trending range the two differ substantially, so they are counted separately.

The B.04 regression trendline (#23) is the **centre** of #2. B.04 counts the line; B.05 counts the band and statistics.

## 4. Input data, missing data, outliers

- **Inputs:** completed bars from the chart's feed, between the anchors. The anchors are clipped to the loaded data.
- **Missing OHLC:** a window that contains a bar without finite OHLC returns *unavailable*. No values are interpolated.
- **Missing volume:** #9 and #11 return *unavailable* when fewer than 80% of the window's bars have positive volume. This covers index and derived series. The tool then draws a dashed anchor line labelled "Unavailable: …". No volume is substituted.
- **Outliers:** they are not clipped or winsorised. OLS-based bands (#2, #5, #8, #9, #14) are sensitive to outliers by construction.
  - The quantile channel (#7) is the robust alternative; it is not affected by the size of an extreme value, only by its sign.
  - The Donchian range (#13) is defined by the extremes themselves.
- **Gaps** (weekends, holidays): the x axis is the bar index, so gaps do not distort slopes.

## 5. Confirmation timing and lifecycle

- An anchored channel is knowable at its right anchor. When that anchor is in the future, it is knowable at the last completed bar.
- `channelLifecycle` walks the bars after confirmation:
  - **Touch:** the bar reaches a boundary within the tolerance and closes inside.
  - **Breakout / breakdown:** `confirmBars` consecutive closes beyond the upper or lower boundary by more than the tolerance.
  - **Retest:** after a break, a bar returns to the broken boundary within the tolerance and closes on the break side.
  - **Failure:** after a break, a close back inside by more than the tolerance.
  - **Invalidation:** the first confirmed break invalidates the channel as a range (lifecycle INVALIDATED).
- Automatic channels use a tolerance of 0.25·ATR(14) at the last bar.
- **Historical testing.** `containment` reports the share of closes inside the band:
  - **in sample**: within the fitted window;
  - **out of sample**: bars after confirmation, for straight channels, which extrapolate.

  It describes the past only; it is not a probability.

### Alerts

- **Breakout:** the previous close was at or below the upper boundary and the new close is above it.
- **Breakdown:** the same, for the lower boundary.

How the boundaries are computed:
- **Geometric channels (#1, #3, #4):** from anchor prices, using linear price geometry.
- **Fitted channels:** refitted on the anchored window, clipped to the evaluated bar, so an alert never uses a later bar.

A growing anchored window (right anchor in the future) contains its newest bar by construction. A breakout alert on such a window therefore only fires for channels whose window has ended and that are extended right. The tests cover this.

## 6. Automatic channels

- **#10 OI-confirmed.**
  - Regression channel over the last 100 bars.
  - ΔOI% is measured from the first to the last bar of the window that carries OI, and read with the conventional table:
    - rising channel + OI ↑ = long build-up;
    - falling channel + OI ↑ = short build-up;
    - rising channel + OI ↓ = short covering;
    - falling channel + OI ↓ = long unwinding.
  - The reading counts as confirmation only on a build-up with |ΔOI| ≥ 2%.
  - *Unavailable* when fewer than 80% of bars carry OI. It is not a statement about dealer positioning.
- **#15 Multi-timeframe.**
  - Bars are resampled into groups of 5. The group that is still forming is excluded.
  - OLS is fitted on the last 30 completed group closes, with ±k·σ_pop of the HTF residuals.
  - The channel is mapped onto the chart's bars at each group's last bar. It is confirmed at the close of the last completed group.
  - It is emitted as an editable parallel channel.
- **#16 / #17.** Always *unavailable* until verified depth (B.40) or classified trades (B.34) exist.
  - Displayed book quantity is not executed volume.
  - Changes in cumulative volume are not trade events.
- **#18 Gamma.**
  - Requires a chain whose provenance is valid and whose exchange time is not later than the chart.
  - The 3 largest **unsigned** Γ·OI·lot·S²·1% strikes within 0.5·ATR of a boundary are marked.
  - No direction and no dealer position is implied.

## 7. Scale semantics

- Anchored channels are drawn as polylines sampled in price space. Each point is drawn at `yOf(price)` and each price label uses the engine's exact inverse `priceOf(y)`, so the channels are correct on linear, log and percent scales.
- The geometric channels (#1, #3, #4) follow the SDK convention: straight lines on screen between the anchors.
