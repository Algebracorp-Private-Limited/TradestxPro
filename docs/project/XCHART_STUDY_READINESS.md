# XChart PRO — Proprietary Study Competitive Assessment (B.51)

> Generated from `lib/xchart-pro/study-readiness.ts` by `scripts/study-readiness-md.ts`. Do not edit by hand.

This assessment takes each of the seven original studies specified in B.01.4 component by component and records what TradestXPro already computes for it after Milestones 7 and 8, what data it needs, and what the study package must still build. The feature-level public evidence is in `XCHART_DEEPCHARTS_AUDIT.md` (B.31); data availability is in `XCHART_DATA_CAPABILITY.md` (B.32).

## Evidence and method

* Date: 2026-12-12.
* Method: Web-search summaries of the competitor's public help-centre and offers pages, refreshed for B.51. Direct fetches of the competitor's site are refused by the build environment's network policy (host not allowed), as in B.01 and B.31. No account, trial, premium area, download or software was used, and no competitor text, code or graphics are reused.
* The public help-centre article for the volume-tracking study (deepcharts.com/helpcenter/article/deep-v-tracker) still describes it in general terms only: an order-flow study that flags volume imbalances and price patterns, with an absorption and pressure component, a patterns module and alerts listed in the study. It publishes no formula, threshold or data rule.
* Searches on 2026-12-12 found no public help-centre article for the framing, reversal, radar, flow-momentum, zone or effort studies beyond the offers-page listing already recorded in B.31.
* Conclusion: No proprietary methodology is publicly available for any of the seven studies. Each is therefore designed independently below from public, textbook market-microstructure and statistics methods, and is identified as an original TradestXPro methodology.

Every study below is an **original TradestXPro methodology**. None reproduces, or is claimed to reproduce, a competitor's proprietary study. Scores are documented additive scores, never probabilities. Modelled gamma is not dealer positioning.

## Summary

| Study | Package | Components | Existing | Extend | New | Live | Loaded file only | Approximation | Blocked |
|---|---|---|---|---|---|---|---|---|---|
| XFrame Intelligence | B.52 | 14 | 5 | 4 | 5 | 4 | 0 | 10 | 0 |
| XReversal Intelligence | B.53 | 13 | 9 | 1 | 3 | 9 | 4 | 0 | 0 |
| XMarket Radar | B.54 | 14 | 7 | 4 | 3 | 14 | 0 | 0 | 0 |
| XVolume Tracker | B.55 | 10 | 4 | 3 | 3 | 0 | 1 | 9 | 0 |
| XFlow Momentum | B.56 | 13 | 3 | 6 | 4 | 0 | 13 | 0 | 0 |
| XSmart Zones | B.57 | 11 | 11 | 0 | 0 | 8 | 2 | 1 | 0 |
| XEffort Intelligence | B.58 | 8 | 2 | 4 | 2 | 4 | 3 | 1 | 0 |
| **Total** | | 83 | 41 | 22 | 20 | 39 | 23 | 21 | 0 |

Column meanings: *Existing* — a tested engine computes it today; *Extend* — an engine exists and needs a documented extension; *New* — written in the study package. *Live* — data the platform already has; *Loaded file only* — needs a trades file or depth recording the user loads, until a broker or vendor feed is connected; *Approximation* — only a labelled approximation is possible; *Blocked* — no data path exists.

## XFrame Intelligence (B.52)

Frames the current session against the previous session's value and states what happened historically under the same conditions.

Answers audit entry 1 of B.31.

