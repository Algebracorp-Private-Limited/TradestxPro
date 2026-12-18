# XChart PRO — Advanced study strategies (B.69)

**Package:** B.69, Advanced study strategy integration (Milestone 9).
**Code:** `lib/xchart-pro/strategy/study-indicators.ts` (rule operands) and `lib/xchart-pro/strategy/study-strategies.ts` (six strategies), registered in `lib/xchart-pro/strategy/indicators.ts` and `lib/xchart-pro/strategy/registry.ts`.
**Tests:** `tests/xchart-pro-study-strategies.test.ts`, plus the existing strategy engine, builder, tester and library suites.

## What this package does

Milestone 9 built original TradestXPro studies, each as a tested engine with its own chart overlay. B.69 lets strategies use them. Each study gets a **rule operand**: an indicator in the strategy engine's indicator table that runs the study's own engine on the strategy's bars and publishes per-bar values. Six declarative strategies then use those operands.

There is no second strategy engine, backtester or study implementation. The operands call the existing study functions. The strategies are ordinary `StrategySpec` values on the B.19 engine, so these work on them unchanged:

- the chart Strategies menu (category **Advanced Studies**) and on-chart signals;
- the tester, the optimiser, walk-forward and comparison (B.22);
- "Copy and edit" in the no-code builder (B.21). The six operands also appear in the builder's operand list, so they can be combined with any other indicator.

## Rule operands

| Operand | Study | Outputs published per bar | Needs |
|---|---|---|---|
| `xs_frame` | XFrame (B.52) | `openLoc` (−2 below value … +2 above), `prevVah`, `prevVal`, `prevPoc`, `acceptAbove`, `acceptBelow` (state: accepted so far this period), `acceptUp`, `acceptDown` (event: 1 at the accepting bar) | OHLCV + volume |
| `xs_reversal` | XReversal (B.53) | `top`, `bottom` (formation), `topConfirmed`, `bottomConfirmed`, `score` (evidence groups), `extreme` (formation extreme, at the confirmation bar) | OHLCV + volume |
| `xs_radar` | XMarket Radar (B.54) | `buy`, `sell` (pressure), `abnormal` (robust volume z), `vol` (EWMA volatility, per bar, not annualised) | OHLCV + volume |
| `xs_effort` | XEffort (B.58) | `efficiency`, `percentile`, `proxy` (absorption proxy present), `proxyClose` (its close location 0–1) | OHLCV + volume |
| `xs_zones` | XSmart Zones (B.57) | `supportTest`, `resistanceTest`, `score` (strength rank 0–100), `lo`, `hi` (zone band) | OHLCV |
| `xs_vzones` | XVolume Tracker (B.55) | `supportTest`, `resistanceTest`, `clusters` (members known), `lo`, `hi` (latest known cluster band) | OHLCV + volume |

Periods: XFrame frames each **session** on intraday bars and each **week** on daily bars. XSmart Zones and XVolume Tracker use the **session** on intraday bars and the **month** on daily bars. The bar spacing is read from the first bars of the series, so it does not change as history grows.

## Causality

Strategies evaluate rules at a bar's close and fill at the next bar's open (B.19). The operands must therefore publish, at bar *i*, only what the study knows at bar *i*:

- **Per-bar series** (pressure, abnormal volume, efficiency, percentile) come from the studies' causal series, which use bars up to *i*.
- **Events** are placed at the bar where the study says they became known. A reversal formation appears at its formation bar and its confirmation at its confirmation bar. A frame acceptance appears at the acceptance bar, not earlier in the session. A zone or cluster test appears at the test bar.
- **Levels** come from what was known at that bar. The XFrame value area is the previous, completed period's. The XSmart zone band and strength are read at the bar, from the band history and the state log. An XVolume Tracker zone uses only the members known by that bar, and the zone's state at that bar.
- Lifecycle fields that later bars fill in are **never read**: outcomes, `decidedAt`, `endedAt` and final states.
- **Availability checks are applied per bar.** The studies check their whole input: positive volume on at least 80% of the bars, and a minimum history (XSmart Zones 50 bars, XEffort 21). On a backtest series, later bars could otherwise switch earlier output on or off. The operands apply the same rules to bars 0..i at each bar *i*. Each study runs on the longest prefix that passes, and values are published only at bars that pass. XSmart Zones uses its volume factors (VWAP, volume profile) only at bars whose history passes the volume check; at other bars it uses its price factors, as it does on a series without reliable volume.

