# XChart PRO — Automatic Chart, Harmonic and Structure Patterns (B.18)

Status: implemented and tested. Detection runs in the Python quant engine. The chart shows the results as markers,
and each detection can be drawn as an ordinary polyline on request.

## 1. Scope and count

| Family | Types | Module |
|---|---|---|
| Chart (existing, TA-004) | 24: double/triple top and bottom, head and shoulders (and inverse), triangles (3), wedges (2), rectangle, channels (2), flags (2), pennants (2), breakout and retest, cup and handle (and inverted), rounding bottom/top, broadening formation | `services/quant-engine/app/patterns/chart.py` |
| Chart (new) | 5: island top, island bottom, diamond top, diamond bottom, Wolfe wave | `chart_ext.py` |
| Market structure (new) | 2: break of structure, change of character | `chart_ext.py` |
| Elliott (new) | 1: Elliott impulse candidate | `chart_ext.py` |
| Harmonic (new) | 10: Gartley, Bat, Butterfly, Crab, Deep Crab, Shark, Cypher, 5-0, AB=CD, Three Drives | `harmonic.py` |
| **Total** | **42** (`chart.SUPPORTED`; the 40+ target is met) | |

**Counting rule.** Top and bottom forms are listed separately only where the 24 existing types already did so
(island and diamond follow that same convention). Each harmonic counts once, covering both bullish and bearish
forms. Break of structure, change of character, the Elliott candidate and the Wolfe wave also count once each,
covering both directions. Measured by distinct rules, B.18 adds 15 new rules (island, diamond, Wolfe, BOS, CHoCH,
Elliott, and the 10 harmonics), which makes 18 new named types.

## 2. Causality (shared by every type)

* **Swing points.** A bar is a swing high (low) when its high (low) is strictly above (below) the 3 bars on each
  side. A swing is therefore known only 3 bars later, at its confirmation bar.
* **States.** Patterns are tested on every state the swing list passes through (`swing_history`), not only on
  the final list. Each state contains only swings confirmed by its own bar. Harmonics, diamonds and Elliott
  candidates need up to 6 swings, so they are tested on 7-swing states.
* **Reporting bar.** Each pattern is reported at the bar where its last swing was confirmed. Islands are reported
  on the bar of the second gap. Structure breaks are reported on the breaking close, and only swings confirmed
  before that bar can be broken.
* **Truncation test.** The existing tests, run on three validation series, re-run detection with every later bar
  removed and require the same detection at the same bar. These tests now cover all 42 types.
* **Bar completeness.** The chart endpoint analyses only completed bars (B.17 §6).

## 3. Harmonic patterns

Notation: legs XA, AB, BC and CD. AD/XA is D's retracement of XA; XC/XA and CD/XC are measured against the X→C
leg. The windows are the commonly published Fibonacci definitions; the numbers are public, and no code was reused.
Each exact value and each range end is widened by the tolerance `tol` (`tolerancePct`, 3% on the chart).

| Pattern | AB/XA | BC/AB | CD/BC | D | Geometry |
|---|---|---|---|---|---|
| Gartley | 0.618 | 0.382–0.886 | 1.272–1.618 | AD/XA 0.786 | D inside X |
| Bat | 0.382–0.50 | 0.382–0.886 | 1.618–2.618 | AD/XA 0.886 | D inside X |
| Butterfly | 0.786 | 0.382–0.886 | 1.618–2.24 | AD/XA 1.272–1.618 | D beyond X |
| Crab | 0.382–0.618 | 0.382–0.886 | 2.24–3.618 | AD/XA 1.618 | D beyond X |
| Deep Crab | 0.886 | 0.382–0.886 | 2.0–3.618 | AD/XA 1.618 | D beyond X |
| Shark | — | 1.13–1.618 | — | CD/XC 0.886–1.13 | C beyond A |
| Cypher | 0.382–0.618 | — | — | XC/XA 1.13–1.414; CD/XC 0.786 | C beyond A |
| 5-0 | 1.13–1.618 | 1.618–2.24 | 0.5 | — | B beyond X |

* **AB=CD.** Four swings. BC/AB 0.382–0.886, CD/BC 1.13–2.618, CD/AB = 1 (± `tol`), and the CD leg lasts 0.5–2
  times as long as AB.
* **Three Drives.** Six swings. Corrections are 0.618–0.786 of the preceding drive, each drive is 1.272–1.618 of
  its correction, and each drive goes further than the last.

