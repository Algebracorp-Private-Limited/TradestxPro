# XChart PRO — Strategy Inventory (B.01, updated B.19–B.22)

## Existing (audit of `main` @ 6287b9b)

| Family | Location | Count | Status |
|---|---|---|---|
| Options strategy structures (leg-based) | `lib/intelligence/strategy/registry.ts` (`allStrategies()`) | 260 definitions | Completed and validated (OptionVision) — options structures, **not** technical strategies |
| Technical algo examples | `lib/algo-examples.ts`: `ema-cross`, `rsi-reversion`, `orb`, `supertrend` | 4 | Implemented (examples; not a registry) |
| Options algo example | `lib/algo-examples.ts`: `short-straddle` | 1 | Example only; no live trading |
| Equity setup engine | `lib/intelligence/equity/setup.ts` + walk-forward backtest `lib/intelligence/backtest/engine.ts` | 1 rule engine | Completed and validated (daily bars) |
| XScript user scripts | `lib/xscript/xscript.ts` (sandboxed DSL, no JS eval) | n/a | Indicators/overlays only |

Distinct technical strategies today: **5** (4 examples + equity setup engine). The ~230 target is not met and is
scheduled for B.19 (registry and execution engine) and B.20 (library). The TradingView built-in set (~20, see
comparison) is a reference for coverage, not for code.

## B.19 registry and engine

`lib/xchart-pro/strategy/` holds the declarative specification, the rule-based engine and the registry. It ports the 4 technical algo examples (EMA cross, RSI pullback, opening range breakout, Supertrend trail) into executable specs that run on the chart. These are the same strategies, so the distinct count stays **5**. The new-strategy library is B.20. See `XCHART_STRATEGY_ENGINE_METHODOLOGY.md`.

## B.20 library

62 new distinct strategies in `lib/xchart-pro/strategy/library.ts`, which brings the registry to 66. **Distinct technical strategies: 67** (the 66 registry strategies plus the equity setup engine). The ~230 target is not yet met; the categories still missing need data the platform does not yet verify. See `XCHART_STRATEGY_LIBRARY.md`.

## B.21 builder

The no-code builder (`XCHART_STRATEGY_BUILDER_METHODOLOGY.md`) lets users make their own strategies from the same declarative spec. User strategies live in their own `u-` id space and the User-defined category and are **not** counted; the distinct count stays 67.

## B.22 tester and optimiser

Report, walk-forward optimisation and overfitting check over the same engine (`XCHART_STRATEGY_TESTER_METHODOLOGY.md`). No count change.

## Registry categories (B.02.4)

Moving Average · Trend Following · Bollinger Bands · MACD · RSI and Momentum · Supertrend · Channels · Keltner ·
Donchian · Breakout · Mean Reversion · Volatility · Volume · Open Interest · Candlestick · Chart Pattern ·
Intraday · Multi-timeframe · Statistical · Futures and Basis · Options Technical · Order Flow · Liquidity · Gamma
Exposure · Advanced Studies · User-defined.

Counting rule: a strategy is distinct only if its entry/exit logic differs; parameter presets (EMA 9/21 vs 20/50)
and mirrored long/short variants of one rule are not counted twice. Strategies are typed declarative rule objects
(B.03 rule contract) executed by one engine (no duplicate backtester). Order-flow, liquidity and gamma categories
remain unavailable until their data and engines exist.
