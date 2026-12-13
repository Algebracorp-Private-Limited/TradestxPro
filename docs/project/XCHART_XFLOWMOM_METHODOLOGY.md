# XChart PRO — XFlow Momentum (B.56)

XFlow Momentum is an **original TradestXPro methodology**. It does not reproduce, and is not claimed to reproduce, any
third-party study; no proprietary methodology is publicly available (`XCHART_STUDY_READINESS.md`, B.51). It measures
how fast and how persistently aggressive flow arrives, what that flow moves, and when the momentum fades. Nothing here
is a forecast, a probability or evidence of who traded.

Code: `lib/xchart-pro/studies/xflowmom.ts` (engine), `components/chart/pro/flow-momentum-view.tsx` (view, inside the
B.34 Footprint panel). Tests: `tests/xchart-pro-xflowmom.test.ts`. Open it from **Advanced Studies → XFlow Momentum**,
which opens the Footprint panel on its **Momentum** view.

## Data

| Basis | Source | Label |
|---|---|---|
| `classified-trades` | A loaded trades file (B.34), or a broker or vendor trade feed once one is connected | Identified trades; aggressor sides as given or classified; unknown sides excluded from delta |
| `snapshot-approximation` | A B.33 quote recording, turned into intervals by `inferFlowFromSnapshots` | **APPROXIMATE**: volume, side and price inside each interval were inferred, not observed trade by trade |

* Only records whose provenance nature is `observed` are used (as in the footprint).
* Changes in cumulative volume between quote packets are never treated as identified trades, and a WebSocket quote
  update is never assumed to be every executed trade.
* A depth recording adds spread and withdrawal context. Displayed quantities are resting liquidity, not executed
  volume.
* There is no live trade feed in the system today. Without a trades file or a recording the view is not shown, and
  nothing is estimated from bars.

## Windows (causal)

Events are bucketed into fixed windows of `windowS` seconds (default 10 s; 5/10/30/60 in the view), aligned to UTC. A
window is **final** once a later event exists or `now` has passed its end. Only final windows produce states, and every
value at window *k* uses windows ≤ *k* only. A prefix test checks that results on a truncated input match the full
run.

Per window:

| Metric | Definition |
|---|---|
| Arrival rate | events per second |
| Aggressive buy / sell | volume with buyer- / seller-initiated side |
| Delta, CVD | buy − sell; cumulative delta reset each IST session |
| Delta velocity | delta per second (first difference of CVD per unit time) |
| Delta acceleration | change in velocity per second |
| Price change, realised volatility | close − previous close; √Σ log-returns² of event prices, in basis points |
| Persistence | signed run of same-sign delta, and the share of the last `lookback` (30) window pairs with the same sign |
| Price impact | zero-intercept least-squares slope of price change on delta over the last `lookback` windows |
| Velocity z | velocity against the mean and standard deviation of the previous `lookback` windows (at least 10) |
| Spread expansion | with depth: spread above `spreadMult` (2) × the median of the previous 30 snapshots |
| Withdrawals | with depth: bid and ask levels removed without trading (B.33 `analyzeOrderBook`) within the window |

## Momentum episodes

* **Start**: abs(velocity z) ≥ `zStart` (default 2) and price moved in the direction of the flow in that window.
* **End**, the first of:
  * *reversal*: after at least `minRun` (2) windows, a window whose delta has the opposite sign with abs(z) ≥ 1;
  * *faded*: `fadeWindows` (3) consecutive windows with abs(z) < `zEnd` (0.5);
  * *expired*: no new price extreme in the episode's direction for `maxWindows` (6) windows (time-based invalidation);
  * *open*: still running at the last final window.
* Each episode records peak z, total delta, its extreme, and whether spread expansion or withdrawals on the opposing
  side supported it.
* **Outcome** after `horizon` (6) windows: continued, reversed or flat in the episode's direction, or pending.
* **Baseline**: every other final window with non-zero delta, scored in the direction of its own delta over the same
  horizon. Shares come with Wilson 95% intervals. They are observed frequencies on the loaded data, not probabilities.

## Rules backtest

`momentumStrategy` is the rule set of this study, written for the existing order-flow engine (B.35/B.48). It is not
added to the strategy library.

* Long when bar delta z ≥ z and the close is above the previous close; short on the mirror.
* Exit when the opposite z reaches 1, or after `hold` bars; ATR stop at 1.5.

`momentumBacktest` runs these rules on the footprint with `flowBacktest`: costs, sessions and break-even cost follow
the B.48 report. The view runs it on demand. Results are historical simulations on the loaded file only.

## Components

The 13 readiness components (`XCHART_STUDY_READINESS.md`) are reported as available or unavailable, each with a reason.
Spread expansion and liquidity withdrawal are unavailable without a depth recording. With the snapshot basis every
component carries the approximation label.

## Validation and limits

* Planted-trade tests check:
  * window metrics;
  * each end reason (faded, expired, reversal);
  * prefix causality;
  * depth context;
  * the approximation label;
  * a backtest trade with costs.
* Not validated out of sample on real trade data: the study counts as implemented, not validated
  (`validatedAdvancedStudies` stays 0).
* Results depend on the window length and the side classification. Quote-snapshot intervals hide everything that traded
  between snapshots.
* Nothing here identifies institutional participants or any individual trader.
