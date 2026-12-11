# XChart PRO — XFlow footprint engine (B.34)

Status: engine and panel implemented and tested. **No live trade data exists in the app**; the footprint is built
from a file the user loads into their own browser. The Order Flow menu stays "planned" because the provider (Dhan)
publishes no individual trades (see `XCHART_DATA_CAPABILITY_ASSESSMENT.md`, `XCHART_MICROSTRUCTURE_ARCHITECTURE.md`).

## 1. What a footprint shows

For each time bar and each price row: volume traded at the bid (sell-initiated), at the ask (buy-initiated) and
with an unknown side; their difference (delta); the row with most volume (point of control); and imbalances.

## 2. Two inputs, never mixed

| Input | Function | Basis | Label shown |
|---|---|---|---|
| Identified trades (`TradeEvent`, observed, with trade id) | `footprintFromTrades` | `classified-trades` | "Trades" + "Footprint from trades in a file you supplied — not verified by TradestXPro" when the file came from the user |
| B.33 snapshot intervals (`InferredFlow`, approximated) | `footprintFromIntervals` | `snapshot-approximation` | "Approximation" + "each interval's volume sits at its last price on one side" |

The two functions accept different types, and each rejects the other's objects at run time too (tested). A
footprint never contains both. The panel shows the basis badge, the label and the share of volume by side method
(`exchange-flag`, `file-supplied`, `tick-rule`, `snapshot-price-move`, `snapshot-none`, …).

## 3. Definitions

- **Rows.** Row size = tick × row ticks. A price belongs to the row whose lower edge is
  `floor(price / rowSize + 1e-9) × rowSize` (the epsilon keeps binary floats such as 100.1 on their own row).
- **Bars.** Anchored to the NSE session open (09:15 IST) of the trade's local day: `t0 = open + ⌊(t − open)/tf⌋ × tf`,
  so 75-minute bars start 09:15, 10:30, …; prints before the open fall in earlier bars.
- **Bid / ask / unknown.** Sell-aggressor volume is "bid", buy-aggressor volume is "ask". Unknown-side volume is a
  separate column and is excluded from delta and from the delta-% denominator; it is never split.
- **Delta** = ask − bid per row and per bar. **Delta %** = delta / (bid + ask). **Min/max delta** = extremes of the
  running delta inside the bar, in time order.
- **Point of control.** Highest-volume row; ties go to the row nearest the bar close, then the lower price.
- **Diagonal imbalance** (ratio *r*, default 300 %): buy imbalance at row *p* when ask(*p*) ≥ *r* × bid(*p* − 1 row);
  sell imbalance at *p* when bid(*p*) ≥ *r* × ask(*p* + 1 row). If the compared row has no volume, the cell counts
  as dominant once it reaches the minimum-volume setting.
- **Stacked imbalance.** At least *n* (default 3) adjacent rows on the row grid with the same imbalance; a row with
  no trades breaks the run.

## 4. Causality

`FootprintBuilder` folds events in time order. Out-of-order events are rejected, not re-sorted. A bar is marked
`final` only when an event at or after its end arrives, or `finish(now)` is called with `now ≥ t1`. Tests check
that completed bars are identical whether the input stops early or continues (prefix invariance). The forming bar
is drawn with a "•" next to its time.

## 5. Files the panel accepts

- **Trades CSV**: header with `time`, `price`, `qty`, `trade_id` (aliases accepted) and optional `side`
  (B/S, buy/sell, 1/−1). Times: epoch seconds or ms, or ISO; no zone ⇒ IST. Rows without a trade id, duplicate ids,
  invalid values, unrecognised sides and out-of-order rows are rejected and counted. A side column is used as given
  and marked `file-supplied` (a new `TradeEvent.sideMethod` value, so it is never confused with an exchange flag);
  without one, the tick rule is applied. Provenance entitlement is the new value `user-file`.
- **TradestXPro recording** (`txp-microstructure-v1`, B.33): only quote lines are used, through
  `inferFlowFromSnapshots`, so the result is always the approximate footprint. A header without the
  `redistribution: "not-permitted"` restriction is refused.

Limits: 50 MB per file, 2 million rows; the panel draws the last 120 bars and at most 600 rows (larger row size
otherwise). The file is read with `File.text()` in the browser; there is no upload route, no storage and no network
call (static test). "Download CSV" exports the computed cells with the basis and label in a comment header.

## 6. Where it is in the app

- Quick toolbar **Footprint** (volume view) and **Bid/Ask** (bid × ask view).
- The Order Flow menu and all its items remain planned (no live trade data); its Footprint item points to the quick toolbar.
- Layout preset **Footprint**.
- Delta and CVD views from the same file: B.35 (`XCHART_XFLOW_DELTA.md`). Absorption, exhaustion and imbalance zones: B.36 (`XCHART_XFLOW_ABSORPTION.md`). Time and Sales: B.37 (`XCHART_XTAPE.md`). Big Trades (B.38) remains planned.

## 7. Validation

`tests/xchart-pro-footprint.test.ts` (12 tests, synthetic data with hand-computed values): options and row grid,
session anchoring (including 75-minute bars), bid/ask/unknown/delta/POC/running delta, diagonal and stacked
imbalances on a textbook ladder (including grid gaps and minimum volume), prefix invariance and out-of-order
rejection, rejection of approximations in the true path and of trades in the approximate path, histogram-cell
primitives with valid provenance, recording import, CSV import (aliases, zones, rejections, side handling),
workspace wiring, and static checks (no network, storage or `eval`; no route imports the engine).

Performance (synthetic, `npm run bench:microstructure`, build container): incremental push ≈ 2.9 M trades/s;
225,000 trades → 375 one-minute bars in ≈ 107 ms. Not a production measurement.

## 8. Not done

- No live footprint: needs trade-level data the provider does not offer, or a licensed source.
- Footprint drawn on the main chart and the "Footprint range" drawing tool: B.50 (microstructure integration).
- Value area per bar, volume clusters and alerts: later packages.
