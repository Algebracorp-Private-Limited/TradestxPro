# XChart PRO — Candlestick Pattern Library (B.17)

Status: implemented and tested. Detection runs in the Python quant engine; the chart shows the results as markers.

## 1. Scope

| Part | Where |
|---|---|
| 61 TA-Lib detectors (unchanged rules) | `services/quant-engine/app/patterns/candlestick.py` |
| 11 original TradestXPro detectors | `services/quant-engine/app/patterns/candle_ext.py` |
| Context, confirmation, invalidation, in-sample statistics (shared by all 72) | `candlestick.detect` |
| Chart endpoint (bars loaded on the server) | `app/api/charts/patterns/route.ts` |
| Filtering, grouping and placing markers | `lib/xchart-pro/pattern-markers.ts` |
| Terminal toggle, filter and result strip | `components/chart/pro/use-chart-patterns.ts`, `components/chart/chart-terminal.tsx` |

TA-Lib (BSD licence) was already a dependency of the quant engine. No new dependency was added. The 11 new
detectors are written from their rule definitions in this document; no third-party detector code was copied.

## 2. Counting rule

A detector is counted once per distinct rule. The bullish and bearish sides of one rule count once, as TA-Lib's
own codes do (`CDLENGULFING` covers both). Presets of a parameter count once (NR4 is not added next to NR7).
Names that describe the same rule as an existing detector are aliases, not new detectors:

| Alias | Existing detector |
|---|---|
| Meeting lines | Counterattack (`CDLCOUNTERATTACK`) |
| Deliberation | Stalled pattern (`CDLSTALLEDPATTERN`) |
| Kicker | Kicking (`CDLKICKING`) |
| Pin bar | Hammer / shooting star |
| Descending hawk, ladder top | Mirror images of bullish-only TA-Lib rules (not added) |

Total: **72 candlestick detectors** (61 TA-Lib + 11 TradestXPro). This meets the 70+ target without counting
mirrors, presets or aliases.

## 3. The 11 TradestXPro detectors

Common definitions, all measured before the pattern so that a bar is never compared with its own size:

* `avgBody[i]` = mean of |close − open| over the 10 bars before bar i; `avgRange[i]` = mean of high − low over the
  same bars.
* Long body: ≥ 1.0 × `avgBody`. Small body: ≤ 0.5 × `avgBody`. Both are measured against the average at the
  pattern's first bar.
* A detector never fires until 10 bars of history exist before the pattern's first bar.

| Code | Rule (bar i is the last bar) | Output | Type |
|---|---|---|---|
| `TXPTWEEZERS` | Highs of bars i−1 and i are within 5% of `avgRange` and form the high of the last 5 bars; bar i−1 white, bar i black. Mirror at lows. | top −100 / bottom +100 | reversal |
| `TXPWINDOW` | Low of bar i above the high of bar i−1 (rising), or high below the prior low (falling). Shadows, not bodies. | ±100 | continuation |
| `TXPINSIDEBAR` | High < prior high and low > prior low (whole range, strictly). | neutral | indecision |
| `TXPOUTSIDEBAR` | High > prior high and low < prior low, closing beyond the prior close in its own colour's direction. Ranges, not bodies: this is not engulfing. | ±100 | reversal |
| `TXPSTOMACH` | After a decline (close of bar i−1 below the close 5 bars back), a long black bar, then a white bar that opens and closes at or above the black body's midpoint. Mirror after an advance. | ±100 | reversal |
| `TXPTOWER` | A long black bar, three small-bodied bars whose highs stay below its open, then a long white bar closing above all three. Mirror for a top. | ±100 | reversal |
| `TXPPAN` | Eight small-bodied bars whose lowest body sits in the middle half of the run, with both ends at least one `avgBody` higher, then a white bar opening above the prior body. Mirror (dumpling top) with a gap down. | ±100 | reversal |
| `TXPNR7` | Range strictly narrower than each of the 6 previous ranges. | neutral | indecision |
| `TXPNEWLINES` | 8 consecutive higher highs (−100) or lower lows (+100), reported once on the bar that completes the count. | ±100 | reversal |
| `TXPKEYREVERSAL` | Low below the prior low and the lowest of 10 bars, closing above the prior close (+100). Mirror at a 10-bar high. | ±100 | reversal |
| `TXPGAPPING2` | A falling window, then a second black bar with a lower high and close that leaves the gap open (−100). Mirror for white bars. | ±100 | continuation |

