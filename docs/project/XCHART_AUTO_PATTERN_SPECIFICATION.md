# XCHART PRO — XPattern AutoDraw specification

Addendum section A, delivered as corrective package S.03. The B.01–B.70 numbering is unchanged.

## Purpose

The **Auto Patterns** menu in the main toolbar lets a user choose pattern detectors from a library. The selected
detectors run on the chart's completed bars and their results are drawn on the price chart automatically. The user
places no anchors.

Auto-detection and manual drawing are separate modes. Detections are an analytical overlay (the B.03 `EngineLayer`
plus chart markers). They are not drawing objects, so they cannot be selected, moved or deleted like drawings. A
detection becomes an ordinary, editable drawing only when the user chooses **Copy as an editable drawing** in its
information panel.

## Detectors (no new pattern engine)

| Source | Patterns | Where it runs | Status in production |
| --- | --- | --- | --- |
| Quant engine, candlestick library (B.17) | 72 | Python engine via `/api/charts/patterns?kind=candles` | Waits for the engine to be hosted (Phase 4.1A). The panel shows the engine's reason. |
| Quant engine, chart/structure/Elliott/harmonic (B.18) | 42: 24 classical, 8 extended (island, diamond, Wolfe wave, break of structure, change of character, Elliott impulse candidate), 10 harmonic | Python engine via `/api/charts/patterns?kind=chart` | As above |
| XVolume events (B.23) | 4: volume spike, buying climax, selling climax, dry-up | Browser, completed bars | Works |
| XInterest events (B.24) | 2: OI expansion, OI contraction | Browser; needs the futures OI series (XInterest on) | Works when OI is loaded |
| Stop-run sweeps (B.49) | 2: high sweep, low sweep | Browser, completed bars | Works |
| XPattern Builder (B.60) | The user's own saved patterns | Browser, completed bars | Works |

That is 122 built-in detectors, plus the user's own patterns. A test runs `scripts/pattern-catalog-check.py` to check
the TypeScript catalogue against the Python source: the candlestick list (code, name, bias, type), the chart pattern
names and the harmonic ratio windows. The script parses the Python files without importing TA-Lib. Aliases, parameter
presets and colour variants are not counted as separate patterns.

## A.01 — Selection library

The library has 14 categories. A pattern can belong to more than one; for example, a bullish engulfing candle is in
Candlestick and in Bullish reversal.

The categories are: Candlestick, Bullish reversal, Bearish reversal, Continuation, Indecision, Classical chart,
Harmonic, Elliott Wave, Market structure, Volume, Open interest, Order-flow, Liquidity, and Custom.

**Order-flow** is listed as unavailable, with its reason: it needs a licensed trade and depth feed, which no verified
provider supplies. No order-flow detector is invented.

Controls:
- search, and views of all, favourites and recently used patterns
- select one pattern, a whole category (with a partial-selection state), or all visible patterns; deselect all
- a favourite star
- an info icon on every entry
- templates, each storing a selection together with its settings

The selection, favourites, recent list (12), templates (20) and settings are kept in this browser under
`txp.xpro.autopatterns.v1`. They apply to every instrument and timeframe and are sanitised when loaded.

## A.02 — Recognition and drawing

1. Bar data comes from the chart (`useBars`). During replay, engine detectors receive `asOf` (the replay cursor), so
   no detector sees later bars.
2. The engine kinds the selection needs are fetched; the browser detectors run on completed bars only.
3. Each detection is adapted to a common shape (`AutoDetection`). The adapter keeps the detector's own detection time,
   which is the bar on which the pattern is known. A detection of an unknown type is dropped.
4. Overlays (paths, swing points, ratio text, and confirmation, invalidation and target levels) and compact markers
   are drawn. The marker shows the pattern's initials, with `?` while forming and `✕` once invalidated, coloured by
   direction (colour-blind palette supported).
5. Detection re-runs whenever new bars arrive.
6. Developing (forming) patterns are drawn dashed and hollow. Invalidated patterns are hidden by default; when shown,
   they are dashed and marked `✕`.
7. Confirmed detections are kept: if a later run no longer reports one, it stays in the list (marked "kept"), with its
   original formation and detection times and the time it was first seen in this browser.
   Kept matches of a custom pattern belong to the definition that produced them: editing the pattern's conditions,
   bars, bias or name, or deleting it, drops them.

## A.03 — Detection settings

