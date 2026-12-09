# XChart Pro — Fibonacci methodology (Phase 4.1B.06)

This document covers the 22 Fibonacci capabilities. Code:
- Level maths: SDK `lib/xchart-sdk/drawings/geometry.ts` (`fibRetracementLevels`, `fibExtensionLevels`).
- SDK tools: retracement, extension, channel, time zones, fan, in `lib/xchart-sdk/drawings/tools.ts`.
- New drawing tools: `lib/xchart-pro/tools/fib.ts`.
- Automatic tools: `lib/xchart-pro/analytics/fib.ts`.
- Integration contracts: `lib/xchart-pro/contracts/zones.ts`.

Tests: `tests/xchart-pro-fibonacci.test.ts`.

> Fibonacci ratios are **reference levels** that traders watch. Nothing in this module claims that price will react at, reach, or respect a Fibonacci level. Statistic 21 measures how often this chart's own past pullbacks ended near these ratios, compared with non-Fibonacci control ratios. It describes the past and is not a forecast or a probability.

## 1. Ratios

| Set | Ratios |
|---|---|
| Retracement (default) | 0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.705, 0.786, 0.886, 1 |
| Extension | 1.272, 1.414, 1.618, 2, 2.272, 2.618, 3.618, 4.236 |
| Custom | Any finite ratio with \|r\| ≤ 1000, including negatives (for example −0.272, −0.618); at most 32 per drawing |

- Presets: Retracement · standard, Retracement · common, Extension · common, Retracement with negative extensions. They are **parameter presets** and are not counted as tools.
- Reset restores the tool's default set.

## 2. Settings (all tools that draw levels)

| Setting | Style key | Notes |
|---|---|---|
| Add or remove ratio | `levels` | The editor sorts, de-duplicates and validates the list |
| Show or hide one level | `hiddenLevels` | The ratio stays in `levels`, so its colour is kept |
| Per-level colour | `levelColors` | Same index as `levels`; CSS colours only |
| Reverse | `reverse` | Measures from the other anchor (retracement, channel, fan) |
| Price / ratio labels | `priceLabels`, `percentLabels` | Both are on by default |
| Label alignment | `labelAlign` | left, center or right |
| Left / right extension | `extendLeft`, `extendRight` | |
| Line style, width, colour | `lineStyle`, `lineWidth`, `color` | |
| Fill between levels | `fillOpacity` | Bands between consecutive visible levels |
| Logarithmic calculation | `logScale` | See §3 |
| Editable anchors | — | Every anchor can be dragged (drawing engine) |

The manager validates every key (`validateStyle`) before it accepts a drawing, so a corrupt saved layout cannot inject non-numeric levels or script URLs as colours.

## 3. Formulas and anchor semantics

Notation:
- A, B, C are the anchors in drawing order.
- r is a ratio.
- "Bar" is the bar index (§5).

| # | Tool | Anchors | Level for ratio r |
|---|---|---|---|
| 1 | Retracement | A, B | linear: B − (B − A)·r; log: exp(ln B − (ln B − ln A)·r) |
| 2 | Trend-based extension | A, B, C | linear: C + (B − A)·r; log: C·(B/A)^r |
| 3 | Channel | A, B (base line), C (width) | The base line shifted by r·(C − line(C)) |
| 4 | Time zones | A, B (unit = B − A bars) | Vertical lines at A + Fₙ·unit, with Fₙ = 0, 1, 2, 3, 5, 8, 13, … |
| 5 | Speed resistance fan | A, B | Ray from A through (B.bar, B − (B − A)·r) |
| 6 | Trend-based time | A, B, C | Vertical lines at C.bar + r·(B.bar − A.bar) |
| 7 | Circles | A (centre), B | Circles of radius r·\|AB\| around A |
| 8 | Spiral | A (centre), B | Golden spiral ρ(θ) = \|AB\|·φ^(2θ/π), turning through B |
| 9 | Speed resistance arcs | A, B (centre) | Half-circles of radius r·\|AB\| around B, opening back towards A |
| 10 | Wedge | A (apex), B, C | Arcs of radius r·\|AB\| between rays AB and AC |
| 11 | Pitchfan | A, B, C | Rays from A through B + r·(C − B) |

**Reverse.** Swaps A and B before the formula is applied, so 0% sits on A instead of B.

