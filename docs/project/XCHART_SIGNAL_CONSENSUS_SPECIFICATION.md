# XSignal Consensus specification (S.04)

XSignal Consensus is a no-code rule that combines conditions from several analytical families into one reading:
BUY, SELL, long and short entries and exits, NO TRADE, and the derived states WAIT, conflicting signals and
insufficient data. It corrects B.21 (no-code builder) and uses the engines of B.19, B.23, B.24, B.25, B.47 and B.69;
nothing is calculated a second time.

Code: `lib/xchart-pro/consensus/{spec,evaluate,builder}.ts`, `components/chart/pro/use-xsignal-consensus.ts`,
`components/chart/pro/xsignal-consensus-panel.tsx`. Tests: `tests/xchart-pro-consensus.test.ts`.

## Principles

- A rule is typed JSON. `validateConsensus` rejects every key the contract does not define, at every depth, and
  there is no code or expression field. The evaluator interprets fixed node kinds; no user- or AI-supplied code runs.
- Each condition is holds, does not hold, or unknown (warm-up, missing data, data or engine not available). Unknown
  is never read as holding or failing.
- Only completed bars are evaluated. A value at bar i reads bars up to i, so a reported outcome never moves.
- Agreement is a count of conditions and of independent families. It is never a probability of profit: "7 of 10
  conditions met" is not "70%".
- Outcomes are analytical readings. SELL does not mean opening a short; a short-entry rule is not authorisation to
  short. Nothing places orders and live execution stays disabled.
- The reference price of an outcome is the close of its bar; it is not an execution price.

## C.01 — Conditions

| Kind | Reads | Example |
| --- | --- | --- |
| Compare | Two series (price, volume, OI or any B.19 indicator output, including XChart studies) or a series and a number: above, below, crosses above, crosses below | EMA(20) crosses above EMA(50) |
| Rising / falling | A series now against N bars ago | SMA(200) rising over 5 bars |
| % change | Percentage change over N bars at least / at most X | OI change ≥ 2% over 5 bars |
| Indicator signal | A rule of the S.01 signal registry firing bullish or bearish on the bar | MACD signal-line crossover, bullish |
| Pattern | An Auto Patterns detection (S.03) becoming known on the bar (for a selected direction, once its breakout has closed), optionally confirmed only | Bullish engulfing, confirmed |

The condition library lists the addendum's 17 families. A family or condition is offered only when its data and
engine exist on the chart; otherwise it is shown with the reason and cannot be added:

| Family | Source | Availability |
| --- | --- | --- |
| Moving averages, MACD, RSI, Supertrend | B.19 indicators, S.01 signals | OHLC bars |
| VWAP | Session VWAP | Intraday bars with volume |
| Volume | Relative volume, OBV, CMF, XVolume events | Bars with volume |
| Open interest | OI field, XInterest events | When OI history is loaded |
| Futures basis | — | Unavailable: no per-bar basis series on the chart |
| Chart, candlestick patterns, market structure | Auto Patterns engine detections | When the pattern engine answers (needs the Python engine in production) |
| Order flow | Order-flow indicators | Unavailable: needs a licensed trade feed with aggressor side |
| Liquidity | Stop-run sweeps (browser) | OHLC bars |
| Gamma exposure, implied volatility, Greeks | — | Unavailable: only the current option-chain snapshot exists, no per-bar history |
| Advanced original studies | XFrame, XReversal, XMarket Radar, XEffort, XSmart Zones, XVolume Tracker outputs | OHLC bars (some need volume) |

## C.02 — Rule construction

- Groups: All of (AND), Any of (OR), At least N of, Weighted score at least W. Groups nest up to 4 deep, 12 conditions
  per group, 40 nodes per rule.
- Each node is mandatory or optional. Mandatory nodes must all hold; optional nodes are combined by the group's
  operator. NOT inverts any node (unknown stays unknown).
- Weights 1–10 for weighted groups. "Count each family once" makes correlated conditions count as one unit.
- Per condition: on N consecutive bars; within the last N bars; on N × the chart timeframe (complete groups of N
  chart bars, an event condition holds on the chart bar that completes the group).
- Per rule: report after the rule holds on N consecutive bars; cooldown in bars before the same outcome again; an IST
  session window for intraday bars. A run that reaches N bars while reporting is blocked (outside the session, in the
  cooldown, under NO TRADE) stays pending and is reported once, on its first eligible bar; an uninterrupted run is
  never reported twice.

Group value: fails when a mandatory node fails or the operator cannot be met even if every unknown node held; holds
when every mandatory node holds and the operator is met; otherwise unknown.

## C.03 — Outcomes and states

Rules: BUY, SELL, Long entry, Long exit, Short entry, Short exit, NO TRADE; each optional, at least one directional
or exit rule required. Each bar gets one state:

1. NO TRADE when its rule holds (BUY, SELL and entries are withheld; exits still show). A withheld run is counted
   only if it ends, or reaches the last bar, without being reported.
2. Conflicting signals when BUY and SELL, or long and short entry, hold together. A single conflict outcome is
   reported instead of two directional ones.
3. The outcome whose rule holds.
4. Insufficient data when a rule is unknown and none holds.
5. WAIT otherwise.

## C.04 — Consensus information

Every outcome shows: total selected conditions, satisfied, failed, mandatory conditions failed, missing-data conditions
(with the reason), supporting evidence, conflicting evidence (conditions of the opposite rule that also held), the
families of the satisfied conditions with correlated ones named, the confirmation time (bar close), the reference
price and the rule version (rule id, revision, engine version).

Families come from the S.01 signal registry for signal conditions and from a fixed table for indicator conditions
(for example RSI, Stochastic and Williams %R are one oscillator family; EMA and SMA are one moving-average family).

## Persistence (F)

Rules are saved in this browser (`txp.xpro.consensus.v1`), sanitised on load. They hold no instrument or timeframe,
so an enabled rule runs on every chart and every compatible timeframe. A saved edit increases the revision;
enabling or disabling does not. Rules can be duplicated, deleted and restored to their template's defaults. Three
templates are provided: trend and momentum, Supertrend with volume, and signal agreement across families.

## Limitations

- No historical performance is shown; sending rules to the backtester, scanner, alerts and paper trading is S.06.
- Multi-timeframe groups are counted from the first loaded bar, not aligned to calendar sessions.
- Pattern conditions use the Auto Patterns detection timeframe and its analytical settings (minimum size and
  duration, harmonic classification and fit, volume / OI / higher-timeframe confirmation); display choices (lookback,
  direction, status, history, maximum shown) do not apply. A required confirmation that cannot be decided on its bar
  makes the condition unknown there. Browser detectors are unknown during their warm-up (volume 50 bars, OI 25 prior
  changes, sweeps 20 bars and only with more than 30 loaded, custom patterns their own lookback), and on later bars they skip (no volume on the bar; no OI change or too few
  prior changes; a custom condition that cannot be computed); a detection known before the first loaded bar never
  counts on it. "Confirmed only" holds on the bar the
  detection was confirmed, even if it was invalidated later. Browser detectors confirm when detected; for engine
  patterns the confirmation is known only if this session saw it before the invalidation (the engine reports the
  latest status only).