| Component | Engine | Code | Data | Data fields | Work in package | Limit |
|---|---|---|---|---|---|---|
| Session volume-profile distribution | Existing engine | `lib/xchart-pro/analytics/xvolume.ts` (periodProfiles); `lib/xchart-pro/analytics/volume-profile.ts` (volumeProfile) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Expose the session profile as an XFrame overlay with its basis label. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Point of control | Existing engine | `lib/xchart-pro/analytics/volume-profile.ts` (volumeProfile) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Carry the POC per session into the frame record. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| VAH and VAL | Existing engine | `lib/xchart-pro/analytics/volume-profile.ts` (volumeProfile) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Carry VAH and VAL per session, with the value-area share used. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Opening location | New in package | `lib/xchart-pro/analytics/xvolume.ts` (periodProfiles) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Classify the open as above, in or below the previous session's value area, or beyond its range. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Value-area migration | Existing engine | `lib/xchart-pro/analytics/xvolume.ts` (valueMigration) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Add the migration of each session against the previous one to the frame record. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Acceptance and rejection | New in package | `lib/xchart-pro/analytics/volume-profile.ts` (volumeProfile) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Rule out acceptance as N closes or a time share beyond a level, and rejection as a probe that closes back inside. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Statistical directional bias | New in package | `lib/xchart-pro/analytics/forecast.ts` (wilson) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Tabulate next-session outcomes by opening location and migration, with sample size and Wilson interval. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Historical bias persistence | New in package | `lib/xchart-pro/analytics/forecast.ts` (wilson) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Measure how often the bias sign repeats across sessions (lag-1 agreement with its interval). | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Conditional price ranges | Extend engine | `lib/xchart-pro/analytics/forecast.ts` (empiricalCone, quantileSorted) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Condition the empirical cone on the frame state instead of on all sessions. | — |
| Historical outcome distributions | Extend engine | `lib/xchart-pro/analytics/forecast.ts` (empiricalCone, coneCoverage) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Report the outcome distribution per frame state with its out-of-sample coverage. | — |
| Multi-session framing | Existing engine | `lib/xchart-pro/analytics/composite-profile.ts` (compositeProfile) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Frame the session against composite (multi-session) value as well as the previous session. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Multi-timeframe framing | Extend engine | `lib/xchart-pro/analytics/xvolume.ts` (periodProfiles) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Combine session, week and month frames into one record and flag disagreements. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Volatility-adjusted levels | Extend engine | `lib/ta/indicators.ts` (atr); `lib/xchart-pro/analytics/channel.ts` (windowAtr) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Offset frame levels by k·ATR known at the open. | — |
| Conditional scenario projections | New in package | `lib/xchart-pro/analytics/forecast.ts` (empiricalCone) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Present each scenario as a conditional historical distribution with its sample size, never as a forecast. | — |

**Requirements:**

* Uses bars up to and including the evaluated bar only; historical statistics are walk-forward.
* Emits B.03 analytical overlays: module, calculation version, formation and confirmation times, evidence, data quality, methodology, invalidation, lifecycle and expiry.
* A strength score is a documented additive score, never a probability.
* Approximations carry their label; missing data returns an unavailable state, never a filled value.

**Build order:** Session volume-profile distribution → Point of control → VAH and VAL → Opening location → Value-area migration → Acceptance and rejection → Statistical directional bias → Historical bias persistence → Conditional price ranges → Historical outcome distributions → Volatility-adjusted levels → Multi-session framing → Multi-timeframe framing → Conditional scenario projections.

**Validation:**

* Synthetic sessions with a known profile give the expected POC, VAH and VAL.
* Prefix runs: the frame of session t is identical whether or not later sessions exist.
* Outcome tables are walk-forward; the minimum sample size is enforced and shown.

**Risks:**

* The OHLCV profile is an approximation; on daily bars it is coarse, so intraday bars are the default where available.
* Small samples per frame state: tables hide cells below the minimum.

## XReversal Intelligence (B.53)

Flags a potential reversal when independent evidence agrees, confirms or invalidates it later, and reports what happened after similar formations.

Answers audit entry 2 of B.31.

