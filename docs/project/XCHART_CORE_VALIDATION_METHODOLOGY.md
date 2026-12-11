# XChart core financial and technical validation — methodology (B.30)

Phase 4.1B package B.30 (Milestone 7, core acceptance). It asks that the analytical core be checked for numerical
correctness, causality (no future-bar leakage), and correct trade accounting. The package also includes two chart
changes requested with it: a white light-theme plot, and log/auto scale on indicator sub-panes.

## 1. What already existed and what is new

| Area | Existing evidence (kept, not duplicated) | New in B.30 |
|---|---|---|
| Indicators (202) | `FINANCIAL_VALIDATION_REPORT.md`: every TS indicator matches the independent Python implementation, with TA-Lib cross-checks where TA-Lib has the study. The prefix test in `tests/xchart-indicators.test.ts` shows no look-ahead. | — (re-run in the full suite) |
| Strategies (67) | Prefix and altered-future tests in `tests/xchart-pro-strategy-library.test.ts` and `tests/xchart-pro-strategy-engine.test.ts`. | **Trade audit**: every trade of every strategy is checked against the bars, and the statistics are recomputed independently (§3). |
| Candlestick detectors (72) | Per-pattern unit tests. | **Causality and unit invariance** for all 72 (§2). |
| Chart-pattern detectors (42) | Per-pattern unit tests. | **Causality, no-repaint and unit invariance** (§2). This found one real defect, now fixed (§2.3). |
| Chart | Benchmark harness `scripts/xchart-bench.ts`. | White light-theme plot; per-pane log/auto scale (§4); fresh benchmark run (§5). |

## 2. Detector causality (`services/quant-engine/tests/test_causality.py`)

### 2.1 Candlestick detectors
For seeds 1 and 2, each of the 72 detectors is run on the full random walk and on prefixes cut at bars 120, 333 and 451.
A detection at bar t ≤ k must be identical in the prefix and in the full run. Every price is then multiplied by 7.3:
the detections must not change, because a pattern is a shape, not a price level. At least 30 detectors must fire, so the
test cannot pass vacuously.

### 2.2 Chart patterns
For seeds 1 and 4 (650 bars), prefixes are cut at k = 150, 200, …, 650. Each detection is compared in two parts:

* **Formation** (pattern, detectedAt, points, formation) must match whenever detectedAt ≤ k.
* **Resolution** (direction, levels, target, status, statusBar) must match whenever statusBar ≤ k. Neutral formations
  (rectangle, broadening, symmetrical triangle) only learn their direction at the breakout bar, so this is by design.
* **No repaint**: every detection found in a prefix must still exist in the full run.

More than 1,000 formation checks and more than 1,000 resolution checks are required. An offline sweep over five
seeds (about 3,400–4,800 checks each) found no leak and no repaint after the fix.

### 2.3 Defect found and fixed: "breakout and retest" repaint
`app/patterns/chart.py` deduplicated retests by bar alone. A bar that is both a swing high and a swing low could then lose
an earlier, valid retest of one swing once later bars produced a retest of the other. The detection disappeared in
hindsight. The key is now (kind, bar). A regression test pins the case found: seed 1, 700 bars, prefix [:346] contains
(343, 333, bearish) and is a subset of the full run. Without the fix, 2 of the 6 tests fail.

## 3. Strategy trade audit (`tests/xchart-pro-core-validation.test.ts`)
Every strategy in `STRATEGIES` runs on seeds 5 and 31 (2,000 daily or 3,000 intraday bars). Each trade is checked:

* the entry is after bar 0, does not overlap the previous position, and its times match its indexes;
* barsHeld = exit − entry + 1;
* the entry fills at the bar open × (1 ± 0.02 % slippage);
* the exit price before slippage lies inside that bar's [low, high];
* stop and target exits really reached their level;
* gap, signal and reverse exits fill at the open; square-off, session-end and time exits fill at the close;
* gross P&L is recomputed, and net = gross − 2 × 0.03 % costs.

Total return, maximum drawdown, win rate, profit factor and trade count are recomputed from the trade list,
independently of the engine, and must agree within 0.01. More than 2,000 trades are audited, and the signal, stop and
target exit paths must each occur. A second run with zero costs and slippage must give net = gross and entry = open.

