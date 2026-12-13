# XChart PRO — XVolume Tracker (B.55)

XVolume Tracker is an **original TradestXPro methodology**. It does not reproduce, and is not claimed to reproduce, any
third-party study; no proprietary methodology is publicly available (`XCHART_STUDY_READINESS.md`, B.51). It follows
significant volume zones through their life: where they form, whether they persist and move, how often they are tested,
and when the market accepts prices beyond them. Nothing here is a forecast, a probability or evidence of who traded.

Code: `lib/xchart-pro/studies/xvtracker.ts` (engine), `components/chart/pro/use-chart-xvtracker.tsx` (chart layer and
strip). Tests: `tests/xchart-pro-xvtracker.test.ts`. Open it from **Advanced Studies → XVolume Tracker**.

## Data

* Completed OHLCV bars only (the forming bar is dropped). Intraday charts use **IST session** profiles; daily charts
  use **monthly** profiles; weekly and monthly charts are not supported (too few bars per period).
* Every profile is the B.11 approximation: each bar's volume spread uniformly over its high–low range. Zones are
  therefore wider and less exact than traded volume at price; the label is shown with every result.
* Series without reliable volume (most indices) return an explicit unavailable reason.

## Pipeline (walked bar by bar)

1. **Clusters.** A period is complete when the first bar after it exists; at that bar its profile's high-volume nodes
   (B.46 `volumeNodes`) whose smoothed volume is at least the period's 90th-percentile row become clusters. The band
   spans adjacent rows holding at least 70% of the node's smoothed volume, and must hold at least `minConcentration`
   (default 1.3) times the volume share a flat profile would give a band that wide.
2. **Persistent zones.** A cluster joins the live zone it overlaps most whose last cluster is at most `maxGap`
   (default 2) periods old; otherwise it starts a new zone. The zone's band follows its latest cluster.
3. **Tests.** A bar reaching the band after at least 3 consecutive bars entirely on one side. After 5 bars the test
   is *held* (close back on the approach side), *broken* (any close beyond the far side; decided at once), or
   *inside*; until then *pending*. Tests count only once a zone is confirmed.
4. **Lifecycle**, monotone, each state recorded once with the bar it became known:

   | State | When |
   |---|---|
   | FORMING | the first cluster is known |
   | CONFIRMED | a second cluster joins (the zone persisted) |
   | TESTED | the first test after confirmation |
   | WEAKENED | the third test, or a test that closed through |
   | INVALIDATED | a completed period's value area lies entirely on the far side of the band from the latest test's approach (the market accepted prices beyond it); possible from any tested state |

## Annotations

| Component | Rule |
|---|---|
| Migration | drift of the cluster centre from the first to the latest cluster (%); B.23 value migration of each period |
| Accumulation pattern | the last three clusters' zone volume strictly rising while their periods' ranges strictly contract. Descriptive: it does not identify buyers |
| Exhaustion | a B.23 climax bar (volume z ≥ 2.5, wide range, 20-bar closing extreme) trading in a live zone, followed by 3 bars each with less volume and averaging at most 60% of it; known 3 bars later |
| Untested POC | B.23 POCs of completed periods that no later bar has traded through, with their age in bars |
| Multi-timeframe | B.46 composite profiles over the last 50, 100 and 250 bars whose high-volume nodes overlap a live zone |
| OI-confirmed | daily bars of an NSE F&O underlying with XInterest on: end-of-day futures OI change summed over bars closing in the band; confirmed when positive over at least 3 bars. OI does not show who traded or their direction |
| Imbalance | stacked footprint imbalances (B.34 footprint, B.36) inside the band; needs classified trades from a loaded trades file and is not taken from the chart |

## Outcomes and baseline

Test outcomes are reported as counts, the held share among decided tests (held or broken) and a 95% Wilson interval.
The **baseline** applies the same test and invalidation rules to bands of the median cluster width known so far,
centred on each completed period's range midpoint — levels not chosen by volume. Both are past frequencies on the
loaded bars, not probabilities, and no out-of-sample study on real data has been run (`validatedAdvancedStudies`
stays 0).

## Validation

* Planted sessions with heavy volume at 100 produce one cluster per session at the planted price, joined into one
  zone confirmed when the second session completes; the zone passes through every state in order.
* A planted return from above is a held test; a planted session accepting below the zone invalidates it when the next
  session starts. Rotation inside the zone produces repeated tests and weakening, not invalidation.
* Causality: for prefixes ending at several bars, every zone, member, transition and decided test equals the full run
  restricted to events known by that bar; undecided tests are pending.
* OI rising in the zone confirms it and falling OI does not; imbalances outside the band or from unfinished footprint
  bars are ignored; a planted climax with fading volume is recorded as exhaustion; contracting sessions with rising
  zone volume are an accumulation pattern and flat rotation is not.
* Statistics add up and every B.01.4 component assessed in B.51 is reported by the engine under the same id.

## Limits

* Approximate profiles; true volume at price needs trade data (B.34).
* The tracker sees only the loaded bars; zones before the first loaded bar are unknown.
* Imbalance evidence needs a trades file; OI evidence is end-of-day and daily only.
