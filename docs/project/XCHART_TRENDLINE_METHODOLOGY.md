# XChart Pro — Trendline methodology (Phase 4.1B.04)

This document covers the 30 trendline capabilities, the maths behind the automatic tools, and how no-lookahead is guaranteed.
Code:
- `lib/xchart-sdk/drawings/tools.ts`: standard tool statistics (`lineStats`).
- `lib/xchart-pro/tools/lines.ts`: the info line, trend angle, cross line and price zone.
- `lib/xchart-pro/analytics/{core,trend}.ts`: the automatic tools.
- `lib/xchart-pro/auto-tools.ts`: the catalogue of automatic tools.
- `lib/xchart-pro/alerts.ts`: drawing alerts.
- `lib/xchart-pro/style-templates.ts`: style templates.

Tests: `tests/xchart-pro-trendlines.test.ts`.

## 1. Standard tools (1–10)

| # | Tool | Engine id | Source |
|---|------|-----------|--------|
| 1 | Trendline | `trendline` | SDK |
| 2 | Ray | `ray` | SDK |
| 3 | Info line | `info-line` | Pro extension: Δprice, Δ%, bars, elapsed time, angle on screen |
| 4 | Extended line | `extended-line` | SDK |
| 5 | Trend angle | `trend-angle` | Pro extension |
| 6 | Horizontal line | `horizontal-line` | SDK |
| 7 | Horizontal ray | `horizontal-ray` | SDK |
| 8 | Vertical line | `vertical-line` | SDK |
| 9 | Cross line | `cross-line` | Pro extension |
| 10 | Arrow | `arrow` | SDK |

The Pro extension tools are added to the single SDK `DrawingManager` through `registerTool`. No second drawing engine exists.

### Settings

The properties panel (`DrawingProperties`) and the validated style keys cover the following settings:
- Anchor editing, by dragging or by typing an anchor price.
- Colour and thickness (1–8 px).
- Line style: solid, dashed or dotted.
- Extension to the left or right.
- Price labels (`priceLabels`) and time labels (`timeLabels`).
- Percentage change (`percentChange`) and bar count (`barCount`).
- Visibility and locking.
- Per-timeframe visibility.
- Alerts: cross-up, cross-down, enter zone and exit zone. An alert fires on a bar close and never on an intrabar tick.
- Per-tool style templates: save, apply and reset. Templates are stored in the browser and run through `validateStyle` before they are applied.

### Trend angle semantics

- The angle shown in degrees is a screen angle. It changes with zoom and with the price-axis scale, so it is labelled "(screen)". The registry marks this tool as visual-only on a log scale.
- Two scale-invariant measures are shown alongside it:
  - **Slope per bar:** `(p₂ − p₁) / Δbars`.
  - **Compounded % per bar:** `((p₂ / p₁)^(1/Δbars) − 1) · 100`.

  Both are computed from the time-price anchors and the bar index. They do not change on zoom, pan or resize.
- The tests check that doubling every price leaves the % per bar unchanged, and that the screen angle does change with pixel geometry.

## 2. Shared primitives of the automatic tools

| Concept | Definition |
|---|---|
| `asOf` | Index of the last bar the tool may read. Every generator reads only `bars[0..asOf]`. |
| ATR | Wilder ATR(14), computed causally. |
| Swing pivot | Bar `i` is a pivot high when `h[i]` is the maximum of `h[i−k..i+k]`, and a pivot low when `l[i]` is the minimum of `l[i−k..i+k]`. Default `k = 3`. **A pivot is confirmed at `i + k`.** It does not exist for any `asOf < i + k`. |
| Touch tolerance | `tol = 0.25 × ATR(asOf)` by default (`tolAtr`). Tolerance is volatility-adjusted, so it scales with the instrument's price level and its current range. |
| Line | Defined by two anchors in bar-index space: `y(x) = p₁ + (p₂ − p₁)(x − i₁)/(i₂ − i₁)`. It is stored as time-price anchors. |
| Violation | Any **close** between two anchors that lies more than `tol` beyond the line on the wrong side. |
| Minimum touch count | 2 for a swing line. 3 for a multi-touch line (`minTouches`). |

### Lifecycle (`lineLifecycle`)

The lifecycle is evaluated only on bars after the line's confirmation bar, up to `asOf`.