## 4. Chart: white plot and sub-pane log/auto
* The light theme plot now uses `--color-panel` (#ffffff) instead of #f4f6f9. Dark stays #05070b.
* Each indicator sub-pane has its own **log** and **auto** buttons (`PaneScaleState`, `setPaneScale` in
  `components/chart/engine.ts`), like the main pane.
  * Dragging or scrolling a sub-pane's axis stretches it and turns auto off; double-click restores auto.
  * Log is offered only when every visible value and level is positive (`paneAllPositive`). It is refused for panes
    with a fixed range or zero/negative values (RSI 0–100, MACD, oscillators). If a log pane later sees a value ≤ 0, it
    falls back to linear rather than draw a wrong scale. The disabled button says why.
  * The buttons have aria labels that name the indicator (e.g. "Logarithmic scale for the Vol pane").

## 5. Benchmarks (synthetic)
These come from `scripts/xchart-bench.ts` on synthetic candles in headless Chromium, in a shared cloud container. They
are **not production measurements**. Times are in milliseconds. Live-tick medians are about 0.5–1 ms higher than the
figures in `docs/xchart/performance.md`, which were taken on an older Chromium build. Run-to-run noise on this machine
is of the same order, so no change is attributed to B.30.

Environment: chromium 158.0.8127.36, Node v22.23.5, Intel(R) Xeon(R) Processor @ 2.10GHz ×4, 16 GB, linux 6.18.44-fc-v1523

| candles | indicators | setData→first frame ms | add indicators→frame ms | live tick: update()+frame (med / p95 / max) | of which draw | append bar: update()+frame | pan draw | crosshair frame | JS heap MB | destroy ms |
|---|---|---|---|---|---|---|---|---|---|---|
| 1000 | 1 | 66.10 | 24.80 | 2.60 / 3.40 / 4.10 | 2.40 / 3.10 / 3.90 | 2.40 / 3.50 / 5.40 | 2.10 / 3.00 / 3.10 | 0.60 / 0.80 / 10.50 | 10 | 1.20 |
| 1000 | 5 | 35.90 | 39.00 | 2.60 / 3.70 / 4.50 | 2.30 / 3.30 / 4.00 | 2.70 / 3.60 / 3.80 | 2.30 / 3.30 / 4.50 | 0.60 / 1.10 / 19.30 | 10 | 1.30 |
| 1000 | 10 | 42.40 | 89.90 | 3.50 / 6.40 / 8.60 | 3.10 / 6.00 / 7.80 | 3.40 / 4.40 / 4.90 | 2.90 / 5.50 / 7.90 | 0.60 / 1.20 / 33.70 | 10 | 1.70 |
| 1000 | 20 | 36.30 | 93.50 | 4.40 / 7.20 / 11.00 | 3.90 / 6.50 / 9.20 | 4.40 / 6.80 / 7.70 | 3.70 / 5.20 / 7.70 | 0.70 / 1.60 / 28.90 | 13 | 1.90 |
| 10000 | 1 | 56.80 | 22.80 | 2.50 / 3.70 / 7.40 | 2.30 / 3.50 / 7.00 | 2.10 / 3.10 / 4.30 | 2.20 / 3.60 / 8.20 | 0.60 / 0.90 / 7.60 | 14 | 1.40 |
| 10000 | 5 | 48.60 | 78.00 | 2.70 / 4.20 / 5.60 | 2.40 / 3.70 / 4.20 | 2.40 / 3.50 / 4.80 | 2.20 / 3.00 / 3.20 | 0.60 / 0.90 / 18.20 | 20 | 1.00 |
| 10000 | 10 | 45.40 | 123 | 3.50 / 5.00 / 6.80 | 3.00 / 4.40 / 6.00 | 3.40 / 5.40 / 5.70 | 3.10 / 4.40 / 4.50 | 0.60 / 1.10 / 28.80 | 20 | 1.40 |
| 10000 | 20 | 48.20 | 250 | 4.60 / 8.30 / 10.00 | 3.90 / 7.70 / 8.00 | 5.00 / 7.30 / 11.60 | 4.10 / 8.00 / 8.20 | 0.60 / 0.80 / 29.30 | 26 | 1.90 |
| 50000 | 1 | 70.60 | 51.50 | 2.00 / 3.00 / 3.30 | 1.80 / 2.60 / 3.00 | 2.10 / 3.40 / 4.90 | 1.90 / 2.70 / 3.40 | 0.60 / 0.80 / 5.70 | 40 | 1.10 |
| 50000 | 5 | 67.10 | 180 | 2.50 / 3.80 / 4.10 | 2.20 / 3.50 / 3.80 | 2.50 / 4.10 / 11.00 | 2.30 / 3.50 / 4.80 | 0.70 / 1.20 / 12.60 | 54 | 1.00 |
| 50000 | 10 | 110 | 371 | 3.20 / 7.10 / 8.20 | 2.70 / 5.70 / 7.00 | 3.20 / 7.70 / 27.90 | 2.80 / 3.90 / 4.10 | 0.60 / 0.80 / 37.80 | 93 | 1.30 |
| 50000 | 20 | 64.50 | 622 | 4.30 / 6.00 / 7.30 | 3.70 / 5.40 / 5.90 | 4.20 / 8.40 / 35.00 | 3.70 / 5.20 / 5.20 | 0.60 / 0.80 / 30.90 | 141 | 1.40 |
| 100000 | 1 | 128 | 109 | 2.00 / 3.60 / 4.70 | 1.80 / 2.90 / 4.40 | 2.10 / 4.00 / 5.40 | 1.80 / 2.70 / 2.80 | 0.60 / 0.90 / 6.00 | 65 | 1.20 |
| 100000 | 5 | 92.00 | 276 | 2.40 / 3.30 / 7.40 | 2.10 / 2.90 / 7.10 | 2.30 / 3.20 / 12.50 | 2.10 / 3.30 / 3.40 | 0.60 / 0.80 / 13.80 | 93 | 1.60 |
| 100000 | 10 | 90.70 | 584 | 3.20 / 5.10 / 6.60 | 2.80 / 4.20 / 5.30 | 3.10 / 4.00 / 32.80 | 2.70 / 3.60 / 3.90 | 0.50 / 0.80 / 38.40 | 190 | 1.00 |
| 100000 | 20 | 85.50 | 996 | 4.20 / 5.40 / 8.80 | 3.60 / 4.60 / 8.30 | 3.90 / 5.90 / 67.20 | 3.60 / 4.30 / 4.30 | 0.50 / 0.90 / 31.60 | 273 | 1.50 |

Synced charts (10k candles, 5 indicators each):

| charts | pan: call + all frames (med / p95 / max) | live tick on every chart | crosshair (synced) |
|---|---|---|---|
| 1 | 1.60 / 2.60 / 2.90 | 1.80 / 2.50 / 2.60 | 0.70 / 0.90 / 7.90 |
| 2 | 3.20 / 4.00 / 5.30 | 2.90 / 4.30 / 5.20 | 0.90 / 1.20 / 16.00 |
| 4 | 5.20 / 6.90 / 6.90 | 4.80 / 7.70 / 10.00 | 0.90 / 1.20 / 26.20 |
| 8 | 9.30 / 12.10 / 13.50 | 8.70 / 12.50 / 18.10 | 1.10 / 1.70 / 49.40 |

## 6. Counts
Indicators 202, strategies 67, candlestick detectors 72, chart-pattern detectors 42, manual drawing tools 95, automatic
tools 41, operational overlays 7, validated studies 0. None of these changed. B.30 validates existing tools and adds
none. Validated studies stays 0: that count is reserved for studies validated out of sample on real market data, and no
licensed historical dataset is available here.

## 7. Limitations
* All checks run on seeded synthetic random walks. They prove internal consistency and causality, not predictive value.
  No real-market backtest results are produced or claimed.
* Unit invariance is checked by price scaling only. Volume-dependent detectors are not checked for volume scaling.
* The trade audit checks the engine's fills against its own fill model (open/close fills, fixed slippage and cost). It
  does not model queue position, partial fills or exchange-specific charges.
* Sub-pane log scale is per pane and not saved with the layout. A reload starts every pane on auto/linear.
* The benchmarks give no browser main-thread blocking or long-session memory-growth figures (still open under XB-003).
