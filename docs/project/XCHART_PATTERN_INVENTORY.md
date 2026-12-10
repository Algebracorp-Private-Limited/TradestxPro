# XChart PRO — Pattern Inventory (B.01, updated B.17–B.18)

## Candlestick detectors — 72 (61 TA-Lib + 11 TradestXPro, B.17)

Source: `services/quant-engine/app/patterns/candlestick.py` (`assert len(TALIB_CODES) == 61`, `assert len(PATTERNS) == 72`)
and `candle_ext.py` (the 11 original detectors: tweezers, window, inside bar, outside bar, above/below the stomach,
tower, fry-pan/dumpling, NR7, eight new price lines, key reversal, gapping two candles). Mirrors, presets and
aliases are not counted; see `XCHART_CANDLESTICK_METHODOLOGY.md` §2. Shown on the chart as markers (B.17).

## Chart, harmonic, structure and Elliott detectors — 42 (24 existing + 18 new, B.18)

Source: `services/quant-engine/app/patterns/chart.py` `SUPPORTED`.

* Existing 24 (TA-004): double top, double bottom, triple top, triple bottom, head and shoulders, inverse head and
  shoulders, ascending triangle, descending triangle, symmetrical triangle, rising wedge, falling wedge, rectangle,
  ascending channel, descending channel, bull flag, bear flag, pennant (bullish), pennant (bearish), breakout and
  retest, cup and handle, inverted cup and handle, rounding bottom, rounding top, broadening formation.
* New chart (`chart_ext.py`): island top, island bottom, diamond top, diamond bottom, Wolfe wave.
* New market structure: break of structure, change of character.
* New Elliott: Elliott impulse candidate (rule-valid candidate, not a unique count).
* New harmonic (`harmonic.py`): Gartley, Bat, Butterfly, Crab, Deep Crab, Shark, Cypher, 5-0, AB=CD, Three Drives.

Ratio windows, lifecycle levels and the counting rule: `XCHART_CHART_HARMONIC_METHODOLOGY.md`.

## Planned categories (B.02.5 menu)

All / Bullish / Bearish candlestick, Continuation, Indecision, Chart, Harmonic, Elliott Wave (B.09), Market
Structure, Volume, OI, Order Flow (data N), Liquidity (data D/R), Custom, XPattern Builder (B.60).
Manual pattern drawing tools (XABCD, head-and-shoulders, triangle pattern, ABCD, three drives) → B.08.

Detection rules: confirmation timestamps recorded; no retrospective detection presented as available earlier;
statistics (hit rate, MFE/MAE) from walk-forward samples with sample size shown.
