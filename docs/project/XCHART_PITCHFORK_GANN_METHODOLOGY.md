# XChart Pro — Pitchfork and Gann methodology (Phase 4.1B.07)

This document covers the 12 pitchfork capabilities, the 12 Gann capabilities and the shared integration interface for the later analytical engines. Code:
- Geometry: SDK `lib/xchart-sdk/drawings/geometry.ts` (`pitchforkModel`) and `tools.ts` (`pitchforkTool`).
- Drawing tools: `lib/xchart-pro/tools/pitchfork.ts` and `lib/xchart-pro/tools/gann.ts`.
- Automatic tools: `lib/xchart-pro/analytics/pitchfork.ts` and `lib/xchart-pro/analytics/gann.ts`.
- Alerts: `lib/xchart-pro/alerts.ts`.
- Engine interface: `lib/xchart-pro/contracts/engines.ts`.

Tests: `tests/xchart-pro-pitchfork-gann.test.ts`.

> Pitchforks and Gann constructions are **geometric reference techniques**. They are not scientifically validated forecasting models. Nothing in this module states or implies that price will reach, respect or reverse at a line, angle or level. The statistical tool (pitchfork 12) reports what happened on this chart's own history, with uncertainty intervals and a control comparison.

## 1. Coordinates and scale semantics

Every pitchfork and Gann construction is defined in **bar–price coordinates**: bar index and price.

- **Rendering.** Each line is sampled in bar–price space and mapped to pixels through the pane's own price scale.
- **Meaning on any scale.** A line passes through the same bars and prices on any zoom, pan, horizontal or vertical resize, and on linear or log scales.
  - On a linear scale the line is straight.
  - On a log scale it is drawn as the curve that has that meaning.
- **Alerts** evaluate the same formulas, so an alert fires exactly where the line is drawn.
- **Time** counts trading bars. Session gaps and weekends are not counted, the same convention as the Fibonacci time tools.

The tests invert the rendered polylines back to (bar, price) on three geometries:
- linear;
- zoomed and panned;
- log.

They then check that every point lies on its defined line.

## 2. Standard pitchforks (1–4)

**Notation.**
- A, B, C are the anchors, written as (bar, price).
- M is the midpoint of B–C.

**Level rule.** The model has:
- an origin O;
- a median slope s, in price per bar;
- a tine offset w, in price.

Level r is the line P_r(i) = O.p + s·(i − O.i) + r·w:
- r = 0 is the median line;
- r = ±1 are the tines;
- any other r is an additional parallel.

| # | Variant | Origin O | Slope s | Tines |
|---|---|---|---|---|
| 1 | Andrews | A | (M.p − A.p)/(M.i − A.i) | through B and C |
| 2 | Schiff | (A.i, (A.p + B.p)/2) | (M.p − O.p)/(M.i − O.i) | through B and C |
| 3 | Modified Schiff | ((A.i + B.i)/2, (A.p + B.p)/2) | (M.p − O.p)/(M.i − O.i) | through B and C |
| 4 | Inside | ((A.i + B.i)/2, (A.p + B.p)/2) | Andrews slope | Andrews offset w |

- **Andrews, Schiff, Modified Schiff.** For these three the tines pass exactly through B and C, and the median passes through M. Tests check this on 200 random anchor sets.
- **Inside pitchfork.** Charting platforms define this variant inconsistently, and the definitions could not be verified against a primary source from this environment. We use the Andrews fork (same slope and width) **translated** so that its median starts at the midpoint of A–B. It is documented as our definition and not claimed to match any particular platform.
- **Degenerate anchors.** If the origin and M are on the same bar, the median would be vertical. The tool then draws nothing and says so.

**Pitchfork settings.**