**Rising and falling anchors.**
- The formulas are signed, so a falling A→B gives levels above B.
- Labels show the ratio (r·100 %) and the computed price.

**Zero-length anchors.**
- Retracement and extension collapse to a single price.
- The bar–price geometric tools (7–11) draw nothing and show the label "Zero-length anchors: no levels".

**Logarithmic calculation.**
- Equal ratios mean equal *percentage* moves. For example, 50% of 100 → 400 is 200, the geometric mean, not 250.
- This needs strictly positive prices. Otherwise the tool shows "Log levels need positive prices" and draws no levels.
- It is independent of the chart's display scale: a linear calculation on a log chart (and the reverse) is allowed and drawn correctly, because levels are converted to y with the pane's own `priceToY`.

### Geometric tools 7–11 and zoom invariance

**Circles, arcs, spirals and wedges are defined in a bar–price frame.**
- The unit of the frame is the vector A→B: one unit along x is (B.bar − A.bar) bars, and one unit along y is (B − A) price.
- Every point of the curve is computed in (bar, price) and only then mapped to pixels.

**Consequences:**
- Zoom, pan, horizontal or vertical resize and a log display scale change only the pixel picture. The bar and price of every point on the curve stay the same. The test inverts the rendered polyline at three geometries and compares the points.
- A "circle" is a circle in the A→B frame. In pixels it is an ellipse unless the chart happens to show A→B at 45°. This is deliberate: a pixel circle would change meaning whenever the user zooms.
- The pitchfan rays are extended to the right edge of the plot. Only their extent depends on the view, not their direction.

## 4. Lifecycle of automatic retracement zones

States follow the overlay lifecycle contract (B.03):

| Event | Rule (swing A→B, depth d = (B − x)/(B − A)) |
|---|---|
| CONFIRMED | The pivot B is confirmed (k bars after it, §5) |
| TESTED | A bar reaches d ≥ 38.2% and closes at d ≤ 78.6%. Counted once per entry into the band; at most 8 tests |
| WEAKENED | A close beyond 78.6% |
| INVALIDATED | A close beyond 100% + tolerance (0.1×ATR), which breaks the swing start |
| EXPIRED | Price exceeds the swing end B + tolerance; the swing extended, so the levels are stale |

Lifecycle evaluation starts at the confirmation bar, never at B itself.

## 5. Time conventions

- All time projections (time zones, trend-based time, the x-unit of tools 7–11) count **bars**, not calendar time.
- Weekends, holidays and session gaps therefore do not consume projection distance. Friday → Monday is one bar. This is tested on a weekday series with 3-day gaps.
- Projections beyond the last loaded bar use the chart's future-bar mapping (`xOfIndex` of a virtual index), consistent with the rest of the drawing engine.
- A calendar-time convention is not offered, because on a session-based market it would place lines inside closed periods.

## 6. Swing detection used by automatic tools

`zigzag(bars, asOf, {k = 3, minAtr = 2})` works as follows:
- A bar is a pivot high (low) if its high (low) is strictly greater (lower) than the k bars on each side. It is therefore **confirmed at i + k** and is never used before that bar.
- Pivots alternate. A same-kind pivot replaces the previous one only if it is more extreme.
- A leg is kept only if its size is at least minAtr × ATR(14), measured at the confirmation bar.
- Only bars ≤ asOf are read. The causality test runs every automatic tool on the full history, on a truncated history and on a history with altered future bars, and requires identical output.

## 7. Automatic tools

