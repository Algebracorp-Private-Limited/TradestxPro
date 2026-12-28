# XChart Suite — Part 1 acceptance report

Status at the end of XA.06c (all eleven module engines delivered). This report states what exists and what it has
been checked against. It does **not** mark any product production-verified: every product is **S2, implemented but
not runtime verified**, until the owner has used it on production data (see "Not yet accepted" below).

## Packages

| Package | Scope | Status |
|---|---|---|
| XA.01 | Repository audit, engine consolidation register | Merged |
| XA.02 | Product registry, colour tokens, original logos | Merged |
| XA.03 | /charts/suite landing page and navigation group | Merged |
| XA.04 | Eleven dedicated workspaces | Merged |
| XA.05 | Analysis Engines toolbar in XChart PRO | Merged |
| XA.06a | XPredictor, XWave, XTrend module engines | Merged |
| XA.06b | XForecast, XCycle, XQuant, XScript, XStrategy module engines | Merged |
| XA.06c | XMatrix, XRotation, XFlow module engines; rotation consolidation; this report | This PR |

## Products

| Product | Module | Engine version | Readiness | What it does today | Still missing |
|---|---|---|---|---|---|
| XPredictor | Delivered | `xpredictor-1` | S2 | Reversal zones from three independent price methods and a time window, with each method's past hit share on the instrument compared with chance. | Volume, open-interest and order-flow evidence inside the zones (price only today); Production verification of the module |
| XWave | Delivered | `xwave-1` | S2 | Rule-based impulse and A-B-C counts on confirmed swings, ranked by guidelines, each forming, confirmed or invalidated on completed bars; invalidated counts stay in the history. | Break-of-structure and change-of-character marks in this workspace; Harmonic detectors (need the quant service, not hosted yet); Diagonals, triangles and complex corrections; Production verification of the module |
| XTrend | Delivered | `xtrend-1` | S2 | Independent evidence groups on the chart's timeframe and its higher frames, built from completed periods only; a neutral outcome is reported when they do not agree. | Derivatives, breadth and pattern groups in this workspace; Production verification of the module |
| XForecast | Delivered | `xforecast-1` | S2 | An empirical range for the next bars with its out-of-sample coverage at past origins, the midpoint error against no-change, and the past misses of the 80% band. | ARIMA, ETS and GARCH forecasts in this workspace (they run in the quant service from XChart PRO) |
| XScript | Delivered | `xscript-module-1` | S2 | XScript Lab in the workspace, and the built-in example scripts run as a module on this chart or across an index, listing each script's signals and plot values. | Version history for saved scripts; Sending script signals to the strategy tester |
| XStrategy | Delivered | `xstrategy-1` | S2 | Six library strategies backtested on the platform strategy engine, on this chart or across an index: trades, win share with its interval, net return against buy-and-hold, drawdown and the current position. | The no-code builder and the optimiser in this workspace (both are in XChart PRO) |
| XQuant | Delivered | `xquant-1` | S2 | Return statistics on this chart or across an index: annualised volatility, tails (Jarque–Bera), serial dependence (autocorrelation, Ljung–Box), the variance ratio, the z-score and drawdown. | The quant service's models in this workspace (it is in shadow validation; its results are not shown to users until that passes) |
| XMatrix | Delivered | `xmatrix-1` | S2 | A correlation matrix of up to four instruments on aligned, fresh daily returns, with 95% intervals, the recent-window value beside each pair and each instrument's beta; nothing is computed on unmatched or stale data. | Rolling-correlation history charts (the matrix shows the full and recent windows) |
| XCycle | Delivered | `xcycle-1` | S2 | The dominant cycle tested against red noise, the next turning window when a cycle is significant, and a calendar-month table on daily bars, on this chart or across an index. | Expiry-cycle studies; A history of how past turning windows worked out |
| XFlow | Delivered | `xflow-1` | S2 | The XFlow module shows delta, cumulative delta, coverage and price/delta divergences from the owner's recorded broker feed; without recorded data it says so and lists only bar-volume facts. | Recorded trade data for most instruments (the owner's feed recorder covers only what it subscribes to); Tape and depth views in this workspace (in XChart PRO) |
| XRotation | Delivered | `xrotation-1` | S2 | Strength and momentum of up to three instruments against the main one, on aligned fresh daily bars, with trails and dated state changes; one shared rotation calculation (lib/ta/rotation.ts) now serves the market brief and cross-asset pages too. | More than three compared instruments at once |

## Acceptance checks applied to every module engine

These are enforced by tests in `tests/xa-modules.test.ts`, `tests/xa-modules-b.test.ts` and `tests/xa-modules-c.test.ts`:

- **Output envelope.** Every output carries the instrument, exchange, timeframe, the timestamp of the last completed bar, the source, engine and version, the parameters, the method, the validation status and at least one limitation (`validateOutput`).
- **No future-bar leakage.** The output at bar *k* is identical whatever bars come after *k*. Observations, drawings and chart points never lie after the last completed bar.
- **Too little history.** This gives an "insufficient" state with no numbers.
- **SDK separation.** Engines import no Next.js, React, database, broker, AI, recommendation, agent or XAlgo module. They make no network call, read no environment variables and use no browser storage. They do not import SUITE_COLORS.
- **No probability claims.** A headline that mentions probability fails validation.
- **Registry agreement.** `MODULES_DELIVERED` equals the engine registry, and product readiness equals the XA.01 register.

## Per-module constraints (from the XA.06 specification)

| Module | Constraint | How it is met |
|---|---|---|
| XForecast | Out-of-sample error; no astrology; intervals are empirical | Coverage at past origins, midpoint error against no-change, empirical bands |
| XScript | No Pine-compatibility claim; sandboxed; bounded run time | Own language; no system, file or network access; saved indicators are stored per account (50 max) |
| XStrategy | Separate from Strategy AI and from the XIntelligence XStrategy page | Uses the platform strategy engine only |
| XQuant | No paid infrastructure; synthetic results labelled | TypeScript statistics; the quant service stays in shadow mode |
| XMatrix | No correlations on unmatched or stale data | `alignSeries`: when any series is stale or the common history is short, nothing is computed |
| XCycle | Turning windows are not guarantees | Tested against red noise; the window is "a range to watch" |
| XFlow | Never fabricate trades; paid data needs owner approval | Order flow comes only from recorded feed minutes; unknown-side volume is never split; otherwise "No order flow is shown" |
| XRotation | Original RS/momentum maths; no RRG formulas or branding; consolidate the duplicates | `lib/ta/rotation.ts` (excess return and its change of pace; states Strong/Weak, gaining/fading) serves the market brief, cross-asset and XRotation |

## Not yet accepted (owner actions)

1. **Runtime verification on production.** Open each workspace on production data, desktop and mobile, and confirm the readings. Only then may a product move from S2 to production-verified.
2. **XFlow data.** Order flow appears only for instruments the owner's feed recorder has recorded. The recorder must be running: the 5-minute cron job on MilesWeb, or later an always-on process on the Lightsail host (docs/operations/FEED_RECORDER.md). Migration 023 and `RECORDER_TOKEN` in Vercel are prerequisites.
3. **Entitlements.** Plan access is enforced only for XStrategy (strategy lab) and XScript. Every other product stays open while owner decision DEC-1 (plan access) is pending. No plan or price was changed.
4. **Quant service.** It remains in shadow validation; its models are not shown in the workspaces.