| Setting | Detail |
|---|---|
| Median, tines, internal ratios, warning lines, extra parallels | `levels` (default −1, 0, 1). Presets: internal ±0.25 / ±0.5 / ±0.75; warning ±2 / ±3; Fibonacci parallels |
| Per-level colour and visibility | `levelColors`, `hiddenLevels` |
| Left and right extension | `extendLeft`; `extendRight` (on by default). Without right extension the fork ends at M + (M − O) |
| Labels | `showLabels` (ratio), `priceLabels` (price at the line's end) |
| Fill | `fillOpacity`: bands between consecutive visible levels |
| Anchor editing | Every anchor can be dragged |
| Alerts | `cross-up` / `cross-down` of the median; `breakout` / `breakdown` on closes through the outer tines |
| Templates | Per-tool style templates (`style-templates.ts`); every key above is validated |

**Start bars.**
- Each parallel starts on the handle B–C at bar M.i + r·(C.i − M.i).
- The median starts at O.

## 3. Standard Gann tools (1–4)

**The ratio.** Every angle uses a **price-to-time ratio**, expressed in price units per bar.
- It is stored on the drawing as `pricePerBar` (positive, validated).
- When unset, the tool derives it from its anchors as |ΔP| / |Δbars|.

Both values are properties of the drawing, never of the view. That is why angles do not change meaning on zoom. The 1×1 angle rises one ratio-unit per bar. Angle a, written as "price × time", rises a·ratio per bar:
- 2×1 = 2·ratio per bar;
- 1×2 = ratio / 2 per bar.

| # | Tool | Definition |
|---|---|---|
| 1 | Gann box | Box between two anchors. Time divisions (vertical) and price divisions (horizontal) at the same ratios (default 0, .25, .382, .5, .618, .75, 1), plus both diagonals. Price and time labels; fill |
| 2 | Gann square fixed | n bars × n·ratio square from anchor 1, where n = rounded \|bars to anchor 2\| ≥ 1. Anchor 2 sets only the size and the direction. Divided in eighths, with both diagonals. The diagonal is the true 1×1 |
| 3 | Gann square | Square between two anchors whose own ratio defines the 1×1, which is its diagonal. Angles fan from anchor 1 and are clipped to the square. Quarter lines in both axes |
| 4 | Gann fan | Rays from anchor 1 at 1×8, 1×4, 1×3, 1×2, 1×1, 2×1, 3×1, 4×1 and 8×1 (or custom `levels`), towards anchor 2's side in time and price |

## 4. Advanced Gann tools (5–12)

| # | Tool | Kind | Definition |
|---|---|---|---|
| 5 | Gann grid | drawing | Rising and falling 1×1 lines through anchor 1's price every n bars. n is `period`, or \|bars to anchor 2\| |
| 6 | Time projection | drawing | Vertical lines at B + k·\|bars A→B\| (default k = 0.25 … 3). With a stored ratio, also the bar at which time squares the price range: A + \|ΔP\|/ratio |
| 7 | Price projection | drawing | Levels A + k·(B − A): eighths, plus 1.25, 1.5 and 2. With a stored ratio, also the price that squares the elapsed time: A ± \|bars\|·ratio |
| 8 | Angle confluence | automatic | 1×2, 1×1 and 2×1 angles from each of the last 4 confirmed pivots (rising from lows, falling from highs), evaluated at the last bar. Prices from different pivots within 0.25×ATR(14) form a zone |
| 9 | Time–price matrix | automatic | For the last confirmed swing: time projections at 0.5, 1, 1.5 and 2× its length, plus the squared-range bar; price levels in eighths. A *hit* is a projected bar (at or before the last bar) whose range contains a price level. Each hit is a TESTED lifecycle event |
| 10 | Square of Nine | calculator + drawing | Calculator: `squareOfNine(P, deg)` = (√P + deg/180)²; `squareOfNineTable`; `squareOfNineAngle(P)` = (√P·180) mod 360. Overlay: levels above and below an anchor price for each rotation |
| 11 | Multi-timeframe Gann | automatic | 1×1 from the last confirmed chart pivot and from the last confirmed pivot on completed 5-bar groups (group ratio / 5 per base bar), compared at the last bar within 0.5×ATR |
| 12 | Gann–Fibonacci confluence | automatic | Gann eighths (1/8 … 7/8) of the **prior** swing against Fibonacci retracements of the **latest** swing. These are different swings, so agreement is not automatic. Pairs within 0.25×ATR form zones |

**Ratio used by the automatic tools.**
- The ratio is the median of |Δprice| / |Δbars| over the last 6 confirmed zigzag legs.
- It is written in the overlay evidence and stored on each emitted Gann drawing.
- An emitted drawing therefore keeps its meaning after it is placed on the chart.

**Square of Nine and price units.**
- The Square of Nine depends on the price unit, because √P changes with scaling. It is not a dimensionless construction.
- It is presented as the traditional calculation, with no claim of predictive value.

**Examples:**
- 100 at +180° gives 121.
- 100 at +360° gives 144.
- 100 at −90° gives 90.25.

## 5. Automatic pitchforks (5–12)

**Anchors.** The anchors are the last three alternating confirmed pivots from the documented zigzag (`analytics/fib.ts`):
- pivot k = 3;
- legs must be at least 2×ATR(14), measured at the confirmation bar.

A fork is knowable only from its third pivot's confirmation bar.

**Lifecycle (5, 9).** Evaluation starts after confirmation:

| Event | Rule |
|---|---|
| CONFIRMED | The third pivot is confirmed |
| TESTED | A bar meets the median: its range is within ±0.1×ATR, or its close is on the other side of the median from the previous close. Counted once per approach, at most 8 times |
| WEAKENED | A close beyond the median against the fork's direction |
| INVALIDATED | A close beyond the far tine: the lower tine of a rising fork, the upper tine of a falling one |
| EXPIRED | More than 3× the fork's A→C span after C |

| # | Tool | Method | Data |
|---|---|---|---|
| 5 | Automatic | Andrews fork of the last three pivots, with the lifecycle above | OHLC |
| 6 | Multi-level | Forks of two swing degrees: minor (legs ≥ 2×ATR) and major (≥ 4×ATR). The major fork carries ±0.5 and ±2 lines. Reports the close position in tine units and the direction agreement | OHLC |
| 7 | Volume-confirmed | Bars meeting the median or a tine after confirmation. Confirmed when ≥ 2 touches average ≥ 1.2× the median bar volume since A | Bar volume, not traded volume at the line |
| 8 | OI-confirmed | OI change from C to the last bar, read with the price change. Confirmed on a build-up in the fork's direction | OI per bar; aggregate OI, with no participant or dealer positioning |
| 9 | Multi-timeframe | Fork on completed 5-bar groups (k = 2). Each pivot is drawn at the base bar holding its extreme and confirmed when the confirming group closes | OHLC |
| 10 | Volatility-adjusted | The Andrews median with parallels at ±2σ of closes about the median from C (population σ; ATR(14) when there are fewer than 10 bars) | OHLC |
| 11 | Liquidity-confirmed | — | **Blocked (B.40)**: needs historical order-book depth |
| 12 | Statistical median-line analysis | §6 | OHLC; needs ≥ 20 resolved forks |

## 6. Statistical median-line analysis (pitchfork 12)

**Observation.** For every Andrews fork of three consecutive confirmed pivots:
- the horizon is H = 2 × (C.i − A.i) bars after confirmation;
- the outcome is whether price met the median before closing beyond the far tine.

**Outcomes:**
- **reached:** price met the median first;
- **failed:** a close beyond the far tine came first;
- **neither:** neither happened within the horizon.

A fork counts only if it resolved by the last bar, either by an event or because its horizon elapsed.

**Control.** The same test is run with a **flat** line at the median's price on the confirmation bar. It has the same starting distance and no slope, so it shows whether the median's slope adds anything beyond distance.

**Uncertainty.**
- Both shares carry Wilson 95% intervals.
- "No detectable difference" is reported when the intervals overlap.

**Verification.** The tests re-derive every outcome bar by bar.

**Scope.** These are past frequencies on this chart. They are not probabilities of future outcomes and are not used as confidence scores. The widely quoted claim that price reaches the median line "80% of the time" is **not** assumed. The tool measures the share for the chart in front of it.

## 7. Shared engine interface (B.07.5)

`contracts/engines.ts` defines `AnalyticalEngine` for eight engines:
- XFrame;
- XSmart Zones;
- XVolume Tracker;
- XReversal;
- XInterest;
- XGamma;
- XForecast;
- XChart AI.

**`run(bars, asOf, ctx)`** returns overlays, and optionally SmartZones and FrameLevels, built from **B.03 drawing specs**.

**`runEngine`** enforces the interface:
- It refuses an engine (*unavailable*) whose required data is not verified. For example, XGamma needs a verified option chain.
- It passes the engine bars truncated at `asOf`.
- It rejects output that fails any of these checks:
  - every drawing type must be registered on the single drawing engine;
  - every style must pass the engine's validation;
  - every overlay must satisfy the overlay contract;
  - no anchor or confirmation may lie after the last bar.

**`ENGINE_INTERFACES`** records, for each engine:
- the data it consumes;
- what it publishes;
- the drawing types it uses;
- its later package (B.52, B.57, B.55, B.53, B.24, B.42, B.10, B.29).

All eight engines are **interface only** in this package.

**Adapters.** `engineFromAutoTool` exposes any automatic tool through the interface. Tests run the B.07 tools as XReversal and XVolume Tracker engines and reject three kinds of engine output:
- a proprietary drawing type;
- a future anchor;
- an invalid style.

**XChart AI.** XChart AI output must still pass the declarative AI drawing contract (B.03.13) before it reaches the interface. No engine executes supplied code.

## 8. Counting

| Count | Change | Detail |
|---|---|---|
| Manual drawing tools | +11 (48 → 59) | Schiff, Modified Schiff, Inside; Gann box, square fixed, square, fan, grid, time projection, price projection, Square of Nine. The SDK Andrews pitchfork is enhanced, not recounted |
| Automatic analytical tools | +11 (28 → 39) | Pitchfork 5–10 and 12; Gann 8, 9, 11 and 12 |
| Planned | Not counted | Liquidity-confirmed pitchfork (11) is blocked on B.40 |
| Not counted at all | — | Level presets (internal, warning, Fibonacci parallels), angle sets and colour variants |

**Overlaps:**
- Pitchfork 5, 9 and 10 share the fork model and lifecycle but differ in anchors or width.
- Gann 8 and 11 share `anglePrice` but compare different pivot sets.
- The Fibonacci pitchfan (B.06) is a separate construction (rays through Fibonacci divisions of B–C) and is not counted here.
