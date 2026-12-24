# XI.06 — Multi-timeframe technical intelligence

Owner-only, research only. Page: `/agent/xintelligence/technical?symbol=&asset=&horizon=`. API: `GET /api/agent/xintelligence/technical` (`adminHandler`). The XI.04 Technical agent runs the swing profile on the orchestrator's shared context.

## Audit: what was reused

| Need | Existing engine | Use |
|---|---|---|
| Indicators (EMA, SMA, Supertrend, ADX, Ichimoku, RSI, MACD, Stochastic, CCI, ROC, relative volume, OBV, MFI, CMF, VWAP, ATR, Bollinger, Keltner, z-score, regression) | `xchart-pro/strategy/indicators.ts` (wraps `lib/ta/indicators.ts`) | every value |
| Swing highs / lows, support and resistance zones | `xchart-pro/analytics/core.ts` `pivots`, `analytics/trend.ts` `srZones` (causal, `asOf`) | market structure |
| Volume profile | `xchart-pro/analytics/volume-profile.ts` | value area, POC |
| Candlestick, chart, harmonic and Elliott patterns | Python quant engine via the calculation router (`market-scan/patterns.ts`) | patterns group; unavailable while the engine is not hosted |
| Bars per timeframe | `lib/chart-data.ts` `getBars` (connected broker, else NSE end-of-day daily / weekly / monthly) | frames; 3 m and 4 h bucketed from 1 m and 1 h (`brokers/time.ts`) |
| Futures, option chain, breadth, fundamentals | XI.04 `ResearchContext` | derivatives (context), breadth, investment fundamentals |
| Drawing patterns on XChart | XPattern AutoDraw (S.03), overlays off by default (XI.03) | unchanged |

No indicator, pattern or structure detector was rewritten. `patternEvidence` gained optional statuses (failed patterns for XI.06) and intraday timestamps; the market scan keeps its behaviour.

## Profiles

| Horizon | Execution | Confirmation | Higher |
|---|---|---|---|
| Scalping | 1 m | 3 m, 5 m | 15 m |
| Intraday | 5 m | 15 m, 30 m | 1 h |
| Positional | 1 h | 4 h | 1 D |
| Swing | 1 D | 1 W | 1 M |
| Investment | 1 D | 1 W | 1 M, plus stored fundamentals |

Intraday frames need a connected broker. When `getBars` falls back to end-of-day daily bars, the frame is reported unavailable, never substituted.

## Evidence groups

Correlated indicators give one vote per group: Trend, Momentum, Volume, Market structure (execution frame), Timeframe alignment (trend of the confirmation and higher frames), Chart patterns (confirmed only), Market breadth (broad indices only). Volatility, Statistical and OI/derivatives are evaluated and shown as context, never counted as a direction: volatility has none, the statistical readings restate trend and volatility, and open interest does not show who is long or short.

A direction qualifies when at least 5 directional groups were evaluated, at least 3 agree, at most 1 opposes and the alignment group does not oppose. Otherwise the page says "Not qualified" or "Insufficient evidence" with each unmet condition. Agreement is a count of groups, not a probability. No entry, stop or target is shown.

Each reading shows indicator, value, timeframe, lean, why, classes (leading / lagging and category), and its limitation; each group lists supporting and contradicting readings. Sources and freshness are listed. When verification blocks the data (stale, synthetic or invalid), no direction qualifies: the readings stay visible and the verdict is withheld with the reason.

## No repainting, no look-ahead

- Only completed bars are read: an intraday bar closes at its end or at 15:30 IST; a daily bar at 15:30 IST; a week on Friday's close; a month on its last weekday's close. An end-of-day weekly or monthly bar also needs its final session's file loaded (or a later period begun). Daily and higher broker frames are judged by trading session, so Friday's bars are current over the weekend.
- Readings are taken at the last completed bar from bars up to it; swing pivots count only after their confirming bars. Tests check that a reading never changes when later bars arrive or change.

## Limitations

- Patterns need the Python engine hosted; until then the group is "not evaluated".
- Monthly frames need 60 completed months; the local dataset has about 14, so the higher swing frame is insufficient there.
- Intraday, scalping and positional profiles need a connected broker; intraday bars are not stored.
- Trendline breaks, Elliott candidates and harmonic patterns come from the engine and XChart AutoDraw, not from this page.
