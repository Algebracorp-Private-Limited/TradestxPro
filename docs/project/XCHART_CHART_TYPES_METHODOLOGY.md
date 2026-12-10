# Advanced chart types and compare — methodology (B.26)

| Part | File |
|---|---|
| Type list, settings, derived build, compare rebasing | `lib/xchart-pro/chart-types.ts` |
| Chart rendering (time and price axes, compare overlays) | `components/chart/price-chart.tsx` |
| Settings strip and compare strip | `components/chart/pro/chart-type-panel.tsx` |
| Terminal wiring (chart type menu, `compare` action, layout persistence) | `components/chart/chart-terminal.tsx`, `lib/xchart-pro/workspace.ts` |
| Drawing suspension on price axes | `components/chart/pro/use-chart-drawings.ts` |
| Tests | `tests/xchart-pro-chart-types.test.ts` |

## 1. What changed

The /charts terminal previously offered 5 styles (candles, Heikin-Ashi, bars, line, area). It now offers the 16 types
the chart engine and the XChart SDK already implement. Nothing new was computed:

| Axis | Types |
|---|---|
| Time (11) | candles, hollow candles, Heikin-Ashi, bars (OHLC), high-low, line, line with markers, step line, area, baseline, columns |
| Price (5) | Renko, Kagi, Point & Figure, Line break, Range bars |

The price-based types are built by the SDK's `DerivedSeriesEngine` (`lib/xchart-sdk/derived`). A test checks the
terminal's points are identical to the SDK's `computeDerived` for every kind. There is no second implementation.

These are display types, not indicators, strategies, detectors or drawing tools: **no register count changes**.

## 2. Price-based types

- **Settings:** a subset of the SDK settings is editable (size method, size, ATR period, reversal, source, wicks or
  lines). `cleanSettings` validates them with the SDK's `resolveSettings`: unknown keys are dropped and an invalid
  value falls back to the SDK default. Colours follow the theme. Settings persist per type in the saved layout.
- **Defaults:** Renko, Kagi, Point & Figure and Range bars default to the SDK's ATR sizing (1 × ATR(14)) rather
  than the SDK's fixed 1-point size, so sizes scale with the instrument. **Defaults** restores these.
- **Axis labels:** each point carries its source candle's time, so the axis labels show when a point was formed;
  several points can share one date, and the spacing is not proportional to time.
- **Methodology and path:** the strip shows the SDK methodology text. When a point was built from a reconstructed
  intrabar path (OHLC path assumption) the SDK's `PATH_ASSUMPTION` note is shown.
- **Provisional points:** points produced by the forming bar are counted and labelled provisional; they can change.
- **Errors:** settings that would produce too many points are refused by the SDK guard. The message is shown and the
  chart falls back to candles; nothing is drawn from a partial result.
- **Logical axis:** the x-axis is the point sequence, not time. Therefore the following are hidden, with a notice:
  - drawings (time anchors) — the drawing layer is suspended and restored when a time type is chosen;
  - markers, scripts, volume/OI overlays and compare series;
  - indicators that need volume or session time (`requires` of the indicator definition). Other indicators are
    computed **on the derived bars**, which is stated in the notice.
- The XRisk planner still computes on time bars but cannot draw on a price axis (button disabled with the reason).

## 3. Heikin-Ashi

Heikin-Ashi bars are averaged values. The last-price line shows the **real** last close, not the Heikin-Ashi close.

## 4. Compare

- Up to 3 symbols, loaded from the existing `/api/charts/bars` endpoint (no new API).
- Rebased to the main symbol: from the first timestamp both series share, value = main close × other close / other
  close at that bar. Bars match on **exact timestamps**; a missing bar is a gap (NaN), never filled or interpolated.
- The strip shows how many bars matched. Compare is available on time-based types only.

## 5. Limitations

- No percent-scale mode for compare (rebased prices only).
- Derived types recompute on settings change; very small sizes on long histories are refused by the SDK guard.
- Drawings made on a time axis are not translated to price-based axes.
