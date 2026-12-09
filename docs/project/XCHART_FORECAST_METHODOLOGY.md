# XChart Pro — Forecasting and projections (Phase 4.1B.10)

| Part | File |
|---|---|
| Drawing tools | `lib/xchart-pro/tools/forecast.ts` |
| XForecast analytics | `lib/xchart-pro/analytics/forecast.ts` |
| Engine | `XFORECAST_ENGINE` in `lib/xchart-pro/auto-tools.ts` |
| Tests | `tests/xchart-pro-forecast.test.ts` |

> **Principles**
> - Nothing in this package fabricates market data.
> - Hypothetical objects (bar pattern, scenario path) are labelled "not market data" on the chart. They live only in the drawing layer and never enter the bar series, indicators, alerts or analytics.
> - Every evaluation uses bars that actually printed.
> - The volatility cone describes the range of past moves. It is not a directional forecast, and its reliability is *measured*, never assumed.

## 1. Forecast

Two anchors: a source (bar and price) and a target (price and time, which may be in the future).

| Outcome | Rule |
|---|---|
| Reached | The first bar strictly after the source, up to the target bar, whose high (up forecast) or low (down forecast) touches the target price. The source bar itself never counts. |
| Not reached | No bar touched the target, and the loaded data reaches the target bar. |
| Pending | Otherwise. The label shows the bars left. |

- **Max adverse move:** the largest move against the forecast before the outcome, as a % of the source price.
- **Scope:** the evaluation uses only loaded bars. It describes what happened; it is not a hit-rate statistic.

## 2. Projection

- **Anchors:** A, B, C.
- **Target for ratio r:** price C + r·(B − A), at C + r·(bars from A to B). The default r is 1, the conventional measured move. Other ratios can be added in the level editor.
- **Labels:** price, % change from C, and bars. The tool is labelled "convention, not a forecast".

## 3. Bar pattern (hypothetical)

- **Anchors:** A and B choose a range of real bars; C sets where the copy starts and its first open.
- **Scaling:** each price is multiplied by C.price / (first bar's open). Percentage moves are therefore kept, so the copy looks the same on linear and log scales.
- **Display:** at most 500 bars, drawn as dashed hollow candles labelled "Hypothetical copy of N bars (not market data)".

## 4. Scenario path (hypothetical)

- **Anchors:** 3 to 64 points, joined by a dashed path with an arrow.
- **Labels:** each leg's % change and the overall change, labelled "Hypothetical scenario path (not market data)".
- **No candles:** none are synthesised.

## 5. Volatility cone and the XForecast engine

**Cone at bar a.**
1. For each horizon h = 1…H (default 20, editable as *Horizon*), collect the overlapping h-bar log returns ln(Cₜ / Cₜ₋ₕ) over the 500 bars ending at a. Only bars up to a are read.
2. Each band with central coverage c (default 50%, 80% and 95%, editable in the level editor) spans the type-7 quantiles (1 − c)/2 and (1 + c)/2.
3. The band is drawn as the anchor close × exp(quantile).
4. A horizon with fewer than 10 returns is not drawn. At least 60 one-bar returns are needed.

**Properties.**
- The cone is *unconditional*: it does not adjust to the current volatility regime.
- It includes the sample's drift.
- Overlapping returns make long-horizon quantiles noisier than their sample count suggests.

**Causality.** Changing every bar after the anchor leaves the cone unchanged, both in the analytics and in the rendered drawing. This is tested.

**Out-of-sample coverage.**
1. At each of the last 250 origins t whose h-bar outcome is known (t + h ≤ asOf), rebuild the cone from closes[0..t].
2. Check whether the realised return ln(C₍ₜ₊ₕ₎ / Cₜ) lies inside each band.
3. Report the hit rate with a Wilson 95% interval and the number of non-overlapping windows.

Neighbouring outcomes overlap, so they are dependent and the Wilson interval is optimistic. The methodology text says so.

**Automatic tool and engine.**
- The automatic tool places a cone with one anchor at the last completed bar and puts the measured coverage in the overlay evidence.
- Fewer than 30 evaluable origins returns *unavailable*.
- `XFORECAST_ENGINE` publishes the same result through the shared engine interface (B.07.5). It passes `runEngine` validation: registered drawing type, valid style, no anchor after the last bar.

**Validation.**

| Series | Result |
|---|---|
| i.i.d. log returns | The 50%, 80% and 95% bands each cover within 10 percentage points of nominal (600 origins). |
| Volatility tripled for the last 400 bars | The 80% band's Wilson upper bound falls below 80%. |

The second row is deliberately reported rather than hidden: an unconditional cone under-covers after a regime change.

## 6. Counting

| Change | Tools |
|---|---|
| +5 manual drawing tools | Forecast, projection, bar pattern, scenario path, volatility cone |
| +1 automatic analytical tool | XForecast volatility cone (coverage-tested) |

- XForecast moves from interface-only to implemented. Its scope is the empirical cone: no directional model and no probability of profit.
- Price, date, and date-and-price ranges were already counted (B.03) and are unchanged.
