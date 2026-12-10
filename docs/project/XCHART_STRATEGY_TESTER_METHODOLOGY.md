# XChart PRO — Strategy Tester and Optimiser (B.22)

## 1. Scope and counts

An analysis layer over the B.19 strategy engine. It adds **no second backtesting engine**: every trade comes from
`runStrategy`, with the engine's fills, costs and slippage (`XCHART_STRATEGY_ENGINE_METHODOLOGY.md`). It works for
library strategies and no-code builder strategies alike, on the chart's completed bars, in the browser.

**Counts:** no change (the tester and optimiser are tools, not strategies or studies).

| Piece | File |
|---|---|
| Report, excursions, grid, walk-forward, CSCV | `lib/xchart-pro/strategy/tester.ts` |
| Shared indicator cache for repeated runs | `RunOptions.source` in `lib/xchart-pro/strategy/engine.ts` (optional; unchanged behaviour) |
| Tester dialog (Report, Optimise) | `components/chart/pro/strategy-tester.tsx` |
| Tests | `tests/xchart-pro-strategy-tester.test.ts` |

## 2. Report

- **Window:** optional from/to dates (IST). Trades are counted by entry date; indicators warm up on earlier bars.
- **Statistics:** the engine's `strategyStats` on the window (net return compounded after costs, drawdown, profit
  factor, win rate with a Wilson 95% interval, exposure, buy and hold), by side and by exit reason, monthly returns
  (IST, by exit), streaks, longest drawdown in trades, per-trade Sharpe (mean / SD of per-trade net returns, not annualised).
- **MFE / MAE:** best and worst open move per trade, in % of entry, from prices the position was exposed to: the entry
  bar from its open (the fill); bars in between in full; on the exit bar the whole bar for exits at the close (time,
  square-off, session end), only the open for exits at the open (signal, reverse), only the fill for stop and target
  exits. Edge ratio = average MFE / average |MAE|.
- **Target-hit / stop-hit frequency:** among trades that had a target (stop), the share that exited there, with a
  Wilson 95% interval and the sample size. Observed frequencies, not probabilities.
- Fewer than 30 trades raises a warning. Trades export to CSV.

## 3. Optimiser

- **Grid:** up to 400 combinations, each range inside the parameter's declared bounds; unranged parameters stay at
  their current values. Each combination runs once over all bars with one shared indicator cache (a test checks the
  trades equal separate runs). Typical speed: 100 combinations on 1,500 daily bars in about 0.3 s.
- **Objectives:** net return, net return / max drawdown (drawdown floored at 1%), profit factor, average trade. A
  combination needs a minimum number of trades to be ranked.
- **Anchored walk-forward:** the evaluable bars (after the slowest warm-up) are split into K contiguous blocks
  (default 5). For fold k the best combination is chosen on trades entered in blocks 0..k−1 only, and only its trades
  entered in block k are kept. The concatenated fold results are the out-of-sample figure shown first. A test scrambles
  the last block and checks earlier folds' choices and results do not change.
- **Overfitting (CSCV / PBO)**, after Bailey, Borwein, López de Prado and Zhu (2014): 8 blocks, all 70 half/half
  splits; performance per block is the sum of log(1 + net return) of trades entered in it. PBO is the share of splits in
  which the in-sample best combination ranks in the bottom half out of sample. It is a frequency over splits of this
  sample, not a probability of future loss. Tests: a combination that dominates every block gives 0%; pure noise gives
  a high value.
- **Sensitivity:** median score per value of each ranged parameter, and the median score of the best combination's
  grid neighbours (a lone spike with weak neighbours suggests fragility).
- Every result states how many combinations were tried; the full-sample best is in-sample and biased upward.
- "Apply" sets the chosen values as the chart's parameters; nothing is saved or traded.

## 4. Biases addressed and not addressed

| Bias | Treatment |
|---|---|
| Look-ahead | Engine is causal (tested in B.19/B.20); walk-forward chooses only on earlier blocks (tested) |
| Unrealistic fills | Engine fill rules, costs 0.03% and slippage 0.02% per side; stop-first when a bar hits both |
| Overfitting | Walk-forward OOS result shown first; PBO; neighbour and sensitivity views; combination count disclosed |
| Survivorship | Not addressed: tests run on the one instrument on the chart |
| Data quality | Uses the chart's bars as loaded; the forming bar is excluded |

## 5. Limitations

- Single instrument, single timeframe, one position at a time, full allocation (engine scope).
- Grid search only (no random or Bayesian search); at most 400 combinations.
- Walk-forward is anchored (expanding), not rolling; no purging or embargo between blocks beyond assigning trades by
  entry bar (a trade entered near a block end may exit in the next block).
- CSCV uses log returns per block rather than per-block Sharpe ratios.
- Regime-dependent performance and portfolio tests are later packages.