| Component | Engine | Code | Data | Data fields | Work in package | Limit |
|---|---|---|---|---|---|---|
| Large trade events | Existing engine | `lib/xchart-pro/flow/big-trades.ts` (bigTrades, aggregateTrades) | Loaded file only | trade-events, aggressor, ltq, ltt | Use big-trade events as one reversal component when a trades file is loaded. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Absorption | Existing engine | `lib/xchart-pro/flow/absorption.ts` (flowEvents) | Loaded file only | trade-events, aggressor, ltq, ltt | Use footprint absorption events as one component. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Delta divergence | Existing engine | `lib/xchart-pro/flow/delta.ts` (deltaSeries) | Loaded file only | trade-events, aggressor, ltq, ltt | Use bar and CVD divergences as one component. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Volume exhaustion | Existing engine | `lib/xchart-pro/analytics/xvolume.ts` (volumeEvents); `lib/xchart-pro/analytics/trend.ts` (trendExhaustion) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Combine climactic volume with range contraction into one exhaustion component. | — |
| Failed breakout | Existing engine | `lib/xchart-pro/liquidity/sweeps.ts` (stopRunSweeps) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Use confirmed sweeps (trade beyond an extreme, close back inside) as the failed-breakout component. | — |
| OI reversal | Existing engine | `lib/xchart-pro/analytics/xinterest.ts` (oiEvents, priceOiDays) | Live | oi, historical-oi | Use price-OI quadrant changes on F&O instruments as one component (daily). | — |
| Liquidity withdrawal | Existing engine | `lib/xchart-pro/liquidity/orderbook.ts` (analyzeOrderBook) | Loaded file only | book-snapshots, depth-5, live-feed | Use withdrawal events near the extreme as one component when a depth recording is loaded. | Runs only on a depth recording (B.33 recorder, B.39/B.41 engines). Continuous depth needs the live feed, which nothing in the app starts yet (data-capability: live-feed); REST depth is a point-in-time snapshot. |
| Candlestick confirmation | Existing engine | `services/quant-engine/app/patterns/candlestick.py` (detect) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Accept a reversal candlestick on or after the formation bar as the confirmation component. | — |
| Gamma concentration | Existing engine | `lib/xchart-pro/gamma/exposure.ts` (gammaExposure); `lib/xchart-pro/gamma/levels.ts` (gammaLevels) | Live | option-chain, oi, iv | Mark when the formation sits at a modelled gamma wall. | Modelled from public OI under a stated sign convention (B.42), with the sign-scenario band; not dealer positioning, and neither sign is bullish or bearish on its own. |
| Reversal formation | New in package | — | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | FORMING when at least two de-duplicated independent components agree on the same bar window. | — |
| Reversal confirmation | New in package | — | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | CONFIRMED on a later bar that closes beyond the formation's trigger level. | — |
| Invalidation | New in package | — | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | INVALIDATED beyond the formation extreme; EXPIRED after the time limit. | — |
| Conditional targets | Extend engine | `lib/xchart-pro/analytics/xvolume.ts` (periodProfiles); `lib/xchart-pro/analytics/trend.ts` (srZones) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Use the prior swing and value-area edges as targets, with historical hit frequencies. | — |

**Requirements:**

* Uses bars up to and including the evaluated bar only; historical statistics are walk-forward.
* Emits B.03 analytical overlays: module, calculation version, formation and confirmation times, evidence, data quality, methodology, invalidation, lifecycle and expiry.
* A strength score is a documented additive score, never a probability.
* Approximations carry their label; missing data returns an unavailable state, never a filled value.
* Each component carries its own availability flag; unavailable components are listed, not counted.

**Build order:** Volume exhaustion → Failed breakout → Candlestick confirmation → OI reversal → Reversal formation → Reversal confirmation → Invalidation → Conditional targets → Gamma concentration → Absorption → Delta divergence → Large trade events → Liquidity withdrawal.

**Validation:**

* Correlated components (e.g. exhaustion and absorption on the same bar) are de-duplicated before counting.
* Event study of formations with walk-forward splits; outcomes are frequencies with sample sizes.
* Prefix causality: a formation is never added to or removed from the past when later bars arrive.

**Risks:**

* Without a trade feed three components run only on loaded files.
* Many components on the same bar overstate agreement if de-duplication is wrong.

