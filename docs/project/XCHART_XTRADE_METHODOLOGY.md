# XChart PRO — Advanced XTrade classification (B.59)

XTrade classification is an **original TradestXPro methodology**. It does not reproduce, and is not claimed to
reproduce, any third-party study. The only public detail of the competitor's feature is its data source
(market-by-order), and that source is not available here (`XCHART_DEEPCHARTS_AUDIT.md`, entry 11).

**Every classification describes a trade, not a trader.**
* Size and aggressiveness do not identify who traded.
* Aggregated fills are not claimed to be one order.
* Nothing here is a forecast or a probability.

**Code:**
* `lib/xchart-pro/flow/xtrade.ts` (engine);
* `components/chart/pro/tape-panel.tsx`, `ClassifyView` (UI).

**Tests:** `tests/xchart-pro-xtrade.test.ts`.

**Where to open it:** **Advanced Studies → XTrade Intelligence** opens Time and Sales in its **Classify** mode.

## Data

* **Identified trades only.** These come from a trades CSV the user loads (B.37 import; the side comes from the file
  or from the tick rule).
  * The file is read in the browser and is not uploaded.
  * There is no live trade feed: Dhan does not publish individual trades (data capability class N).
  * A broker or vendor line that supplies trades (for example a licensed tick feed) can feed the same engine once
    connected.
* **Snapshot intervals are refused.** B.33 recordings give changes in cumulative volume, which are not trades. The
  classifier returns an unavailable state for them and never estimates trades from bars or snapshots.
* **Prints** are the B.38 prints: single trades, or same-side fills aggregated within a window (same moment,
  ≤ 100 ms or ≤ 1 s).

## Per-print classification

| Dimension | Rule |
|---|---|
| Size tier | Thresholds are the nearest-rank p50, p90 and p99 of the **previous** 500 prints' sizes (at least 100 needed, else "warm-up"). Tiers: small < p50 ≤ medium < p90 ≤ large < p99 ≤ very large. |
| Side | Buy or sell aggressor from the tape; unknown stays unknown. |
| Tick | Price against the previous print: up, down or same. |
| Multi-price | An aggregated print whose fills span more than one price. |
| Burst | At least 3 large or very large prints, this one included, within the previous 10 s. |
| Post-trade move | The last price at or before t1 + horizon (10 s, 30 s, 1 min or 5 min), against the print price, in basis points, signed by side (buy +, sell −). The move is known only once a print at or after t1 + horizon exists; until then the print is **pending**. |
| Outcome | Signed move ≥ the material move (1, 2, 5 or 10 bp): followed through; ≤ −material move: reversed; otherwise no material move. Unknown-side prints only record "moved, side unknown" and are never scored. |

The tier, tick and burst use only the print and earlier prints. The outcome uses later prints by definition, and it
is shown only after its horizon has passed in the data.

## Tables

The tables are grouped by tier × side. Each cell shows:
* prints;
* volume;
* the followed-through share, with a Wilson 95% interval;
* reversals;
* the median signed move.

Cells with fewer than 10 scored prints are hidden.

The baseline is the same set of figures for all classified prints with a known side.

Also reported:
* bursts;
* multi-price prints;
* pending prints;
* the arrival rate of large prints per active minute;
* recording gaps (more than 300 s between prints), which are listed and excluded from the arrival rate.

## Validation

`tests/xchart-pro-xtrade.test.ts` covers the following.

* **Past-only thresholds.**
  * The first 100 prints are warm-up.
  * The p50 and p90 thresholds at a print equal the nearest-rank quantiles of the previous 500 sizes.
  * Planted 5,000-lot prints are very large.
* **Planted rule recovered.** Big buys followed by an up-drift, and big sells followed by the same up-drift: buys
  follow through and sells reverse, each in at least 90% of cases. The lower bound of the buys' confidence interval
  is above the baseline. The last prints are pending.
* **Prefix causality.** Tier, burst and clustering are identical on prefixes, and so is every outcome that is
  complete within the prefix.
* **Other checks.**
  * Bursts and multi-price prints are detected.
  * The unknown-side outcome label is used.
  * A 20-minute gap is listed and excluded from active minutes.
  * Snapshot intervals, too few prints and out-of-order prints are refused.
* **Wording and wiring.**
  * The engine and UI contain no participant-identity wording, and state that size does not identify who traded.
  * The menu entry is active and opens Classify.

The audit entry stays **blocked-data**: no market-by-order or trade feed is found, so there is no live equivalent.
B.59 is listed under its paths and packages.

## Limits

* **Tick-rule sides are inferred.** With no side column, the side comes from the tick rule, so tables built on those
  sides inherit its errors.
* **Post-trade moves are not causal.** They show what happened after a trade; they do not show that the trade caused
  it. Spreads, other trades and news share the same window.
* **Tiers are relative to the instrument's recent prints.** "Very large" in one instrument is not comparable to
  another.
* **Aggregation windows are a display choice.** They do not reconstruct orders. Without market-by-order data,
  iceberg orders, order IDs and participant types are unknown.
