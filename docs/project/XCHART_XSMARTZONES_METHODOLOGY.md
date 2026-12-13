# XChart PRO — XSmart Zones (B.57)

XSmart Zones is an **original TradestXPro methodology**. It does not reproduce, and is not claimed to reproduce, any
third-party study; no proprietary methodology is publicly available (`XCHART_STUDY_READINESS.md`, B.51).

It merges price zones from independent sources into one set. Each zone states:

* the factors it came from;
* when it formed and when it became active;
* how strong it is, as a documented rank;
* its lifecycle;
* what ends it.

Nothing here is a forecast, a probability or evidence of who traded.

**Code:**
* `lib/xchart-pro/studies/xsmartzones.ts` (engine);
* `components/chart/pro/use-chart-xsmartzones.tsx` (chart layer and strip).

**Tests:** `tests/xchart-pro-xsmartzones.test.ts`.

**Where to open it:** **Advanced Studies → XSmart Zones**, or the **XSmart Zones** button on the quick toolbar.

Zones are published in the shared B.06 `SmartZone` contract (`toSmartZones`). The contract carries the source module,
tool and calculation version, the formation and confirmation times, the lifecycle, the evidence and the score.

## Factors

The study reuses existing calculations; no new engine is added. Each factor is a price band together with the bar at
which it became known. Bands are a fraction of ATR(14) at that bar. Periods are IST sessions on intraday charts and
months on daily charts. Weekly and monthly charts are not supported.

| Factor | Source | Known at |
|---|---|---|
| Market structure | swing pivots, k = 3 (`pivots`), ±0.15 ATR | k bars after the pivot |
| Supply and demand | base-and-departure zones (`supplyDemandZones`) | the departure bar |
| Previous-period levels | high, low and close of each completed period, ±0.1 ATR | first bar of the next period |
| Anchored VWAP | VWAP anchored at each period's open, taken at its end, ±0.1 ATR | first bar of the next period |
| Volume profile | POC, VAH and VAL of each completed period (B.11 approximation), ±0.1 ATR | first bar of the next period |
| Fibonacci confluence | Fibonacci cluster zones (`fibClusters`) evaluated at each period boundary | that boundary |
| Multi-timeframe | pivots on 5-bar resampled bars (`resample`), ±0.25 ATR; confirms a zone, never forms one | the closing bar of the confirming group |
| Open interest | three largest call and put OI strikes (XInterest, end of day), when XInterest is on | the last bar (snapshot) |
| Modelled GEX | modelled call and put gamma walls and the flip (Gamma Exposure), when it is on; not dealer positioning | the last bar (snapshot) |
| Order-flow imbalance | stacked imbalances from a loaded trades file | supplied by the caller; not taken from the chart |
| Liquidity concentration | persistent resting-liquidity bands from a depth recording | supplied by the caller; not taken from the chart |

Notes on the inputs:

* Snapshot factors have no history. They join at the bar they are given for and never enter the historical test
  statistics.
* Bars without usable volume make the VWAP and profile factors unavailable, with the reason shown. They are never
  estimated.

## Merging

1. Factors are processed in a fixed order: known bar, then family, then price, then id. A factor supplied twice
   counts once. The same factors therefore give the same zones whatever order they are supplied in; this is tested.
2. At each bar, the existing zones are walked first. Then the factors that became known at that bar's close join the
   nearest live zone within `tolAtr` × ATR (default 0.25; the strip offers 0.1, 0.25 and 0.5). If there is none, the
   factor starts a new zone.
3. The zone band is the union of its members' bands, capped at 1 × ATR around the median of their midpoints. The band
   can widen as factors join; each version is kept with the bar it became known.

## Strength

* **Correlation groups.** Families that measure the same thing are de-duplicated before scoring:

  | Group | Families |
  |---|---|
  | swing | market structure, supply and demand |
  | volume | anchored VWAP, volume profile |
  | session | previous-period levels |
  | fibonacci | Fibonacci confluence |
  | options | open interest, modelled GEX |
  | flow | order-flow imbalance, liquidity concentration |

* **Points** at bar *i* = the number of distinct groups among the members known at *i*, plus 1 if a higher-timeframe
  pivot known at *i* overlaps the zone.
* **Score** = 100 × points / 7, capped at 100.
* The score is a rank, not a probability. Held tests do not raise it. It never uses a factor or confirmation known
  after the evaluated bar.

## Lifecycle

States are monotone. Each is recorded once, with the bar at which it became known.

| State | When |
|---|---|
| FORMING | the first factor is known |
| ACTIVE (contract: CONFIRMED) | at least `minGroups` distinct groups are known (default 2; the strip offers 2, 3 and 4; fixed before testing) |
| TESTED | price reaches the zone after at least 3 bars entirely on one side |
| INVALIDATED | the condition below is met |
| EXPIRED | no new factor joins for 200 bars |

* **Role.** At activation the zone is support if the close is above it and resistance if the close is below it. If
  the close is inside, the role is decided at the first close outside.
* **Invalidation.** A close beyond the zone on the far side by 0.5 × ATR: below `low − 0.5·ATR` for support, above
  `high + 0.5·ATR` for resistance. Each zone states its own condition.
* **Test outcomes.** Held means the close is back on the approach side after 5 bars. Broken means a close beyond the
  far side, decided at once. Otherwise the test is inside, or pending until decided.
* **What is shown.** Only zones that became active are shown and counted. Single-source zones never appear.

## Validation: random-level controls

When a zone becomes active, a control band of the same width is placed at a seeded random price within the previous
100 bars' range. The seed depends on the zone's price and bar only.

The control is walked by the same test and invalidation rules. Held shares for zones and for controls are shown
side by side, with Wilson 95% intervals. These are observed frequencies on the loaded bars, not forecasts.

## Tests

* **Planted range.** A 100–110 range followed by a breakout gives:
  * a support zone and a resistance zone where swing pivots and period levels agree;
  * repeated held tests at both edges;
  * invalidation of the upper zone at exactly the first close above it by 0.5 × ATR.
* **Order independence.** Shuffled factor and snapshot lists give an identical result.
* **De-duplication.** VWAP with a value-area edge counts as one group, and OI with modelled gamma counts as one group.
  Strength ignores later factors.
* **Prefix causality.** At several cut points, a prefix run gives the same zones, members, bands, states, tests and
  scores as the full run up to that bar.
* **Contract.** Every zone passes `validateSmartZone`.
* **Unavailable states.** Bars without volume, snapshot reasons, too few bars and unsupported timeframes are all
  reported as unavailable.

## Limits

* The study is not validated out of sample on real data. It counts as implemented, not validated
  (`validatedAdvancedStudies` stays 0).
* Results depend on the merge tolerance, the minimum number of groups and the period choice. These are fixed defaults,
  not tuned.
* Volume factors use the bar-volume approximation, not traded volume at price.
* OI and gamma factors are current snapshots; modelled gamma is a model, not dealer positioning.
* The study says nothing about who traded.