- **Touch:** the bar reaches the line within `tol` and closes on the line's side. This records TESTED.
- **Break:** `confirmBars` consecutive closes beyond the line by more than `tol`. The default is 1 for structural lines and 2 for the breakout tool. A break invalidates the line as support or resistance.
- **Retest:** after a break, price comes back within `tol` of the line and closes on the break side.
- **Failure:** after a break, a close back on the original side by more than `tol`. This marks the breakout as failed (INVALIDATED).
- **Expiry:** a line leaves the result once its anchors fall outside `lookback` (300 bars).

Each overlay records three times:
- `formationTime`: the second anchor;
- `confirmationTime`: the bar at which the last anchor pivot was confirmed;
- `lifecycle[]`: every transition, each with its bar time.

The overlay contract (`validateOverlay`) rejects a confirmation earlier than formation and rejects probability language.

## 3. Automatic tools (11–30)

| # | Tool | Method | Data |
|---|------|--------|------|
| 11 | Auto swing trendline | Latest pair of confirmed same-kind pivots, at most 5 pivots apart, with no close violation between them. | OHLC |
| 12 | Support zones | Confirmed pivot lows within the lookback are sorted by price and clustered when they lie within 0.5·ATR of each other. A zone needs ≥ 2 members and is at least 0.2·ATR wide. It is confirmed when its 2nd member is confirmed, and invalidated after a close beyond the zone by more than tol. | OHLC |
| 13 | Resistance zones | Same method as #12, using pivot highs. | OHLC |
| 14 | Supply zones | Mirror of #15: an impulse downward. | OHLC |
| 15 | Demand zones | A base of ≤ 5 bars whose range is ≤ 0.6·ATR, followed by an impulse bar whose body is ≥ 1.5·ATR upward. The zone spans the base's low to high. States: fresh, tested (price returned into it), invalidated (a close below it). | OHLC |
| 16 | Multi-touch trendline | Searches all pivot pairs among the last 40 pivots and keeps the line with the most touches within `tol` (at least 3). Ties go to the line with the latest touch. There must be no violation from the first touch to the last. | OHLC |
| 17 | Breakout trendline | Line from #16 with a 2-touch minimum, falling back to #11. Breakout = 2 consecutive closes beyond `tol`, then the retest and failure states above. States reported: watching, broken, retested, failed. | OHLC |
| 18 | ATR-adjusted trendline | Swing line ± `m·ATR(14)` at `asOf` (default `m = 1`). | OHLC |
| 19 | MTF trendline | Resamples into groups of `factor` bars (default 5) and uses **completed groups only**: the group that is still forming is excluded. Pivots are found on the higher timeframe. The line is mapped back to the base bars that hold each group's extreme. Confirmation = the close of the group that confirms the pivot. | OHLC |
| 20 | Volume-weighted trendline | WLS fit of typical price `(h+l+c)/3`, weighted by volume over the window (default 50). Unavailable when fewer than 80% of bars have positive volume. | OHLCV |
| 21 | OI-confirmed trendline | Swing line plus the change in OI from the first anchor to `asOf`. The direction comes from the line's slope. The reading uses standard F&O build-up terms: rising line with ΔOI ≥ +2% = long build-up; falling line with ΔOI ≥ +2% = short build-up; rising line with ΔOI ≤ −2% = short covering; falling line with ΔOI ≤ −2% = long unwinding. Support counts as confirmed only on long build-up, resistance only on short build-up. **Unavailable** when fewer than 80% of bars carry OI. This reading **does not describe dealer positioning**. | OHLC+OI |
| 22 | VWAP-aligned trendline | Swing line compared with the VWAP anchored at its first pivot: `ΣTP·v / Σv` from the anchor. Aligned = the slopes share a sign and differ by ≤ 0.05·ATR per bar. **Unavailable** without volume. | OHLCV |
| 23 | Regression trendline | OLS fit of close on bar index over a window (default 100). Reports slope, R², σ, standard error and t. This is the centre line of the B.05 regression channel; the channel adds the bands. | Close |
| 24 | Quantile trendline | Exact linear quantile regression (see §4). Support uses τ = 0.1 on lows. Resistance uses τ = 0.9 on highs. | OHLC |
| 25 | Adaptive trendline | WLS with exponential weights. The half-life is set by Kaufman's efficiency ratio `ER = |c[t]−c[t−n]| / Σ|Δc|` (n = 20): `HL = HLmax − ER·(HLmax − HLmin)`, with defaults 50 and 5. A straight path gives `ER = 1`, which gives the shortest half-life. | Close |
| 26 | Trend strength | Score = **100·R²** of the OLS fit of log(close) on bar index (window 50). Direction is set only when \|t\| ≥ 2. The % per bar equals `(e^slope − 1)·100`. The score measures fit quality. **It is not a probability.** | Close |
| 27 | Trend exhaustion | A count from 0 to 3 of independent signals: (a) \|close − OLS fit\| ≥ 2σ of residuals; (b) ≥ 9 consecutive closes beyond the close 4 bars earlier; (c) RSI(14) divergence between the last two confirmed pivots. **It is a count, not a forecast.** | OHLC |
| 28 | Liquidity-confirmed trendline | **Unavailable** (blocker B.40). It needs verified market-depth history. Displayed book quantity is not executed volume. | Depth |
| 29 | Order-flow-confirmed trendline | **Unavailable** (blocker B.34). Changes in cumulative volume between quotes are not trade events. | Trades |
| 30 | Gamma-confluence trendline | Needs an option chain with verified provenance whose exchange time is ≤ the chart's `asOf`. Confluence = one of the 3 strikes with the largest **unsigned** Γ·OI·lot·S²·1% lies within 1·ATR of the line's price. Without a chain it is **unavailable** (blocker B.42). No direction and no dealer position is implied. | Chain |

