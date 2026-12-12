# XChart PRO — XReversal Intelligence (B.53)

XReversal is an **original TradestXPro methodology**. It does not reproduce, and is not claimed to reproduce, any
third-party reversal study; no proprietary methodology is publicly available (see `XCHART_STUDY_READINESS.md`, B.51).
It flags a *potential* reversal when independent evidence from separately tested engines agrees, then follows it
through a documented lifecycle and reports what happened afterwards in this chart's own history. It is not a forecast
or a trading signal, and nothing in it is a probability.

Code: `lib/xchart-pro/studies/xreversal.ts` (engine), `components/chart/pro/use-chart-xreversal.tsx` (chart layer and
strip). Tests: `tests/xchart-pro-xreversal.test.ts`. Open it from **Advanced Studies → XReversal Intelligence**.

## Evidence (components)

| Component | Group | Source engine | Data | On the chart |
|---|---|---|---|---|
| Volume exhaustion | volume | B.23 `volumeEvents` climax (volume spike on a wide bar closing at a 20-bar closing extreme) | OHLCV | Always |
| Failed breakout | price | B.41 `stopRunSweeps` (beyond a prior extreme, close back inside), at the confirm bar | OHLCV | Always |
| Candlestick confirmation | price | B.17 detections from the quant engine (bearish → top, bullish → bottom; neutral ignored) | OHLCV | Always (needs sign-in for the detection route) |
| OI reversal | oi | Futures OI falls on a bar that makes a 20-bar closing high (conventionally short covering) or low (long unwinding) | Daily F&O OI | When XInterest is on (daily, weekly, monthly charts) |
| Gamma concentration | gamma | The formation extreme is within 0.5 ATR of a modelled B.44 call or put gamma wall or the flip | Option chain | When Gamma Exposure is on |
| Absorption | flow | B.36 `flowEvents` absorption (final bars only) | Trades file | Engine input only (`flowEvidence`) |
| Delta divergence | flow | B.35 `deltaSeries` bar and CVD divergences (final bars only) | Trades file | Engine input only |
| Large trade | volume | B.38 `bigTrades`, side chosen by the caller | Trades file | Engine input only |
| Liquidity withdrawal | liquidity | B.39/B.41 withdrawal events (bid thinning → top, ask thinning → bottom) | Depth recording | Engine input only |

OI does not show who traded: the labels are the conventional names only. Modelled gamma is computed from public OI
under a stated sign convention; it is **not dealer positioning**, it never chooses the side of a formation, and neither
sign is bullish or bearish on its own. Because the option chain is a current snapshot, gamma evidence is applied only to
formations on or after the bar the chain was taken at — never to past formations. Trade and depth evidence is never
inferred from bars or cumulative volume; on the chart those components are listed as unavailable with the reason.

## Scoring and de-duplication

Correlated components share a group and count once: price (failed breakout, candlestick), volume (exhaustion, large
trade), flow (absorption, delta divergence), OI, liquidity and gamma. The **score** of a formation is the number of
distinct groups in it — a documented additive count, not a probability.

## Lifecycle

All rules use completed bars; a bar uses only itself and earlier bars.

* **Forming** at bar *i*: evidence from at least `minGroups` (default 2) distinct groups lies on one side in the window
  [*i* − 2, *i*], new evidence arrives on bar *i*, and the window's extreme is the extreme of the last 20 bars.
  Trigger = the window's lowest low (top) or highest high (bottom). One formation per side is open at a time.
* **Confirmed**: a bar within `confirmBars` (default 5) closes beyond the trigger.
* **Invalidated**: a bar closes beyond the formation extreme, before or after confirmation.
* **Expired**: not confirmed within `confirmBars`.

On the chart a formation shows a marker (`XRev <score>`, ✓ confirmed, ✕ invalidated, · expired), a solid line at the
invalidation level (extreme), a dashed line at the trigger and, once confirmed, a dotted line at the target.

## Conditional target and outcomes

Target = the most recent swing pivot (B.04 `pivots`, k = 3, confirmed by the formation bar) beyond the trigger. For
confirmed formations, over the 20 bars after confirmation: **target** (reached before a close beyond the extreme),
**invalidated** (the reverse), **ambiguous** (both on one bar — order inside a bar is unknown), **neither**, or
**pending** while the window is open; **no target** when no pivot exists. A **baseline** applies the same rule to every
bar that made a new 20-bar extreme without a formation. Shares are this history's frequencies with Wilson 95%
intervals, overall, by score and for the baseline, so the reader can compare them; they are not probabilities.

## Validation

* Planted series: a volume climax and a failed breakout at a high form a score-2 top, confirm, and reach the prior
  swing low; with OI and delta evidence the top is known one bar earlier with three groups.
* De-duplication: two price-group items never make a formation that needs three groups.
* Gamma: a snapshot chain is not applied to past formations; the side always comes from price evidence.
* Prefix causality on random walks: formations, their evidence, trigger and target are identical whether or not later
  bars exist, and any state or outcome decided in the prefix is the same in the full run.
* Statistics: every count is accounted for; each share lies inside its interval.

## Limits

* Trade and depth components need a loaded file until a broker or vendor trade feed is connected; the chart study does
  not take them from the Footprint or DOM views yet.
* OI is end-of-day: intraday charts have no OI component. Gamma is the latest chain only.
* Outcome frequencies on one instrument have small samples; the strip shows the counts behind every share.
