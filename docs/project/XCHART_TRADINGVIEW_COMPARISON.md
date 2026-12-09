# XChart PRO — TradingView Competitive Assessment (B.01.2)

## Evidence method and limits

Direct fetching of `tradingview.com` is blocked in the build environment (DNS/proxy). The inventory below was
compiled from **web-search summaries of official TradingView pages** (URLs listed); the full pages were not read
here. Items marked **UNVERIFIED** could not be confirmed from those summaries. Nothing here is copied from
TradingView documentation; descriptions are our own. TradingView community scripts are **not** built-ins and are
not treated as reusable: their licences vary and public visibility is not a commercial licence.

Sources (search-summary evidence):

- Drawings list (Charting Library docs): https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List/
- Drawing tools help: https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/
- Built-in strategies folder: https://www.tradingview.com/support/folders/43000587406-built-in-strategies/
- Automatic candlestick pattern detection: https://www.tradingview.com/support/solutions/43000584462-automatic-candlestick-pattern-detection/
- Support index: https://www.tradingview.com/support/

Licensing note: the Charting Library / Advanced Charts are licensed products requiring visible attribution and
public use; TradestXPro does **not** use them. XChart is an independent engine.

## Inventory and gap analysis

Legend for "XChart today": ✅ exists and tested · ◐ partial · ✗ absent. "Package" is the B-package that closes the gap.

| Area | TradingView (public docs, summarised) | XChart today | Package |
|---|---|---|---|
| Built-in indicators | Large built-in set (≈100+ built-ins; exact count UNVERIFIED) | ✅ 202 distinct, cross-validated | retained |
| Built-in strategies | ≈20 built-ins incl. BarUpDn, Bollinger Bands, Channel Breakout, Consecutive Up/Down, Greedy, Inside Bar, Keltner Channels, MACD, Momentum, MovingAvg Cross, Outside Bar, Parabolic SAR, Pivot Extension/Reversal, Price Channel, RSI, Stochastic Slow, Supertrend, Technical Ratings, Volty Expan Close (list from search summary; exact set UNVERIFIED) | ◐ 4 technical algo examples + equity setup engine; 260 options structures | B.19–B.20 |
| Community scripts | Pine scripts published by users | n/a — not reused | — |
| Candlestick patterns | Automatic detection of a set of named patterns (count UNVERIFIED) | ✅ 61 detectors | B.17 (to 70+ variants) |
| Automatic chart patterns | Auto chart pattern recognition (scope UNVERIFIED) | ✅ 24 detectors, 0 harmonic | B.18 |
| Trendlines | Trend line, ray, info line, extended line, trend angle, horizontal line/ray, vertical line, cross line | ◐ SDK: trendline, ray, extended, horizontal line/ray, vertical, arrow | B.04 |
| Channels | Parallel, regression trend, flat top/bottom, disjoint | ◐ parallel, regression | B.05 |
| Fibonacci | Retracement, trend-based extension, channel, time zone, speed resistance fan, trend-based time, circles, spiral, speed resistance arcs, wedge | ◐ retracement, extension, channel, time zones, fan | B.06 |
| Pitchfork | Andrews, Schiff, Modified Schiff, Inside; Pitchfan | ◐ Andrews | B.07 |
| Gann | Gann box, square fixed, square, fan | ✗ | B.07 |
| Elliott Waves | Impulse, correction, triangle, double/triple combo waves | ✅ all five, with rule checks and 7 degree notations (B.09) | B.09 |
| Cycles | Cyclic lines, time cycles, sine line | ✅ all three, plus a significance-tested dominant cycle (B.09) | B.09 |
| Forecasting / projections | Long/short position, forecast, bar pattern, ghost feed, projection, price/date ranges | ✅ forecast (evaluated on real bars), projection, bar pattern and scenario path (labelled hypothetical), volatility cone with measured coverage (B.10); long/short position, ranges | B.10, B.12 |
| Volume profiles | Fixed range, anchored, session/visible range profiles | ◐ fixed range and anchored profiles, labelled OHLCV approximation (B.11); session/visible range pending | B.11, B.23 |
| Measurement | Price range, date range, date & price range | ✅ plus ticks/money on price range and monetary sizing with real-bar outcomes on positions (B.12) | B.12 (monetary risk) |
| Geometric shapes | Rectangle, rotated rectangle, path, circle, ellipse, polyline, triangle, arc, curve, double curve | ✅ rectangle, ellipse, triangle, polygon; rotated rectangle, circle, polyline, path, arc, curve, double curve (B.13) | B.13 |
| Brushes | Brush, highlighter | ✅ freehand capture, simplified to ≤512 bar–price points (B.13) | B.13 |
| Arrows | Arrow marker, arrow, arrow up/down | ✅ arrow line, arrow marker, arrow marks up/down (B.13) | B.13 |
| Annotations | Text, anchored text, note, price note, callout, comment, price label, signpost, flag | ✅ text, price label, callout; note, price note, comment, signpost, flag mark (B.14); anchored text pending | B.14 |
| Icons / emojis / stickers | Icon and emoji sets | ✅ original 24-icon set and Unicode emoji (B.14); no competitor assets, no stickers | B.14 |
| Drawing management | Object tree, lock/hide all, magnet, stay-in-drawing mode, sync drawings across layouts, templates | ✅ object tree with rename, groups and z-order, lock/hide all, magnet, stay-in-drawing, undo/redo, copy/paste, box zoom, per-timeframe visibility (B.03–B.15); cross-layout sync is B.16 | B.02 (toolbar), B.15 |
| Chart types | Bars, candles, hollow candles, line, area, baseline, Heikin Ashi, Renko, Kagi, P&F, line break, range, volume candles (UNVERIFIED for some) | ✅ 16 SDK types | B.26 (advanced) |
| Strategy Tester | Performance summary, list of trades, properties, deep backtesting (plan-gated) | ◐ equity setup walk-forward backtest | B.22 |
| Bar Replay | Replay from a selected bar, speeds | ✗ | B.27, B.68 |
| Footprint charts | Volume footprint (plan-gated; UNVERIFIED details) | ✗ | B.34 |
| Chart synchronisation | Symbol/interval/crosshair/time/drawings sync in multi-chart layouts | ◐ SDK sync APIs exist; drawings sync across tabs and devices for signed-in users once migration 010 is applied (B.16); multi-chart layout sync pending | B.15–B.16 |
| Alerts | Price, indicator, drawing and strategy alerts | ◐ platform alerts (migration 006); drawing alerts evaluated in the chart tab with a management list (B.04, B.15); delivery outside the tab pending | B.15 |
| Templates | Indicator and drawing templates | ◐ per-tool drawing style templates and indicator templates; workspace templates are B.67 | B.15, B.67 |
| Object tree | Panel listing all chart objects | ✅ drawings (rename, groups, z-order, show/hide, lock, delete) and indicators (B.15) | B.02 (panel), B.15 |
| Multi-chart layouts | Up to 8–16 charts per layout (plan-gated) | ◐ SDK multi-chart; /charts single | B.02 (presets), B.67 |

## Differentiation (Section 3 of the brief)

XChart PRO differentiates on: Indian-market data semantics (NSE tick/lot sizes, F&O OI, expiry), explicit data
provenance and freshness on every overlay, labelled observed-vs-modelled values, deterministic AI grounding with
multi-provider consensus, monetary risk planning, and original statistical studies. These are design goals,
validated package by package.
