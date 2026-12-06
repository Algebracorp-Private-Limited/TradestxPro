# XChart PRO — Pattern Inventory (B.01)

## Candlestick detectors — 61 (Completed and validated, TA-003)

Source: `services/quant-engine/app/patterns/candlestick.py` (`assert len(PATTERNS) == 61`, TA-Lib-backed and
cross-checked), TS scan `lib/intelligence/market-scan/patterns.ts`. Target 70+ variants → B.17 (adds variants only
where the definition differs, e.g. confirmation-required versions; bullish/bearish sides of one rule count once).

## Chart pattern detectors — 24 (Completed and validated, TA-004)

Source: `services/quant-engine/app/patterns/chart.py` `SUPPORTED`:
double top, double bottom, triple top, triple bottom, head and shoulders, inverse head and shoulders, ascending
triangle, descending triangle, symmetrical triangle, rising wedge, falling wedge, rectangle, ascending channel,
descending channel, bull flag, bear flag, pennant (bullish), pennant (bearish), breakout and retest, cup and
handle, inverted cup and handle, rounding bottom, rounding top, broadening formation.

Harmonic patterns: **0**. Target 40+ chart and harmonic types → B.18 (Gartley, Bat, Butterfly, Crab, Deep Crab,
Shark, Cypher, ABCD, Three Drives, 5-0 and others, each with documented ratio tolerances).

## Planned categories (B.02.5 menu)

All / Bullish / Bearish candlestick, Continuation, Indecision, Chart, Harmonic, Elliott Wave (B.09), Market
Structure, Volume, OI, Order Flow (data N), Liquidity (data D/R), Custom, XPattern Builder (B.60).
Manual pattern drawing tools (XABCD, head-and-shoulders, triangle pattern, ABCD, three drives) → B.08.

Detection rules: confirmation timestamps recorded; no retrospective detection presented as available earlier;
statistics (hit rate, MFE/MAE) from walk-forward samples with sample size shown.
