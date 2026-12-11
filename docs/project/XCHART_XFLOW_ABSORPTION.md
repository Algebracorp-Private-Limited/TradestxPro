# XChart PRO — XFlow absorption, exhaustion and imbalance (B.36)

Status: the engine and the panel view are implemented and tested. **No live trade data exists in the app.** The
events are built from a file the user loads into their own browser, the same way as the B.34 footprint and the
B.35 delta.

The Order Flow menu and its "Absorption, exhaustion and imbalance" item stay planned, because the provider (Dhan)
publishes no individual trades. See `XCHART_DATA_CAPABILITY_ASSESSMENT.md`.

The engine is `lib/xchart-pro/flow/absorption.ts` (`flowEvents`, version `xflow-events-1`). It reads B.34
footprint bars only. Its rules are original and transparent, built on public order-flow concepts. They do not
reproduce any vendor's proprietary algorithm.

## 1. What the events are (and are not)

Each event describes what a bar contains.
- It is **not** a trade signal, a probability or a confidence score.
- It does **not** identify who traded. Nothing here says "institutional".
- Each event carries the measured value its threshold was applied to (`measure`), so a reader can check the rule.

## 2. Rules

Terms used below:
- **row**: one footprint price row.
- **mean row volume**: bar volume ÷ the number of rows in the bar.
- **bid / ask**: sell-aggressor / buy-aggressor volume, as in B.34.

| Event | Rule (defaults) | Context |
| --- | --- | --- |
| Absorption at an extreme | In the bottom (top) 2 rows, a row's bid (ask) is ≥ 2.5 × mean row volume and ≥ the minimum volume. The bar also closes ≥ 2 rows away from that low (high) | Low: selling absorbed (bullish context). High: buying absorbed (bearish context) |
| Effort without result | \|delta\| ≥ 2 × the median \|delta\| of the previous 20 bars (at least 5 needed), and the bar body moves ≤ 1 row | Positive delta: buying absorbed (bearish). Negative delta: selling absorbed (bullish) |
| Exhaustion | In a bar of ≥ 3 rows, the total volume at the high (low) row is ≤ 10% of mean row volume | High: trade thinned out at the top (bearish). Low: at the bottom (bullish) |
| Unfinished auction | Both bid and ask traded at the high (low) row. `revisitedAt` is set when a later bar trades beyond it | Descriptive. Nothing is claimed about how likely a revisit is |
| Imbalance zone | Each B.34 stacked imbalance (≥ 3 diagonal imbalances in a row, by default) becomes a zone. `testedAt` is set when a later bar's range overlaps it | Buy zone or sell zone |

Every threshold is an option. The panel exposes two of them:
- the absorption multiple: 2, 2.5, 3, 4 or 5 × the mean row volume;
- the exhaustion share: 5%, 10%, 20% or 30%.

## 3. Causality

An event for bar *i* uses bars 0…*i* only.

`revisitedAt` (unfinished auctions) and `testedAt` (zones) are status fields. They are filled in by later bars and
are never read back into any event.

The test suite checks four things:
- on prefixes of a seeded series, the events for earlier bars are identical;
- the zones for earlier bars are identical;
- each status index is earlier than the prefix length;
- events on a bar that is still forming are marked `provisional`.

## 4. Approximate input

A B.33 recording gives an approximate footprint. In it, each interval's volume is placed on one side at its last
price. On that basis:
- every event note is prefixed "Approximate:";
- the series label is prefixed "Approximate order-flow events:";
- the panel shows the "Approximation" badge.

The rules are unchanged on approximate input. Read the results with care: one-sided intervals inflate "absorption"
and hide two-sided trade.

## 5. Where it is in the app

The quick-toolbar **Absorption** and **Imbalance** buttons open the footprint panel in the **Absorption** view. The
view shows:
- the bid × ask grid, with one empty row above and below for marks;
- absorption rows outlined, in green at a low and red at a high;
- effort-without-result bars in a dashed outline;
- "exhaust" and "unfinished" marks beside the extreme;
- imbalance zones extended to the right. A zone is solid until a later bar trades into it, then dashed up to that
  bar;
- a summary line and a list of the latest 200 events.

These stay planned:
- the Order Flow menu, its absorption item and the right-panel / bottom Order Flow sections;
- the Order Flow Patterns section;
- the order-flow layout preset.

B.50 (live integration) will move them out of planned once a live trade source exists.

## 6. Validation

`tests/xchart-pro-absorption.test.ts` has 7 tests on synthetic trades with hand-computed values. They cover:
- absorption at an extreme, including its threshold and close-away rule;
- exhaustion and an unfinished auction, with its revisit;
- effort without result, including the minimum of five prior bars;
- an imbalance zone and the bar that tests it;
- prefix causality on a 3,000-trade seeded series;
- approximation labelling, option validation and empty input;
- workspace wiring and static checks (no network, storage or `eval` in the panel).

Performance is from a synthetic run of `npm run bench:microstructure` in the build container. `flowEvents` takes
about 7 ms for 375 one-minute bars (225,000 trades). This is not a production measurement.

## 7. Not done

- **Live events.** They need trade-level data that the provider does not offer, or a licensed source.
- **Order-book absorption.** Resting liquidity that refills while it is hit needs market depth: B.39–B.40; B.41 reports refill episodes at the best price from depth and quote snapshots.
- **Events drawn on the main chart, and alerts:** B.50.
- **XReversal Intelligence** (combining these with failed breakouts, OI and candles), and the efficiency studies.