The tests check this directly. Every output of every operand is computed on prefixes cut every 7 bars, on an intraday and a daily fixture, and must equal the full-history value at every bar of the prefix. Three further cases are also checked:

- every cut through the warm-up windows, on 5-minute and hourly fixtures;
- a series whose volume stops partway through;
- a series whose volume starts late.

Strategies are also run on a cut series and on a series altered after bar *m*; every trade closed before *m* must be identical.

Each leak below was put in deliberately and must make the suite fail:

- whole-period acceptance;
- confirmation placed at the formation bar;
- the last efficiency value used for every bar;
- all zone members used regardless of when they became known;
- values published at bars that fail the availability gate.

Event flags are 0, never NaN, while a study that can run has no result yet, so a bar's value does not change as history grows.

## The six strategies

All six trade long and short. They are original TradestXPro rule sets written for this package; none reproduces a third-party strategy.

| Strategy | Entry (long; short is the mirror) | Stop | Exit |
|---|---|---|---|
| XFrame value-area acceptance | An `acceptUp` event (the bar that completes the run of closes beyond the previous VAH) in a period that opened in or above value; each period gives its own signal | Previous POC | 2R target, 24-bar time exit |
| XReversal confirmed reversal | A bottom confirmed with at least 2 evidence groups | Formation extreme | 2R target, 20-bar time exit |
| XMarket Radar pressure shift | Buying pressure crosses above selling pressure while abnormal volume is above *z* (2) | 2 ATR | Pressure crosses back |
| XEffort absorption proxy | Absorption proxy closing in the upper 30% of its range | 1.5 ATR | 10-bar time exit |
| XSmart Zones bounce | A support test of an active zone with strength rank ≥ 29, closing above the zone | Zone low | 2R target, 20-bar time exit |
| XVolume Tracker zone bounce | A support test of a confirmed zone with ≥ 2 clusters known, closing above the zone | Zone low | 2R target, 20-bar time exit |

Every threshold is a parameter, so the optimiser and the builder can change it. Protective levels are read at the signal bar, the bar whose close triggered the entry; the tests check this for the reversal and zone stops.

## What the numbers mean

- **Scores are ranks, not probabilities.** The XSmart zone strength (0–100) and the XReversal evidence-group count are the studies' documented additive ranks. No strategy treats them as a probability of success.
- **Profiles are approximations.** The value areas, zones and clusters behind XFrame, XSmart Zones and XVolume Tracker are built from OHLCV bars (volume spread over each bar's range). They are not footprint or tick-level profiles.
- **The XEffort proxy is labelled as a proxy.** It means high volume on a narrow bar. It is not observed absorption in the order book.
- **Backtests describe the loaded sample.** A result says how these rules behaved on the bars that were loaded. It is not a forecast. `validatedAdvancedStudies` stays 0: no study has yet passed an out-of-sample event study on real data.

## Data and limits

- **No volume means unavailable.** The five volume-based strategies report "unavailable" on bars without volume, as the engine does for any strategy whose operands need volume. XSmart Zones needs only OHLCV and runs without volume.
- **Weekly and monthly bars are not supported.** Frame and zone levels are NaN there because these studies define no period for those timeframes, and no trades are generated.
- **NaN is never true.** A rule that reads NaN (warm-up, unsupported timeframe) does not fire.

## Not included, and why

- **XFlow Momentum (B.56)** needs identified trades. Its trades-based backtest (B.56) and the order-flow strategy operands (B.47) already cover it; chart candles cannot stand in for trades.
- **XGamma Chain, Prime and Institutional (B.62–B.64)** use current option-chain snapshots. There is no option-chain history, so evaluating them on past bars would mean inventing OI, IV and Greeks, which is not allowed.

## Counts

B.69 adds six strategies: `technicalStrategies` goes from 73 to 79. The chart strategy registry goes from 66 to 72; the register total also counts the six B.47 order-flow strategies, which run from Footprint. The Strategies menu entry now takes its count from the registry, so it can no longer go stale (it said 66). As with the B.47 order-flow operands, the six rule operands wrap existing studies and are **not** counted as indicators (`technicalIndicators` stays 202). No other count changes.