Thresholds are module constants (`PERIOD`, `LONG_BODY`, `SMALL_BODY`, `TWEEZER_TOL`, `NEW_LINES`, `NR_BARS`,
`TOWER_SMALL`, `PAN_BARS`, `LOCAL`) and are applied the same way to every symbol and timeframe.

## 4. Pattern type

Every detector has one type, used by the Patterns menu filters:

* **continuation** (15): windows, gapping two candles, the TA-Lib gap and method patterns, and the single-bar
  strength candles (marubozu, closing marubozu, long line).
* **indecision** (8): doji, long-legged doji, rickshaw man, high-wave, spinning top, short line, inside bar, NR7.
* **reversal** (49): all others.

The type records how the pattern is usually read. It is not a measured property.

## 5. Direction of indecision patterns (behaviour change)

TA-Lib returns +100 for indecision patterns such as a doji. Before B.17 this was reported as `"bullish"`, with a
bullish confirmation level. That was wrong, because these patterns have no direction. Since B.17, all 8 indecision
detectors report `direction: "neutral"`:

* **Confirmation:** the first close above the pattern high or below the pattern low within `confirmBars`. That
  side is reported as `breakout`.
* **Invalidation:** none. An indecision pattern has no direction to invalidate.
* **In-sample statistics:** occurrence count and the mean absolute move only (`avgAbsMovePct`). No hit rate is
  given, because there is no call to score.

## 6. Causality and bar completeness

* Detection at bar i uses bars ≤ i. The trailing averages exclude bar i itself.
* For every one of the 11 new detectors, a test confirms that removing all later bars leaves each detection
  unchanged (`test_original_detectors_have_no_look_ahead`).
* Confirmation, status and in-sample statistics use later bars. They are reported in separate fields and never
  feed back into detection.
* **Bar completeness.** The chart endpoint loads bars on the server, from the same source as the chart. Browser
  bars are never accepted. Only bars whose whole period has elapsed are analysed (`completedCount`), so a live
  quote merged into a forming candle is never a detection input. For daily bars this is conservative: a
  session's bar is analysed from the next calendar day. The response reports how many forming bars were excluded.

## 7. Display

* Bullish detections are drawn below the bar; bearish and neutral ones above it.
* Several detections on the same bar and side share one marker (for example "E+2"). Mixed directions use the
  neutral colour.
* At most 300 bars with markers are drawn: the most recent ones.
* The result strip shows the filter, counts by direction and status, the latest 4 detections with their
  confirmation and invalidation rules, and the engine's disclaimer and evaluation note.
* Colour-blind mode uses blue and amber.
* If the quant engine is not configured, the strip shows the router's reason (HTTP 503). Nothing is estimated in
  the browser.

## 8. What the outputs are not

A candlestick pattern on its own is not a trade signal. The in-sample statistics come from the displayed series
only, are not out-of-sample results, and small samples prove nothing. No confidence score or probability is
produced. On the synthetic validation series (600 bars each), inside and outside bars fire on roughly 16–19% of
bars and NR7 on about 13%. That is their base rate in a random walk, and it is the reason they are shown as
context rather than signals.

## 9. Tests

* `services/quant-engine/tests/test_candle_ext.py` (20): a hand-built bar sequence for every rule, including
  negative cases (tweezer highs outside tolerance, a flat base that is not a pan, NR7 ties); trailing average
  excludes the current bar; no detection without history; no look-ahead for each of the 11 codes; neutral
  handling for NR7 and TA-Lib's doji; API accepts the new codes.
* `services/quant-engine/tests/test_patterns.py`: still asserts 61 TA-Lib codes, now also 72 in total; the API
  count and source split.
* `tests/xchart-pro-candlestick-markers.test.ts` (6): forming-bar exclusion, filters, marker placement and
  grouping, the 300-marker cap, abbreviations, active menu entries.