## XMarket Radar (B.54)

Scores many instruments on the same features, ranks them against each other and their own history, and lists where the features disagree.

Answers audit entry 3 of B.31.

| Component | Engine | Code | Data | Data fields | Work in package | Limit |
|---|---|---|---|---|---|---|
| Buying pressure | New in package | — | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Close-location value × volume, summed over the window. | — |
| Selling pressure | New in package | — | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | The mirror of buying pressure, reported separately rather than netted. | — |
| Relative volume | Existing engine | `lib/xchart-pro/analytics/xvolume.ts` (relativeVolume) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Add relative volume to the radar feature vector. | — |
| OI expansion | Existing engine | `lib/xchart-pro/analytics/xinterest.ts` (priceOiDays) | Live | oi, historical-oi | Flag OI rising with its price-direction quadrant. | — |
| OI contraction | Existing engine | `lib/xchart-pro/analytics/xinterest.ts` (priceOiDays) | Live | oi, historical-oi | Flag OI falling with its price-direction quadrant. | — |
| Liquidity strength | Extend engine | `lib/xchart-pro/microstructure/book.ts` (bookMetrics) | Live | depth-5, bid-ask | Spread and top-of-book depth from the REST depth snapshot taken during the scan. | A point-in-time REST snapshot, not continuous depth. |
| Trend strength | Existing engine | `lib/xchart-pro/analytics/trend.ts` (trendStrength) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Add the regression-based trend strength to the feature vector. | — |
| Volatility regime | Extend engine | `lib/ta/indicators.ts` (stdev); `lib/xchart-pro/analytics/xinterest.ts` (percentileRank) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Rank EWMA volatility against the instrument's own past. | — |
| Gamma concentration | Existing engine | `lib/xchart-pro/gamma/exposure.ts` (gammaExposure) | Live | option-chain, oi, iv | Share of modelled gamma in the largest strikes, for instruments with an option chain. | Modelled from public OI under a stated sign convention (B.42), with the sign-scenario band; not dealer positioning, and neither sign is bullish or bearish on its own. |
| Abnormal activity | Existing engine | `lib/xchart-pro/analytics/xvolume.ts` (volumeEvents); `lib/xchart-pro/analytics/xinterest.ts` (oiEvents) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv, oi, historical-oi | Robust z-scores of volume and OI as the abnormal-activity feature. | — |
| Cross-instrument ranking | Extend engine | `lib/intelligence/market-scan/fo.ts` (evaluateFoSymbol); `lib/intelligence/market-scan/jobs.ts` (createScan) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Rank instruments per feature inside the existing batched market-scan jobs. | — |
| Historical percentile ranking | Existing engine | `lib/xchart-pro/analytics/xinterest.ts` (percentileRank) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Rank each feature against the instrument's own history (past only). | — |
| Signal conflict detection | New in package | — | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | List the features that disagree in direction for each instrument. | — |
| Market-wide alerts | Extend engine | `lib/xchart-pro/alerts.ts` (evaluateAlert) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Raise an alert when an instrument crosses a feature percentile, through the existing alert path. | — |

**Requirements:**

* Uses bars up to and including the evaluated bar only; historical statistics are walk-forward.
* Emits B.03 analytical overlays: module, calculation version, formation and confirmation times, evidence, data quality, methodology, invalidation, lifecycle and expiry.
* A strength score is a documented additive score, never a probability.
* Approximations carry their label; missing data returns an unavailable state, never a filled value.
* Ranks are relative to the scanned universe and the instrument's own past; they are not forecasts.

**Build order:** Relative volume → Trend strength → Buying pressure → Selling pressure → OI expansion → OI contraction → Abnormal activity → Volatility regime → Historical percentile ranking → Cross-instrument ranking → Signal conflict detection → Gamma concentration → Liquidity strength → Market-wide alerts.

**Validation:**

* Feature values for one instrument are the same inside and outside the radar.
* Ranks use the same bar time for every instrument; stale instruments are excluded and listed.
* Scan budget and rate limits of the existing market-scan jobs are respected.

