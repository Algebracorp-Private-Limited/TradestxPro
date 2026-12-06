# XChart PRO — Drawing Inventory (B.01 baseline)

## Existing SDK tools (27, `lib/xchart-sdk/drawings/types.ts`)

| Group | Tools |
|---|---|
| Lines | trendline, ray, extended-line, horizontal-line, horizontal-ray, vertical-line, arrow |
| Channels | parallel-channel, regression-channel (±2σ fixed) |
| Pitchfork | pitchfork (Andrews) |
| Fibonacci | fib-retracement, fib-extension, fib-timezones, fib-fan, fib-channel |
| Shapes | rectangle, ellipse, triangle, polygon |
| Annotations | text, price-label, callout |
| Measurement / trading | price-range, date-range, date-price-range, long-position, short-position |

Anchors are time/price (or logical index on derived charts) — never pixels. Rendering, hit-testing, editing,
undo/redo, magnet snapping, lock/hide and serialisation exist in `manager.ts` and are covered by
`tests/xchart-drawings.test.ts`.

## /charts (production page) at audit time

Legacy engine drawings: trend, ray, hline, rect, fib (5) + cursor; stored in `localStorage` without schema
version; undo removes the last drawing; no redo. **Gap:** two drawing implementations. B.03 removes it by
attaching the SDK `DrawingManager` to the engine and migrating saved legacy drawings.

## B.04–B.07 plan: 94 named capabilities (planning counts)

| Package | Named | Deterministic manual tools | Analytical generators (OHLCV) | Data-dependent (unavailable until data/engine) |
|---|---|---|---|---|
| B.04 Trendlines | 30 | 1–10 | 11–20, 22–27 | 21 OI (calc ready, needs OI input), 28 liquidity, 29 order flow, 30 gamma |
| B.05 Channels | 18 | 1–4 | 5–9, 11–15 | 10 OI (calc ready), 16 liquidity, 17 order flow, 18 gamma |
| B.06 Fibonacci | 22 | 1–11 | 12–16, 18, 21–22 | 17 OI (calc ready), 19 liquidity, 20 gamma |
| B.07 Pitchfork | 12 | 1–4, 6 | 5, 7, 9, 10, 12 | 8 OI (calc ready), 11 liquidity |
| B.07 Gann | 12 | 1–5 | 6–12 | — |

Known overlaps to reconcile (not double counted): Regression Trendline (B.04 #23) is the centre line of the
Regression Trend Channel (B.05 #2); Standard Deviation Channel (B.05 #6) vs Regression Channel deviation
setting; Keltner/Donchian drawings vs the existing Keltner/Donchian indicators (anchored drawing vs rolling
indicator — counted as drawings only); Pitchfan appears in both Fibonacci (#11) and pitchfork families (counted
once). Final distinct counts are reported in the B.07 milestone report.
