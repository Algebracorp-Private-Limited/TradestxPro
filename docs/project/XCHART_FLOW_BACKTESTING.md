# Order-flow and liquidity backtesting (B.48)

B.48 adds two backtests. Neither is a second backtesting engine.

- **Order-flow backtest.** Footprint → Strategies → *Backtest detail*. It tests the B.47 order-flow strategies:
  - **Trades:** every trade comes from the B.19 engine through the B.47 runner.
  - **Statistics:** the B.22 tester supplies the excursions, hit rates, streaks, walk-forward and CSCV.
  - **Added in B.48:** a per-session breakdown and cost sensitivity.

  Code: `lib/xchart-pro/strategy/flow-backtest.ts`, version `xflow-backtest-1`.
- **Liquidity event study.** DOM → Order book → *What the mid did after each event*. It asks what the mid price did
  after each kind of B.41 order-book event in a depth recording, compared with what it did after every snapshot.

  Code: `lib/xchart-pro/liquidity/liquidity-backtest.ts`, version `xliquidity-backtest-1`.

Both run in the browser on data the user loads or records. Nothing is uploaded.

## 1. Order-flow backtest

**Input.** The same footprint and settings as the Strategies view: strategy, cost per side, slippage, and the
approximation opt-in.

A footprint built from quote snapshots is refused unless the user opts in. With the opt-in, every result is labelled
approximate.

**Report.** The B.22 `testReport`, computed on the final footprint bars:
- maximum favourable and adverse excursion;
- target-hit and stop-hit rates with Wilson intervals;
- streaks, drawdown, and a warning below 30 trades.

**By session.** One row per IST trading day:
- bars and trades (by entry day), wins and compounded net return;
- **known side**: the share of the day's volume with a buy or sell side.

Volume with an unknown side is excluded from delta. A day with a low known-side share is highlighted, so a result
carried by poorly classified data is visible.

**Cost sensitivity.** The same run at 0, 0.01, 0.03, 0.05 and 0.1 % per side. Net return cannot rise with cost; a
test checks this.

**Break-even cost per side** = average gross return per trade ÷ 2. Slippage is already in the gross figure. At
that cost, the average net trade is zero. A value at or below zero means the trades lose before any cost.

**Walk-forward check.** On demand. A bounded grid over the first two parameters, at 75 %, 100 % and 125 % of their
defaults within their bounds (at most 9 combinations). The analysis is the B.22 `analyseCombos`:
- anchored walk-forward over 4 blocks: parameters are chosen on the earlier blocks and judged on the next block;
- CSCV PBO over 6 blocks.

The grid runs on the footprint bars with order-flow data declared, so the operands are available. PBO is a
frequency over the splits of this sample, not a probability of future loss.

## 2. Liquidity event study

**Events.** These are B.41's own outputs, unchanged. Each is placed at the snapshot where it became known:

| Group | Event time |
|---|---|
| Touch changes at the best bid and ask (added, improved, reduced or cleared, with or without trading seen) | The snapshot that showed the change |
| Large level withdrawn before price reached it (per side) | `removedAt` |
| Refill episode at the best price (per side) | `knownAt`: when its conditions were first met |
| Book imbalance bucket: ≤ −0.6, −0.6 to −0.2, −0.2 to 0.2, 0.2 to 0.6, ≥ 0.6 | Each snapshot |
| Baseline: every snapshot | Each snapshot |

The imbalance buckets use **fixed** thresholds. Quantiles of the sample would use later data.

**Forward values.** For horizon H (5, 15 or 60 s), the study reads the first snapshot at or after t + H. That
snapshot must be in the same unbroken segment: no gap over `maxGapS` (30 s by default), and no more than H + `maxGapS`
after the event.

Nothing is read across a gap. One-sided snapshots also break a segment.

**Per group and horizon:**
- mid change in basis points: mean, median, share up with a 95 % Wilson interval, and share down;
- **vs all**: the mean minus the baseline mean at the same horizon;
- **crossed long** buys at the ask and sells at the later bid; **crossed short** sells at the bid and buys back at
  the later ask. Together they show whether a move covered the spread.

**De-clustering.** Within a group, an event closer than H to the last one used is skipped. Overlapping windows are
therefore not counted twice. The Wilson intervals still assume independent events, which nearby events may not be.

Groups with fewer than 20 usable events are greyed and marked "few".

**What it does not show:**
- Snapshots show net changes in displayed size. Fills, cancellations and new orders between snapshots are not seen
  separately.
- Crossed figures assume the displayed touch was available to fill. Fees and impact are not included.
- The results are observed frequencies in this recording. They are not probabilities or forecasts, and they do not
  identify who traded.

## 3. Validation

`tests/xchart-pro-flow-backtesting.test.ts` (5 tests) runs on synthetic fixtures. These are not market measurements.
- **Same trades:** for every order-flow strategy, the backtest report holds exactly the runner's trades.
- **Per-session rows:** sessions sum to the trades and final bars. A session with half its sides unknown shows a
  low known-side share.
- **Costs:** net return does not rise with cost, and the average net trade at the break-even cost is zero.
- **Walk-forward:** the default grid stays inside the parameter bounds and has 2–9 combinations, with every
  combination available. Out-of-sample folds come after the first block, and PBO lies in 0–100.
- **Approximation:** refused without the opt-in, and labelled with it.
- **Liquidity study, hand-built book:** exact forward mid, crossed long and crossed short values, the baseline, and
  the excess over the baseline.
- **Gaps and clustering:** no value across a gap, and events closer than the horizon are skipped.
- **Causality:** for every group, including withdrawals and refills, each sample from a prefix of a 600-snapshot
  recording is identical in the full recording.

## 4. Counting

No count changes. This follows B.22 (tester) and B.41 (order-book studies): backtests analyse existing strategies
and events and add no indicator, strategy, detector or drawing tool.

## 5. Limits

- No live trade or depth feed is connected. Inputs are files the user loads, or depth the DOM panel captures while
  it is open.
- There is no event-level order-book replay: the provider sends snapshots, not incremental order events.
- The liquidity study measures mid moves after events. It is not a strategy with stops and targets, and none of its
  figures is a claim of edge.