**Risks:**

* Broker rate limits bound how many instruments a scan can refresh.
* Gamma and OI features exist only for F&O instruments.

## XVolume Tracker (B.55)

Tracks significant volume zones through their life: where they form, whether they persist, move, get tested and stop holding.

Answers audit entries 4, 12 of B.31.

| Component | Engine | Code | Data | Data fields | Work in package | Limit |
|---|---|---|---|---|---|---|
| Significant volume clusters | Existing engine | `lib/xchart-pro/analytics/composite-profile.ts` (volumeNodes) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Keep high-volume nodes above the session's 90th percentile as clusters. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Persistent zones | New in package | `lib/xchart-pro/analytics/composite-profile.ts` (volumeNodes) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Merge clusters that overlap across N sessions into one zone. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Migration | Existing engine | `lib/xchart-pro/analytics/xvolume.ts` (valueMigration) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Track cluster-centre drift across sessions. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Imbalance | Existing engine | `lib/xchart-pro/flow/footprint.ts` (footprintFromTrades) | Loaded file only | trade-events, aggressor, ltq, ltt | Attach footprint diagonal imbalances inside a zone when a trades file is loaded. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Accumulation | New in package | `lib/xchart-pro/analytics/composite-profile.ts` (volumeNodes) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Rising zone volume while the price range contracts. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Exhaustion | Extend engine | `lib/xchart-pro/analytics/xvolume.ts` (volumeEvents) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | A climactic zone session followed by fading volume. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Untested POC | Existing engine | `lib/xchart-pro/analytics/xvolume.ts` (pocTests) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Show prior POCs not traded since, with their age. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Zone lifecycle | New in package | — | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | FORMING → CONFIRMED → TESTED → WEAKENED → INVALIDATED, each with its time. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Multi-timeframe clusters | Extend engine | `lib/xchart-pro/analytics/composite-profile.ts` (compositeProfile) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Find clusters on composite profiles and mark zones present on several. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| OI-confirmed zones | Extend engine | `lib/xchart-pro/analytics/xinterest.ts` (alignOi) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv, oi, historical-oi | Mark zones where OI rose while price traded in them (daily, F&O). | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |

**Requirements:**

* Uses bars up to and including the evaluated bar only; historical statistics are walk-forward.
* Emits B.03 analytical overlays: module, calculation version, formation and confirmation times, evidence, data quality, methodology, invalidation, lifecycle and expiry.
* A strength score is a documented additive score, never a probability.
* Approximations carry their label; missing data returns an unavailable state, never a filled value.

**Build order:** Significant volume clusters → Untested POC → Migration → Persistent zones → Zone lifecycle → Accumulation → Exhaustion → Multi-timeframe clusters → OI-confirmed zones → Imbalance.

**Validation:**

* Synthetic sessions with planted clusters are found at the planted prices.
* Lifecycle transitions are monotone in time and never rewritten by later bars.
* Zone test outcomes are walk-forward frequencies with sample sizes.

**Risks:**

* Zones from the approximate profile are wider than true volume-at-price; the label stays on every zone.

## XFlow Momentum (B.56)

Measures how fast and how persistently aggressive flow arrives, what it moves, and when that momentum fades.

Answers audit entry 5 of B.31.

