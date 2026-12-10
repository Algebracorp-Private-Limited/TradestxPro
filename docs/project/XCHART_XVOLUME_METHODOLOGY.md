# XVolume Intelligence — methodology (B.23)

Source: `lib/xchart-pro/analytics/xvolume.ts` (calculations), `components/chart/pro/use-chart-xvolume.ts` (chart layer
and markers), `components/chart/pro/xvolume-panel.tsx` (strip and side panel). Tests: `tests/xchart-pro-xvolume.test.ts`.

## 1. Data and what it is not

All results come from the chart's OHLCV bars. The feed's volume field is the bar's total traded quantity reported by the
data source; it is not a list of trades.

- **Profiles are an approximation.** Each bar's volume is spread evenly over its high–low range (the B.11
  `volumeProfile` routine, reused, not re-implemented). That is a labelled approximation of volume at price. Traded
  volume at price needs trade-level data, which is planned for B.33–B.34. B.46 adds composite and exposure profiles.
- **Volume events are statistics of bar volume.** They are not identified trades, not buyer- or seller-initiated volume,
  not institutional activity and not order-book quantities. A cumulative-volume change in a quote stream is not treated
  as a trade event anywhere in this package.
- **No volume, no output.** If fewer than 80% of bars carry positive volume (common for indices and derived series),
  every function returns an "unavailable" reason instead of numbers.
- No probabilities, confidence scores or recommendations are produced.

## 2. Periodic profiles

Bars are grouped by IST calendar session (date), ISO week (Monday start) or month (`t + 19800 s`). A period needs at
least 5 bars; otherwise it gets a reason ("use a shorter timeframe") and no profile. The default is 24 price rows and a
70% value area, built outward from the POC (the B.11 rules). The last period is marked **developing**: its POC and value
area move as bars arrive, and it includes the forming bar. The chart draws the most recent 120 periods.

On the chart, each period gets a histogram from its first bar, scaled to 60% of the period width. Value-area rows are
tinted. The POC is a solid line (dashed while developing), and VAH and VAL are dotted lines.

## 3. Naked POCs

A completed period's POC is **tested** at the first later bar whose low–high range contains it. It stays **naked**
until that happens. Only bars after the period are examined. The developing period is never classified. Naked POCs are
drawn as dashed lines to the right edge with an `nPOC` axis label. The strip shows the nearest naked POC above and below
the last close. They are reference levels, not predictions that price will return to them.

## 4. Value migration

Each profiled period's value area is compared with the previous profiled period's value area:

- **higher**: VAL is above the previous VAH;
- **lower**: VAH is below the previous VAL;
- **inside**: contained in the previous value area;
- **outside**: contains the previous value area;
- **overlapping higher / lower**: otherwise, by POC direction;
- **unchanged**: identical.

The result describes placement only; it is not labelled bullish or bearish.

## 5. Relative volume (causal)

- **Daily and higher timeframes:** volume ÷ mean volume of the previous 20 bars. The current bar is excluded.
- **Intraday, per bar:** volume ÷ mean volume of the same IST time-of-day slot over up to 20 previous sessions, with at
  least 5 required. This removes the normal opening and closing volume pattern.
- **Intraday, session to date:** cumulative volume so far today ÷ the mean cumulative volume up to the same slot on
  those sessions.

Both measures use completed bars only (the forming bar's volume is partial). A test checks that changing later bars does
not change earlier values.

## 6. Volume events (causal)

z = (ln(1+v) − mean) / sd, over the previous 50 bars (log volume, because raw volume is heavily right-skewed). Event
types:

- **Volume spike:** z ≥ 2.5.
- **High-volume up / down extreme ("climax"):** a spike on a bar whose range is at least 1.5× the mean range of the
  previous 50 bars and that closes at the highest (lowest) close of the last 20 bars. It describes a high-volume extreme;
  it is not a reversal call.
- **Volume dry-up:** z ≤ −1.5.

The thresholds are fixed descriptive cut-offs, not fitted or optimised. Markers show only completed bars, at most the
latest 120.

## 7. Price movement per unit of volume

|close − open| ÷ volume at bar i, divided by the median of the same quantity over the previous 50 bars (at least 25
finite values). A value above 1 means price moved more than usual for its volume. This is a descriptive effort-versus-
result ratio. It is not the B.58 XEffort study.

## 8. Counts

The operational analytical overlays count goes from 0 to 3:

1. periodic volume profiles (session, week and month are parameters of one overlay, counted once);
2. naked-POC levels;
3. volume-event markers.

Relative volume and price efficiency are shown as read-outs; they are not added to the indicator count. Volume Patterns
in the pattern menu point to the volume-event overlay; no new detector is counted. Market breadth moves to B.54 because
it needs constituent-level series.

## 9. Performance

On 1,500 intraday bars (60 sessions), the full summary (profiles, POC tests, relative volume, events and efficiency)
runs in about 12–16 ms (Node, this container). The test asserts < 250 ms. Recomputation happens only when bars or settings change.

## 10. Limitations

- Profiles carry the uniform-distribution approximation. A wide-range bar spreads its volume evenly even though trading
  concentrated at a few prices.
- Session grouping uses the IST calendar date; it does not detect special sessions (Muhurat) or half days.
- Intraday relative volume needs at least 5 prior sessions of the same timeframe on the chart.
- There are no trade-level, bid/ask or delta measures; these are B.33–B.36.
