# XChart PRO — XPattern Builder (B.60)

The XPattern Builder lets a user describe a bar pattern as rules and mark where the pattern occurred on the chart.
It is an **original TradestXPro design**: the competitor publishes no rule language or method
(`XCHART_DEEPCHARTS_AUDIT.md`, entry 13), and nothing here claims to reproduce one.

**A pattern is data, never code.**
* It is JSON checked key by key against a fixed contract: unknown keys, kinds and out-of-range values are refused,
  and the JSON is capped at 8 KB.
* It is run by one fixed evaluator. No user or AI text is evaluated or executed.

**Code:**
* `lib/xchart-pro/patterns/xpattern.ts` (contract, validator, evaluator, descriptions, starting points);
* `components/chart/pro/pattern-builder.tsx` (dialog, browser store, chart markers).

**Tests:** `tests/xchart-pro-xpattern.test.ts`.

**Where to open it:**
* **Patterns → XPattern Builder**;
* **Pattern categories → Custom Patterns / XPattern Builder**;
* the **Pattern Builder** bottom tab.

## Contract

```
{ id: "p-…", name, version: 1, bars: 1…8, bias: bullish | bearish | neutral, description?, conditions: [1…20] }
```

Bar 0 is the bar being tested; bar k is k bars earlier, within the window. All conditions must hold.

| Kind | Rule |
|---|---|
| `compare` | A(bar a, measure) op [factor ×] B(bar b, measure) [+ atrOffset × ATR(14) at bar 0], or A op a constant. Measures: open, high, low, close, volume, body, range, upperWick, lowerWick, mid. Ops: >, ≥, <, ≤. Factor 0…100; ATR offset −10…10. |
| `direction` | Bar k is up (close > open), down, or a doji (body ≤ dojiPct × range; default 10%, at most 50%). |
| `volume` | Volume of bar k ≥ or ≤ factor × the average volume of the `length` bars before bar k (2…200). |
| `trend` | Close of bar 0 above or below SMA(length) at bar 0 (2…400). |
| `swing` | Bar k is a swing high or low with `strength` bars (1…3) on each side. Both sides must lie inside the window, so k ≥ strength and k + strength ≤ bars − 1. A swing is therefore only ever confirmed by bars at or before bar 0. |
| `oi` | OI rose or fell on bar k (needs aligned futures OI from XInterest on a daily F&O chart). |

Ids start with `p-`, so they never shadow library detectors. User patterns are not detectors and are **not
counted**: the candlestick and chart-pattern detector counts are unchanged.

The three starting points are editable presets, not counted detectors:
* an inside bar in an uptrend;
* a wide up bar on high volume;
* a swing low above an earlier low.

## Evaluation

* **Completed bars only.** The pattern runs on the chart's completed bars.
* **Matches use only past and present bars.** A match at bar i uses bars ≤ i: the window, the volume average before
  bar k, SMA and ATR up to bar 0. Bars without enough history are counted as warm-up.
* **Missing inputs.** A pattern that uses volume on a series without volume, or OI without an OI series, returns an
  unavailable state with the reason.
* **Chart display.** Matches are drawn as ◆ markers (bullish below the bar, bearish above). A small strip shows the
  pattern name and the match count, with Edit and Hide.

## Storage

* **Browser storage.** Saved patterns live in this browser's storage, up to 50. Each one is validated again when it is
  read.
* **Moving patterns.** Export and import use the same JSON. Imports are validated before they are opened.
* **No server storage.** This package adds no server store and no database migration.

## Validation

`tests/xchart-pro-xpattern.test.ts` covers the following.

* **Reference match.** The evaluator equals a hand-written inside-bar reference.
* **Causality.** For every starting point, results on a prefix equal the full-series results. Editing a later bar
  changes no earlier match.
* **Each condition kind.** Every kind matches exactly the planted bar: volume, compare with a factor, swing,
  direction, constant comparison, trend with an ATR offset, and OI. Missing OI or volume gives an unavailable state.
* **Strict data.**
  * Unknown keys (such as a `script` field), unknown kinds, bars outside the window, swings that would need later
    bars, oversized JSON and non-`p-` ids are all rejected.
  * The module contains no `eval` or `new Function`.
* **Menus and counts.**
  * The four menu entries are active and open the builder.
  * The detector counts in the register are unchanged.

The audit entry 13 equivalent now opens the builder. It stays **partial** until automatic pattern backtesting (B.61).

## Limits

* **Description, not prediction.** Matches describe past bars only; they carry no statistics about what followed.
  Forward returns, MFE/MAE, target and stop hit rates, walk-forward and out-of-sample checks are B.61.
* **Rules are conjunctive.** There is no OR or NOT. A pattern with alternatives needs separate patterns.
* **Single series.** There are no cross-instrument or multi-timeframe conditions.
* **Per-browser storage.** Saved patterns do not follow the user to another device unless exported.