| Component | Engine | Code | Data | Data fields | Work in package | Limit |
|---|---|---|---|---|---|---|
| Trade arrival rate | Extend engine | `lib/xchart-pro/flow/tape.ts` (tapeFromTrades) | Loaded file only | trade-events, aggressor, ltq, ltt | Prints per second over a rolling window. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Aggressive buy volume | Existing engine | `lib/xchart-pro/flow/footprint.ts` (footprintFromTrades) | Loaded file only | trade-events, aggressor, ltq, ltt | Expose buy-aggressor volume per window. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Aggressive sell volume | Existing engine | `lib/xchart-pro/flow/footprint.ts` (footprintFromTrades) | Loaded file only | trade-events, aggressor, ltq, ltt | Expose sell-aggressor volume per window. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Delta velocity | Extend engine | `lib/xchart-pro/flow/delta.ts` (deltaSeries) | Loaded file only | trade-events, aggressor, ltq, ltt | First difference of CVD per unit time. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Delta acceleration | Extend engine | `lib/xchart-pro/flow/delta.ts` (deltaSeries) | Loaded file only | trade-events, aggressor, ltq, ltt | Second difference of CVD per unit time. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Price impact | New in package | — | Loaded file only | trade-events, aggressor, ltq, ltt | Price change per unit of signed volume over the window. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Flow persistence | New in package | — | Loaded file only | trade-events, aggressor, ltq, ltt | Share of consecutive windows with the same delta sign. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Flow reversal | Extend engine | `lib/xchart-pro/flow/delta.ts` (deltaSeries) | Loaded file only | trade-events, aggressor, ltq, ltt | A sign change of delta velocity after a persistent run. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Spread expansion | Extend engine | `lib/xchart-pro/microstructure/book.ts` (bookMetrics) | Loaded file only | book-snapshots, depth-5, live-feed | Spread against its rolling median in the depth recording. | Runs only on a depth recording (B.33 recorder, B.39/B.41 engines). Continuous depth needs the live feed, which nothing in the app starts yet (data-capability: live-feed); REST depth is a point-in-time snapshot. |
| Liquidity withdrawal | Existing engine | `lib/xchart-pro/liquidity/orderbook.ts` (analyzeOrderBook) | Loaded file only | book-snapshots, depth-5, live-feed | Use withdrawal events as a momentum context flag. | Runs only on a depth recording (B.33 recorder, B.39/B.41 engines). Continuous depth needs the live feed, which nothing in the app starts yet (data-capability: live-feed); REST depth is a point-in-time snapshot. |
| Short-term volatility | New in package | — | Loaded file only | trade-events, aggressor, ltq, ltt | Realised volatility of trade prices over seconds-scale windows. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Conditional entry and exit | Extend engine | `lib/xchart-pro/strategy/order-flow.ts` (runFlowStrategy) | Loaded file only | trade-events, aggressor, ltq, ltt | Express entries and exits as order-flow strategy rules, backtested with B.48 costs. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Time-based invalidation | New in package | — | Loaded file only | trade-events, aggressor, ltq, ltt | A momentum state expires after a set time without follow-through. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |

**Requirements:**

* Uses bars up to and including the evaluated bar only; historical statistics are walk-forward.
* Emits B.03 analytical overlays: module, calculation version, formation and confirmation times, evidence, data quality, methodology, invalidation, lifecycle and expiry.
* A strength score is a documented additive score, never a probability.
* Approximations carry their label; missing data returns an unavailable state, never a filled value.
* Cumulative-volume changes are never used as a substitute for identified trades.

**Build order:** Aggressive buy volume → Aggressive sell volume → Trade arrival rate → Delta velocity → Delta acceleration → Flow persistence → Flow reversal → Price impact → Short-term volatility → Time-based invalidation → Conditional entry and exit → Spread expansion → Liquidity withdrawal.

**Validation:**

* Synthetic trade files with a planted burst give the expected rate, velocity and impact.
* Results on an approximate footprint keep the snapshot-approximation label.
* Prefix causality on trade files, as in the B.50 acceptance suite.

**Risks:**

* Every component needs trade-level data; until a feed is connected the study runs on loaded files only.

## XSmart Zones (B.57)

Merges price zones from independent sources into one set, each zone stating where it came from, how strong it is and what ends it.

Answers audit entry 6 of B.31.

