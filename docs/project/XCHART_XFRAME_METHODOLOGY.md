# XChart PRO — XFrame Intelligence (B.52)

XFrame Intelligence is an **original TradestXPro methodology**. It does not reproduce, and is not claimed to reproduce,
any third-party study; no proprietary methodology is publicly available (`XCHART_STUDY_READINESS.md`, B.51).

It frames each period against the previous period's value area, then reports what happened historically after the
same kind of open. Nothing here is a forecast, a probability or evidence of who traded.

**Code:**
* `lib/xchart-pro/studies/xframe.ts` (engine);
* `components/chart/pro/use-chart-xframe.tsx` (chart layer and strip).

**Tests:** `tests/xchart-pro-xframe.test.ts`.

**Where to open it:** **Advanced Studies → XFrame Intelligence**, or the **XFrame** button on the quick toolbar.

## Data and periods

| Chart | Framed period | Higher frame |
|---|---|---|
| Intraday | IST session | week |
| Daily | week | month |

* Weekly and monthly charts are not supported.
* Profiles are the B.11 OHLCV approximation (each bar's volume spread over its range, 70% value area), built with
  `periodProfiles`. A period needs at least 5 bars to get a profile.
* Series without reliable volume return an explicit unavailable state.
* Only completed bars are used. The one exception is the developing period's first open, which is known at its first
  bar and is used for its scenario.

## Frame record (one per completed period *k* whose previous period *k−1* has a profile)

| Field | Rule |
|---|---|
| Value | POC, VAH and VAL of *k*, plus its high and low |
| Opening location | *k*'s first open against *k−1*: above range (> high), above value (> VAH), in value, below value (< VAL), below range (< low) |
| Acceptance / rejection | evaluated at *k−1*'s VAH and at its VAL (see below) |
| Value migration | *k*'s value area against *k−1*'s (B.23 `valueMigration`: higher, lower, overlapping, inside, outside, unchanged) |
| Multi-session | the open against the composite value of the previous 5 periods |
| Multi-timeframe | the open against the previous completed higher period's value; agreement with the primary frame is flagged |
| Volatility-adjusted levels | *k−1* VAH + 0.5 and 1 × ATR(14), and VAL − 0.5 and 1 × ATR(14), with ATR taken at the bar before *k*'s open |
| Outcome | return from open to close (%), range in ATR, and direction (flat if the absolute return is below 0.05%) |

**Acceptance and rejection** at each edge:
* *Accepted* means `acceptBars` consecutive closes beyond the edge (default 2). The bar is recorded.
* *Rejected* means price traded beyond the edge without being accepted and the period closed back inside *k−1*'s
  value.
* Otherwise the edge was *not reached*.

## Walk-forward statistics

* **State.** The state of a period is its opening location.
* **Outcome table.** For each frame, the table is built from **earlier** completed frames only. Each cell gives:
  * *n*;
  * the up share with a Wilson 95% interval;
  * the 10%, 50% and 90% return quantiles;
  * the median range in ATR.
* **Minimum sample.** Cells with fewer than `minSample` periods are hidden. The default is 8; the strip offers 5, 8,
  12 and 20.
* **Scoring.** Each frame that had a visible cell is scored out of sample:
  * whether the bias side (up share above or below 50%) happened;
  * whether its return fell inside the conditional 10–90% interval.
* **What the strip reports:**
  * the bias hit rate, next to the base rate of up periods;
  * the interval coverage, next to its nominal 80%;
  * bias persistence: how often the direction repeated from one period to the next, with a Wilson interval.
* **Scenario.** For the developing period, the cell matching its opening location is translated into prices from its
  open: 10%, 50% and 90%. It is a conditional historical distribution with its sample size, never a forecast. Below
  the minimum sample no distribution is shown.

## Chart

* Each of the last 40 periods is drawn over the previous period's value area, with the POC dashed.
* Acceptance and rejection are marked at the bar where they occurred.
* The developing period shows the previous value area and the violet 10/50/90% outcome levels.

## Validation

* **Profiles.** Frame values equal `volumeProfile` of each session's bars. Each frame's previous value equals the
  previous frame's value.
* **Rules.** Opening location and acceptance or rejection are tested on hand-made cases.
* **Planted rule.** Synthetic sessions follow a rule: an open above the previous VAH drifts up, any other open drifts
  down.
  * The tables recover the rule: up share 1 above value and 0 elsewhere.
  * Frames are scored only after 8 earlier frames in the same state.
  * Every scored bias matched.
* **Prefix causality.** Frames are identical whether or not later sessions exist. The developing scenario uses only
  completed frames.
* **States and wiring.** Unavailable states, the readiness components and the menu wiring are checked.

## Limits

* The study is not validated out of sample on real data. It counts as implemented, not validated
  (`validatedAdvancedStudies` stays 0).
* Value areas are approximate; on daily charts, weekly profiles are coarse.
* States are sparse. Many cells stay hidden until enough history accumulates.
* Only the last 400 periods are profiled, so very long histories are truncated from the start.