| Setting | Range | Reaches |
| --- | --- | --- |
| Historical lookback | 50–5000 bars | Engine and filter |
| Detection timeframe | Chart, or a timeframe the source serves | Engine fetch |
| Pivot sensitivity (bars each side) | 2–10 | Engine (chart kind) |
| Minimum swing | 0.5–10 % | Engine (chart kind) |
| Minimum chart-pattern depth | 1–30 % | Engine (chart kind) |
| Ratio / level tolerance | 1–10 % | Engine and harmonic check |
| Minimum size | 0–50 % of the pattern low | Filter |
| Minimum duration | 0–500 bars of the detection's own series | Filter |
| Minimum geometric fit (harmonics) | 0–100 | Filter |
| Volume confirmation | Volume ≥ 1–5 × the mean of the previous 20 bars | Filter |
| OI confirmation | OI rose on the detection bar | Filter |
| Multi-timeframe confirmation | Same-direction detection on the next higher timeframe, already known | Filter |
| Maximum displayed | 1–500 | Filter |
| History | All qualifying patterns, or the latest of each | Filter |
| Direction | Both, bullish only, bearish only | Filter |
| Status | Forming, confirmed, invalidated | Filter |
| Display | Pattern labels, ratio labels, fill, target and invalidation | Overlay |

Engine-side settings are clamped by `/api/charts/patterns` and are part of its cache key. Their defaults equal the
values the route used before S.03, so existing behaviour is unchanged.

Volume, OI and multi-timeframe confirmation are disabled, with the reason shown, when the series has no volume, no OI
series is loaded, or the source serves no higher timeframe. Volume and OI confirmation read the chart's bars, so they
are also disabled when the detection timeframe differs from the chart's. An enabled higher-timeframe confirmation never
passes without higher-timeframe evidence; a two-sided pattern (rectangle, symmetrical triangle) counts only once the
breakout bar that set its direction had closed. While disabled they are also switched off in effect.

Every filter step counts what it removed, and the Detected tab says why patterns are missing, for example "Outside the
lookback (3)".

**Causality.** Volume confirmation reads the detection bar and the 20 bars before it. OI confirmation reads the
detection bar and the bar before it. A higher-timeframe detection counts only if its bar had closed by the close of
this detection's bar. Tests check that changing later bars does not change any answer.

## A.04 — Information

**Library entry:** name, categories, explanation, interpretation, methodology, formation, confirmation and
invalidation conditions, data needed, and limitations.

**Detection:**
- direction and status
- formation start, detection time, confirmation time (the bar on which the detector confirmed it; none for invalidated or expired patterns, never reconstructed from later prices), and first seen
- points
- for harmonics: each ratio as observed against expected, passed or failed; the geometric fit; and the potential
  reversal zone around D
- the conditional entry zone (only after a close beyond the confirmation level; a label, not an order)
- the invalidation level and the projected target (a measured move, not a forecast)
- volume, OI and higher-timeframe confirmation (passed, failed, unavailable or off)
- supporting and conflicting indicator signals from the Signals menu: confirmed signals within the 5 bars up to the
  detection
- data source, timeframe and last bar
- methodology and limitations

**Geometric fit** runs from 100 (every ratio on its exact value, or at the centre of its window) down to 0 at the edge
of the tolerance. It is labelled "not a probability" everywhere it appears.

**Historical statistics.** For the user's own patterns, the panel offers the XPattern backtester (B.61). Every built-in
pattern says that no validated backtest exists. No win rate, success rate or probability is shown or invented.

## A.05 — Visualisation

- Multi-point patterns draw their path, swing points with labels, and optional fill. Ratio text sits at D.
- Confirmation, invalidation and target levels extend 30 bars to the right of the detection, with small right-aligned
  tags. Levels and point labels are drawn for the 8 most recent shown detections; older ones keep their path, points and
  marker so history does not cover the candles. Every detection's levels stay in its information panel.
- Candlestick, volume, OI and custom detections are markers only, so nothing is drawn over the candles.
- Text labels avoid each other: a label that would overlap one already placed is skipped. Markers stack.
- A detection before the first loaded chart bar has no marker (it is never moved onto the first candle), and a
  formation that starts before it has no overlay; both stay in the Detected list.
- Zoom-dependent visibility:

  | Bar spacing | What is drawn |
  | --- | --- |
  | ≥ 1.5 px | Labels |
  | ≥ 3 px | Swing points |
  | ≥ 6 px | Ratio text |

  Below those spacings, only the paths and the markers remain.
- An XABCD structure whose ratios fall outside its pattern's windows (widened by the tolerance) is **not drawn as a
  harmonic**. It is counted under "Unclassified XABCD structure (not shown as a harmonic)".
  The engine classifies on full-precision ratios and reports them rounded to 3 decimals, so the browser re-check allows
  half a rounding unit (0.0005) at each boundary; an engine-accepted ratio is never rejected by its own rounding.

## Limitations

- Candlestick and chart-pattern detection in production needs the Python engine hosted (Phase 4.1A, owner decision).
- Volume, OI, liquidity and custom detectors use the chart timeframe; the detection-timeframe setting applies to engine
  detectors.
- Detection history (first seen, confirmed detections kept) lives in the open chart, for each symbol and timeframe. It
  is not saved on the server.
- No built-in pattern has a validated backtest yet. S.06 sends detections to the existing tester, which uses their
  detection times.