**Lifecycle levels.** These are TradestXPro conventions, stated in every response:
* confirmation: a 38.2% retracement of C→D (for Three Drives, a close beyond the last correction's extreme);
* invalidation: a close beyond D by `tol`;
* target: the 61.8% retracement of A→D (for Three Drives, of the whole move).

The engine reports the measured ratios and the windows they matched.

## 4. Other chart patterns

* **Island top / bottom.** A gap (low above the prior high), 1–20 bars that never fill it, then an opposite gap
  beyond the island's extreme. The target is the island's height projected from the second gap; invalidation is a
  close back inside the island.
* **Diamond.** Six swings that first widen (higher high, lower low) and then narrow (lower high, higher low).
  * If the formation follows an advance (the close at its start is at or above the close 20 bars earlier), it is
    a diamond top: bearish, confirmed by a close below the line through its last two lows.
  * Otherwise it is a diamond bottom: bullish, confirmed by a close above the line through its last two highs.
  * The target is the widest height projected from the breakout line.
* **Wolfe wave.** Five swings. Points 3 and 5 make successive new extremes, point 4 lies inside the 1–2 range,
  and point 5 is at or beyond the 1–3 line. Confirmation is a close back across the 1–3 line. The target is the
  1–4 line at the detection bar; this line moves with time, and the response says so.

## 5. Market structure

These rules use the latest two confirmed swing highs and lows:
* **Trend:** higher highs and higher lows mean an uptrend; lower highs and lower lows mean a downtrend.
* **Break of structure (BOS):** a close beyond the latest confirmed swing in the trend's direction.
* **Change of character (CHoCH):** the first such close against the trend.
* Each swing can be broken only once. Nothing is reported while there is no trend.
* A structure break is a context event: it is "confirmed" on the breaking close and has no target.

## 6. Elliott impulse candidate

Six swings (a start and five waves) are a candidate when they satisfy the three hard impulse rules, and each
impulse wave makes a new extreme:
* wave 2 does not retrace beyond the start of wave 1;
* wave 3 is not the shortest of waves 1, 3 and 5;
* wave 4 does not enter wave 1's price territory.

A wave count is not unique: the same swings can support other valid counts. The result is therefore named a
*candidate* and includes the rule results and wave lengths. The direction shown is the expected correction after
the impulse, confirmed by a close back beyond the wave-4 extreme. Full automatic wave counting (degrees,
alternative counts, corrections) is not implemented. The manual Elliott tools from B.09 remain on the drawing
rail.

## 7. Display

* The Patterns strip has a kind switch: Candlestick (72), or Chart, harmonic, structure and Elliott (42).
* Filters for the chart kind are: all, bullish, bearish, chart, harmonic, structure, Elliott.
* Markers are placed at the detection bar.
* Hovering a detection shows its confirmation, invalidation and target and, for harmonics, its ratios.
* **Draw** adds the detection's points as an ordinary polyline (a trend line for two points), labelled with name,
  direction and status. It is undoable and counts towards the 500-drawing limit. Nothing is drawn automatically.
* A two-sided formation (rectangle, symmetrical triangle, broadening formation) that has not broken out shows
  both confirmation levels. Its target is not reduced to one number.

## 8. Frequencies and performance

Across the three 600-bar synthetic validation series (1,800 bars in total):

| Pattern | Detections |
|---|---|
| Break of structure | 30 |
| Change of character | 30 |
| Wolfe wave | 24 |
| Shark | 14 |
| Diamond | 12 |
| AB=CD | 7 |
| Elliott candidate | 4 |
| 5-0 | 1 |
| Gartley, Bat, Butterfly, Crab, Deep Crab, Cypher, Three Drives, island | 0 |

The synthetic series have no opening gaps, so islands cannot occur there. The strict harmonic windows rarely fit
random swings, which is intended. Every harmonic is covered by constructed-shape tests, each in both directions.

Speed: full chart-pattern detection on 5,000 bars takes about 0.2 s in the engine.

## 9. What the outputs are not

These are rule-based approximations of patterns that are normally judged by eye; borderline cases are judgment
calls. Targets are measured-move or ratio projections, not forecasts. No probability, confidence score or
backtest result is produced; automatic pattern backtesting belongs to B.61.

## 10. Tests

* **`tests/test_harmonic_chart_ext.py` (15):**
  * the 42-type registry;
  * five XABCD harmonics in both directions, each with its construction checked against its own window;
  * a Gartley rejected when D overshoots;
  * Cypher, Shark, AB=CD and Three Drives;
  * diamond top and Wolfe wave;
  * island top and bottom at the exact gap bar;
  * BOS and CHoCH, reported only after the broken swing was confirmed;
  * an Elliott candidate, plus a wave-4 overlap violation that is rejected;
  * every detection has a family.
* **`tests/test_patterns.py`:** the no-look-ahead truncation tests now cover all 42 types.
* **`tests/xchart-pro-chart-pattern-markers.test.ts` (5):**
  * bar indices are converted to times at the confirmation bar;
  * two-sided levels and structure events are handled;
  * filters and markers;
  * the polyline drawing;
  * menu entries.