Tools 28–30 stay planned in the rail until their capabilities are verified. Each function exists and returns an explicit unavailable reason, so no confirmation is fabricated.

## 4. Formulas

**Ordinary and weighted least squares (WLS).** With weights `w`:
- `b = (Σw·Σwxy − Σwx·Σwy) / (Σw·Σwx² − (Σwx)²)`
- `a = (Σwy − b·Σwx) / Σw`
- `R² = 1 − SSR/SST` (both weighted)
- `σ = √(SSR/(n−2))`
- `SE(b) = σ / √(Σw(x−x̄)²)`
- `t = b / SE(b)`

`wls` returns null when there are fewer than 2 points or when the x values are degenerate.

**Linear quantile regression** minimises `Σ ρτ(yᵢ − a − bxᵢ)`, where `ρτ(e) = e·(τ − 1[e<0])`. The objective is a piecewise-linear convex function, so an optimum passes through at least two data points.

For each anchor point `j`:
- The loss as a function of `b` is convex and piecewise linear.
- Its breakpoints are the slopes `sᵢ = (yᵢ − yⱼ)/(xᵢ − xⱼ)`.
- The minimum lies at the weighted τ-quantile of `{sᵢ}`, with weights `|xᵢ − xⱼ|`.

The algorithm evaluates the loss at that slope for each `j` and keeps the best result. This is **exact**, with cost O(n² log n). The window is capped at 400 bars.

The test compares the result with brute-force enumeration of every interpolating line on random data, at τ ∈ {0.1, 0.5, 0.9}.

**Wilder ATR:**
- `TR = max(h − l, |h − c₋₁|, |l − c₋₁|)`
- `ATR₁₄` is seeded with the simple mean of the first 14 TR values.
- After that, `ATRₜ = (13·ATRₜ₋₁ + TRₜ)/14`.

## 5. No-lookahead guarantees (tested)

1. A pivot at `i` is returned only when `asOf ≥ i + k`. For several `asOf` values the test compares `pivots(asOf)` with `allPivots.filter(confirmedAt ≤ asOf)`.
2. Each of the 20 automatic tools is run three ways: on the full series, on the series truncated at `asOf`, and on a series whose post-`asOf` bars are replaced with a different path (3× prices, opposite drift). All three outputs must be byte-identical.
3. Every overlay has `confirmationTime ≤ bars[asOf].t`, and no anchor falls after `asOf`. The one exception is a projection label, which may sit at most 2 bars ahead, as a label only.
4. The MTF tool excludes the forming higher-timeframe group. It confirms only at a group's last base bar.
5. The breakout tool reports "watching" at the bar before the second confirming close.
6. The gamma tool rejects a chain whose exchange time is later than the chart's `asOf`.

## 6. Overlaps (to avoid inflating counts)

- The regression trendline (#23) and the B.05 regression channel share the same OLS fit. B.04 counts the line; B.05 counts the bands and statistics.
- The support and resistance zones (#12, #13) share one clustering routine but are counted separately: they use different pivot kinds and different alerts.
- The supply and demand zones (#14, #15) also share one routine and are mirror images, so the same reasoning applies.
- The auto swing (#11) and multi-touch (#16) tools use different search rules (latest valid pair versus most touches). Both feed the breakout tool (#17), which adds only the lifecycle.