| Component | Engine | Code | Data | Data fields | Work in package | Limit |
|---|---|---|---|---|---|---|
| Market structure | Existing engine | `lib/xchart-pro/analytics/core.ts` (pivots); `lib/xchart-pro/analytics/fib.ts` (zigzag) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Swing pivots as structure zones. | — |
| Supply and demand | Existing engine | `lib/xchart-pro/analytics/trend.ts` (supplyDemandZones) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Base-and-departure zones as a factor. | — |
| Volume profile | Existing engine | `lib/xchart-pro/analytics/volume-profile.ts` (volumeProfile) | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | Value-area edges and POC as a factor. | Volume-at-price is approximated by spreading each bar's volume over its range (labelled). A true profile needs trade-level data: a trades file loaded into the B.34 footprint, or a licensed trade feed (data-capability: trade-events). |
| Order-flow imbalance | Existing engine | `lib/xchart-pro/flow/footprint.ts` (footprintFromTrades) | Loaded file only | trade-events, aggressor, ltq, ltt | Stacked imbalances as a factor when a trades file is loaded. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Liquidity concentration | Existing engine | `lib/xchart-pro/liquidity/heatmap.ts` (liquidityHeatmap) | Loaded file only | book-snapshots, depth-5, live-feed | Persistent resting-liquidity bands from a depth recording as a factor. | Runs only on a depth recording (B.33 recorder, B.39/B.41 engines). Continuous depth needs the live feed, which nothing in the app starts yet (data-capability: live-feed); REST depth is a point-in-time snapshot. |
| Open interest | Existing engine | `lib/xchart-pro/analytics/xinterest.ts` (strikeProfile) | Live | option-chain, oi, iv | Largest-OI strikes as a factor. | — |
| Modelled GEX | Existing engine | `lib/xchart-pro/gamma/levels.ts` (gammaLevels) | Live | option-chain, oi, iv | Modelled walls and flip as a factor. | Modelled from public OI under a stated sign convention (B.42), with the sign-scenario band; not dealer positioning, and neither sign is bullish or bearish on its own. |
| Anchored VWAP | Existing engine | `lib/ta/indicators.ts` (vwapBands) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Anchored VWAP and bands as a factor. | — |
| Fibonacci confluence | Existing engine | `lib/xchart-pro/analytics/fib.ts` (fibClusterZones) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Fibonacci cluster zones as a factor. | — |
| Previous-session levels | Existing engine | `lib/xchart-pro/strategy/indicators.ts` (prevDay) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Previous high, low and close as a factor. | — |
| Multi-timeframe confirmation | Existing engine | `lib/xchart-pro/analytics/trend.ts` (resample); `lib/xchart-pro/analytics/fib.ts` (mtfFibConfluence) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Count a factor once more when it holds on a higher timeframe. | — |

**Requirements:**

* Uses bars up to and including the evaluated bar only; historical statistics are walk-forward.
* Emits B.03 analytical overlays: module, calculation version, formation and confirmation times, evidence, data quality, methodology, invalidation, lifecycle and expiry.
* A strength score is a documented additive score, never a probability.
* Approximations carry their label; missing data returns an unavailable state, never a filled value.
* Every zone records its source factors, formation time, methodology version, strength score, lifecycle and invalidation condition (close beyond the zone by k·ATR).
* Correlated factors (e.g. VWAP and value area on the same price) are de-duplicated before scoring.

**Build order:** Market structure → Supply and demand → Previous-session levels → Anchored VWAP → Fibonacci confluence → Volume profile → Multi-timeframe confirmation → Open interest → Modelled GEX → Order-flow imbalance → Liquidity concentration.

**Validation:**

* Merging is order-independent: the same factors give the same zones in any order.
* Zone strength never uses a factor formed after the evaluated bar.
* Zone interaction outcomes are walk-forward frequencies against random-level controls.

**Risks:**

* Many factors can make every price look like a zone: the tolerance and minimum factor count are fixed before testing.

## XEffort Intelligence (B.58)

Compares the effort spent (volume, delta, OI change) with the result obtained (price movement), against the instrument's own history.

Answers audit entry 10 of B.31.

