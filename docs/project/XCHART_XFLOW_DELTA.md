# XChart PRO — XFlow delta and cumulative volume delta (B.35)

Status: engine and panel view implemented and tested. **No live trade data exists in the app**, so delta and CVD
are built from a file the user loads into their own browser, exactly like the B.34 footprint. The Order Flow menu
and its "Delta and cumulative volume delta" item stay planned. The provider (Dhan) publishes no individual trades;
see `XCHART_DATA_CAPABILITY_ASSESSMENT.md`.

Engine: `lib/xchart-pro/flow/delta.ts` (`deltaSeries`, version `xflow-delta-1`). It reads B.34 footprint bars and
adds nothing that is not in them.

## 1. Definitions

For each footprint bar:

| Field | Definition |
| --- | --- |
| buy / sell | Volume of buy-aggressor / sell-aggressor trades (the footprint's ask / bid totals) |
| unknown | Volume whose side could not be classified. It is **left out** of delta |
| delta | buy − sell |
| delta % | delta / (buy + sell); empty when buy + sell = 0 |
| unknown share | unknown / total bar volume |
| CVD open | CVD before the bar (0 at the start of a CVD segment) |
| CVD high / low | CVD open + the highest / lowest running delta reached inside the bar (from the trade sequence) |
| CVD close | CVD open + delta |
| coverage | known-side volume / all volume across the series, shown in the panel as "Known side" |

**Reset:** "Session reset" (the default) starts a new CVD segment on the first bar of each IST date.
"Continuous" carries CVD across days.

## 2. Inherited basis and labelling

- A trades file gives `classified-trades`. Each trade's side is file-supplied, comes from an exchange flag, or is
  inferred by tick rule. The panel shows the side-method mix.
- A B.33 recording gives `snapshot-approximation`. Its label is prefixed **"Approximate delta:"** and the panel
  shows an "Approximation" badge.
- The two bases are never combined. A change in cumulative volume between snapshots is not treated as an
  identified trade, and displayed order-book quantities are never used as executed volume.

## 3. Divergences (descriptive, not signals)

Divergences are observations about the data. They are not trade signals, probabilities or confidence scores.

- **Bar divergence:** the bar closes up with negative delta, or down with positive delta, and |delta %| is at
  least the threshold. The default threshold is 20%; it can be set from 0 to 100%. The panel marks it with a
  hollow circle above or below the candle.
- **CVD-high divergence (bearish):** the bar closes at a new closing high for the CVD segment, while CVD closes
  below its value at the previous closing high.
- **CVD-low divergence (bullish):** the mirror image of CVD-high, at a new closing low.

The panel marks CVD-high and CVD-low with a filled triangle on the CVD pane.

## 4. Causality

Every value for bar *i* uses bars 0…*i* only. The test suite checks this directly: the series computed on a prefix
must equal the same prefix of the series computed on all bars, divergences included. A bar that is still forming
(`final: false`) is drawn faded in the histogram, and its values can change as trades arrive.

## 5. Where it is in the app

- Quick toolbar **Delta** opens the footprint panel in the per-cell delta view.
- Quick toolbar **Cumulative Delta** opens the **CVD** view. It shows three panes:
  - price candles;
  - CVD candles;
  - a delta-per-bar histogram, with session boundaries, divergence markers and a time axis.
  
  The view also has controls for the reset mode and the bar-divergence threshold.
- The Order Flow menu, its delta/CVD item, the right panel's Order Flow, and the order-flow layout preset all
  remain planned. B.50 (live integration) covers them and the live chart overlay. Absorption, exhaustion and
  imbalance zones are in B.36 (`XCHART_XFLOW_ABSORPTION.md`).

## 6. Validation

`tests/xchart-pro-delta.test.ts` has 6 tests on synthetic trades with hand-computed values. They cover:
- delta, delta %, unknown share, CVD open/high/low/close and coverage;
- session versus continuous reset, including late-evening bars on the same IST date;
- each divergence kind and the threshold;
- prefix causality;
- approximation labelling;
- empty input;
- workspace wiring and static checks (no network, storage or `eval` in the panel).

Performance is from a synthetic run of `npm run bench:microstructure` in the build container: `deltaSeries` over
375 one-minute bars takes about 1.5 ms. This is not a production measurement.

## 7. Not done

- **Live delta and CVD.** They need trade-level data that the provider does not offer, or a licensed source.
- **CVD drawn as a sub-pane of the main chart.** This is part of B.50, microstructure integration.
- **XFlow Momentum** (rate of change of CVD) and **Big Trades** (B.38). Time and Sales is B.37
  (`XCHART_XTAPE.md`).
