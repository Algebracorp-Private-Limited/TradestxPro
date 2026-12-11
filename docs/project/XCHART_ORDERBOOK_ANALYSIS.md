# XLiquidity order-book analysis, iceberg and stop-run review (B.41)

Status: implemented for what the available data can support; queue analysis and true iceberg detection are blocked
by data (no market-by-order feed). Read-only throughout; no order entry, no live trading.

## 1. What data there is

| Source | What it contains | What it does not contain |
|---|---|---|
| Depth snapshots (B.39 live from the user's broker, B.40 browser capture, B.33 recordings) | Price, displayed quantity and order count for the top 5 (or 20) levels, every few seconds | Individual orders, order ids, queue position, the events between two snapshots |
| Quote snapshots in a recording | Last traded price, cumulative volume | Individual trades, aggressor side |
| OHLCV bars | Bar extremes, close, volume | Any order-book information |

There is no market-by-order (order-level) feed from any verified provider, so the following are **not implemented**:

- **Queue position / queue analysis.** Needs order ids and the exchange's priority rules. Aggregated levels cannot be
  turned into a queue estimate honestly.
- **True iceberg detection.** Needs order-level events (hidden-quantity refreshes carry the same order id).
- **Historical order-book replay of events.** Snapshots can be replayed (the B.39 ladder slider), events cannot.

These stay planned (B.50, Liquidity → "Queue position and order-level iceberg detection").

## 2. Order-book analysis (`lib/xchart-pro/liquidity/orderbook.ts`)

`analyzeOrderBook(depthSnapshots, quoteSnapshots?, options)` for one instrument. Snapshots out of receipt order, from
another instrument or without a receipt time are rejected and counted. Snapshots further apart than `maxGapS`
(30 s) are not compared: nothing is inferred across a gap.

### 2.1 Series

Spread, imbalance (displayed bid vs ask size over the snapshot's levels), mid and microprice per snapshot, from the
B.33 `bookMetrics`. Resting liquidity only.

### 2.2 Touch changes

For the previous snapshot's best bid and best ask, what was there in the next snapshot:

| Kind | Rule |
|---|---|
| added | same best price, more displayed size |
| reduced-with-trading | same best price, less size, and a last traded price at that level was seen in a quote snapshot during the interval |
| reduced-without-trading | as above but traded volume is known and no trade at that level was seen |
| reduced | less size, no quote data |
| cleared-with-trading / -without-trading / cleared | the best price left the book (price moved through it); same trade test |
| improved | a better price appeared in front of it |

"Trade seen" uses quote snapshots: one or more trades happened in the interval (cumulative volume rose) and a last
traded price at the level appeared. It does **not** mean the reduction was a fill: the net change can be fills,
cancellations, modifications and new orders together. "Without trading" is consistent with cancellation or
modification but is not proof of either (a trade could happen and be overwritten between two quote snapshots).

### 2.3 Large levels withdrawn before price reached them

A level qualifies as large when its size is at least `largeK` (default 3, user-selectable 2/3/5/10) × the median
displayed level size of that snapshot, and it is not at the best price. It is reported when it leaves the displayed
book, or its displayed size falls to a quarter of its peak or less, while:

- price never reached it (it never became the best price, the opposite side never crossed it, no trade was seen at it);
- it did not merely fall outside the visible window (a full snapshot whose deepest level is in front of it).

Reported: price, peak size, size left afterwards, multiple of the median, how long it was shown, distance from the best price. **Intent is
not observable; this is not evidence of spoofing.** Large orders are withdrawn for many legitimate reasons.

### 2.4 Refill episodes (iceberg inference, labelled)

An episode is a run of snapshots with the same best price on one side. It is reported when both hold:

1. the displayed size came back after a reduction at least `minRefills` (2) times, and
2. volume traded at that price is at least `refillRatio` (2) × the largest size ever displayed there.

Traded volume is attributed conservatively: an interval's volume counts only when **every** last traded price seen in
it was the episode price. The episode is reported at `knownAt`, the snapshot where both conditions were first met, so
it does not use later data.

Label: *consistent with hidden or replenished size, and equally with new orders joining the level*. Not an
identified iceberg order, and the ratio is a description, not a probability. Without quote data no episode is
reported (depth alone cannot show traded volume).

## 3. Stop-run sweeps (`lib/xchart-pro/liquidity/sweeps.ts`)

From OHLCV bars, any instrument. A high sweep: a bar trades above the highest high of the previous `lookback` (20)
bars and a close comes back below that level within `confirmBars` (2) bars; a low sweep mirrors it. Options:
lookback 10/20/50/100, minimum penetration 0/0.1/0.25/0.5 ATR (Wilder ATR 14 of the bar before the sweep).

- The level, ATR and relative volume (sweep-bar volume ÷ mean of the previous 20 bars) use bars before the sweep bar.
- The event is known at the confirmation bar; only completed bars are used on the chart.
- A close beyond the level that is not reversed in time is a breakout, not a sweep.
- One event per side until it is confirmed (no stacked duplicates).

**Stops are not observed.** The name describes where stop orders commonly rest; bars cannot show whether any were
there or were triggered.

Historical outcome, per event, once its window has closed (null before): within `outcomeBars` (10) bars after
confirmation, did price move one ATR back away from the level ("moved 1 ATR back") before trading beyond the sweep
extreme ("traded beyond the sweep")? A bar that does both is "both in one bar" (order inside a bar is unknown);
otherwise "neither". The strip shows these as counts of this chart's history, not probabilities.

## 4. Where it is in the app

- DOM panel → **Analysis** view (quick toolbar DOM or Liquidity button, then Analysis): live session capture (no
  trading data — only touch changes and withdrawals) or a recording file (with its quote snapshots).
- Patterns → **Liquidity Patterns (stop-run sweeps)**: markers ("Sweep H" / "Sweep L") at the confirmation bar, a
  dotted segment at the swept level, and a strip with settings and outcome counts.

## 5. Validation

`tests/xchart-pro-orderbook.test.ts` (6 tests):

- hand-built touch classification with and without quotes, interval volumes, gap and rejection handling;
- withdrawn walls vs walls price reached vs walls pushed out of the visible window; threshold parameter;
- a hand-computed refill episode (knownAt, refills, traded vs displayed), none without quotes, none when trades were at
  another price;
- prefix causality for touch changes, withdrawals, refill `knownAt` and sweeps (a prefix gives identical events up to
  its end; outcomes appear only once their window has closed inside the prefix);
- hand-built sweeps: level, extreme, penetration, ATR multiple, volume ratio, two-bar confirmation, breakout
  exclusion, penetration filter, outcome;
- app wiring.

Synthetic benchmark (`npm run bench:microstructure`, CPU only, not a production measurement): about 200 ms for 10,000
twenty-level snapshots with 10,000 quotes; about 90 ms for 100,000 bars.

## 6. Counts

No change to any counted category. The sweep study and the order-book analysis are liquidity studies in panels and
markers, in line with the B.36 order-flow events, which were not counted as detectors.