| Component | Engine | Code | Data | Data fields | Work in package | Limit |
|---|---|---|---|---|---|---|
| Volume-adjusted price efficiency | Existing engine | `lib/xchart-pro/analytics/xvolume.ts` (priceEfficiency) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Scale \|Δclose\| per volume by the instrument's median. | — |
| Price movement per unit volume | Extend engine | `lib/xchart-pro/analytics/xvolume.ts` (priceEfficiency) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Report the raw ratio alongside the scaled one. | — |
| Delta efficiency | New in package | `lib/xchart-pro/flow/delta.ts` (deltaSeries) | Loaded file only | trade-events, aggressor, ltq, ltt | Price change per unit of delta. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| OI-adjusted movement | Extend engine | `lib/xchart-pro/analytics/xinterest.ts` (alignOi) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv, oi, historical-oi | \|Δclose\| per \|ΔOI\| on F&O instruments (daily). | — |
| Liquidity resistance | Extend engine | `lib/xchart-pro/microstructure/book.ts` (bookMetrics) | Loaded file only | book-snapshots, depth-5, live-feed | Price movement per unit of displayed depth consumed. | Runs only on a depth recording (B.33 recorder, B.39/B.41 engines). Continuous depth needs the live feed, which nothing in the app starts yet (data-capability: live-feed); REST depth is a point-in-time snapshot. |
| Aggression vs movement | Extend engine | `lib/xchart-pro/flow/absorption.ts` (flowEvents) | Loaded file only | trade-events, aggressor, ltq, ltt | Use the footprint effort rule (large delta, small body) as the aggression-versus-movement measure. | Runs only on a trades file the user loads (B.34 import) or an approximate footprint from a B.33 recording. No live trade-by-trade feed is integrated (data-capability: trade-events, aggressor). It runs live once a broker or vendor trade feed is connected. |
| Absorption proxies | New in package | — | Approximation | equity-ohlcv, index-ohlcv, futures-ohlcv | High volume with a small range on OHLCV, labelled as a proxy, not as observed absorption. | An OHLCV proxy: absorption itself needs trade-level data (data-capability: trade-events). |
| Historical efficiency percentiles | Existing engine | `lib/xchart-pro/analytics/xinterest.ts` (percentileRank) | Live | equity-ohlcv, index-ohlcv, futures-ohlcv | Rank efficiency against the instrument's own past (past only). | — |

**Requirements:**

* Uses bars up to and including the evaluated bar only; historical statistics are walk-forward.
* Emits B.03 analytical overlays: module, calculation version, formation and confirmation times, evidence, data quality, methodology, invalidation, lifecycle and expiry.
* A strength score is a documented additive score, never a probability.
* Approximations carry their label; missing data returns an unavailable state, never a filled value.

**Build order:** Volume-adjusted price efficiency → Price movement per unit volume → Historical efficiency percentiles → Absorption proxies → OI-adjusted movement → Delta efficiency → Aggression vs movement → Liquidity resistance.

**Validation:**

* Synthetic bars with known volume and movement give the expected ratios.
* Percentiles use only past bars; zero-volume bars return unavailable.
* Proxy events carry the proxy label in every output.

**Risks:**

* Efficiency on illiquid instruments is noisy; a minimum volume is enforced.

## Not covered here

* XTrade classification (B.59, `XCHART_XTRADE_METHODOLOGY.md`) XGamma Chain (B.62, `XCHART_XGAMMA_CHAIN_METHODOLOGY.md`), XGamma Prime (B.63, `XCHART_XGAMMA_PRIME_METHODOLOGY.md`) and XGamma Institutional (B.64, `XCHART_XGAMMA_INSTITUTIONAL_METHODOLOGY.md`) have no B.01.4 component list; their public evidence, data blockers and proposals are in the B.31 audit entries 7–9 and 11, and they are assessed in their own packages.
* This assessment builds no study; packages B.52–B.58 do. A built study becomes an active Advanced Studies menu action, and the menu shows the readiness line only for studies still planned.
* No counts change: an assessment adds no indicator, strategy, detector or drawing tool.