| # | Tool | Method | Data / status |
|---|---|---|---|
| 12 | Auto retracement | Last confirmed swing; lifecycle §4 | OHLC |
| 13 | Auto extension | Last three alternating pivots A, B, C; levels 0, 0.618, 1 and the extension set; TESTED at the 100% projection; INVALIDATED on a close beyond C | OHLC |
| 14 | MTF confluence | Golden-zone ratios (38.2/50/61.8/78.6) of the last base swing and of the last swing on bars resampled by factor 5 (k = 2). Levels within 0.25×ATR are marked. A higher-timeframe bar counts only once it is complete | OHLC |
| 15 | Cluster zones | Retracement ratios of the last 6 legs plus 100/127.2/161.8% extensions. Clusters are single-linkage within 0.3×ATR; a zone needs ≥ 3 levels from ≥ 2 legs; the top 5 are kept | OHLC |
| 16 | Volume-confirmed | Cluster zones whose volume density over the last 300 bars is ≥ 1.5× the median of 40 price bins | OHLCV. **Approximation**: each bar's volume is spread uniformly over its range. Not traded volume at price |
| 17 | OI-confirmed | The swing's OI change (build-up / short covering / long unwinding / short build-up, ≥ 2%) and the pullback's OI change. Confirmed when the swing was a build-up and the pullback a covering or unwinding | OI per bar. OI readings describe aggregate open interest, not dealer or participant positioning |
| 18 | VWAP-Fib | VWAP anchored at the last swing's start, compared with its levels (0.25×ATR) | Volume; unavailable if > 20% of bars lack volume |
| 19 | Liquidity-Fib | — | **Blocked (B.40)**: needs historical order-book depth; displayed book quantity is not executed volume |
| 20 | Gamma-Fib | The 3 strikes with the largest unsigned Γ·OI·lot·S²·1% within 0.5×ATR of the levels | **Gated (B.42)**: needs a verified option-chain snapshot. Unsigned, so no direction or dealer positioning is implied |
| 21 | Statistical outcome analysis | §8 | OHLC; needs ≥ 20 resolved swings |
| 22 | Zone lifecycle | The 38.2–61.8% zones of the last 4 legs, each with lifecycle §4 | OHLC |

The zones of tools 15 and 22 are exposed through two integration contracts:
- `FIB_ZONE_PROVIDER` implements the `SmartZoneProvider` contract for XSmart Zones.
- `FIB_FRAME_SOURCE` implements the `FrameLevelSource` contract for XFrame. It returns the 7 retracement levels of the last swing.

Both are typed and validated by `validateSmartZone`: bounded score, lo ≤ hi, confirmed no earlier than formed. They do not duplicate any study engine: they reuse the pivot and ATR code from `analytics/core.ts`.

## 8. Statistical outcome analysis (21)

**Depth of a pullback.** For consecutive confirmed pivots P₀, P₁, P₂, the depth of the pullback after leg P₀→P₁ is

d = \|P₂ − P₁\| / \|P₁ − P₀\|

A depth is counted only when P₂ is followed by a further confirmed pivot, so the pullback cannot still deepen.

**Comparison.** The analysis compares two counts:
- the number of depths within ±δ (δ = 0.025) of the Fibonacci ratios {0.382, 0.5, 0.618, 0.786};
- the number within ±δ of the control ratios {0.3, 0.45, 0.55, 0.7}, which cover the same total width.

**Uncertainty and output.**
- Both counts are reported with Wilson 95% intervals.
- "Detectable difference" is reported only when the two intervals do not overlap.
- With fewer than 20 swings the tool returns `unavailable`.

**What the output means.** It is a description of this chart's history. It is not a probability that a level will hold, and it is not presented as a confidence score.

## 9. Validation summary

| Requirement | Test |
|---|---|
| Rising and falling anchors; reverse; zero-length anchors; linear and log; non-positive prices | "level maths" |
| Every setting: colours, hidden levels, label modes and alignment, fill, log | "all 11 standard tools render…" |
| Zoom, pan, resize, log display scale | "…keep their bar–price meaning…" |
| Session gaps and bar-index convention | "time projections count trading bars…" |
| Serialisation and reload | "serialisation and reload…" |
| Causality, overlay contract, zone contracts | "every automatic Fibonacci tool is causal…" |
| Lifecycle states | "automatic retracement…" (tested, invalidated, expired) |
| Wilson interval; Fibonacci versus control | "outcome statistics…" |

## 10. Overlaps and counting

- The SDK's five Fibonacci tools are counted once, as B.03 inventory upgraded here. Only tools 6–11 are new manual drawing tools.
- The automatic tools 12–18, 21 and 22 are counted as automatic analytical tools. Tools 19 and 20 are counted as planned or gated, not completed.
- Presets, colour schemes and the retracement/extension variants of the same tool are **not** counted separately.
- Auto-retracement (12) and the zone lifecycle (22) share the lifecycle function but differ in scope: one swing versus the last 4 legs as zones. The cluster (15) and volume-confirmed (16) tools share the cluster builder; 16 adds volume filtering. These overlaps are disclosed here and the shared code is not counted twice.
