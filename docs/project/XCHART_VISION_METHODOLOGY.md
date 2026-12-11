# OptionVision and TradeVision on the chart — methodology (B.28)

| Part | File |
|---|---|
| Availability rules and mapping onto the terminal's bars | `lib/xchart-pro/vision.ts` |
| Data hooks and the chart layer (levels, zones) | `components/chart/pro/use-chart-vision.ts` |
| Strips | `components/chart/pro/vision-panel.tsx` |
| Terminal wiring: actions `optionvision` and `tradevision` | `components/chart/chart-terminal.tsx`, `lib/xchart-pro/workspace.ts` |
| Tests | `tests/xchart-pro-vision.test.ts` |

Where to open them:
- **OptionVision:** Gamma Exposure → OptionVision on the chart; the right panel's OptionVision AI entry; the Options Research layout preset.
- **TradeVision:** AI Analysis → TradeVision on the chart; Bottom panel → AI Analysis.

Both are **research tools**. They place no order and change no regulatory feature flag. The existing routes keep their flags (`MARKET_ANALYTICS`, `RESEARCH`), their rate limits and their output gating. When a flag is off, or data is missing, the strip shows the route's own message.

## 1. Reused code (no second engine)

| Need | Reused from |
|---|---|
| Chain analytics: expected move, ATM IV and straddle, put-call ratios, skew, max pain, largest OI strikes, term structure | `/api/intelligence/option-chain/analyze` → `chainAnalytics`, `termStructure` (Phase 4.1E) |
| Chain source: broker chain when connected, else NSE F&O bhavcopy (end of day) | `chainFor` (unchanged) |
| Levels, zones, plan, chart patterns, statistical levels, analytics | `/api/intelligence/tradevision` → `buildEquitySpec`, quant elements, `validateChartSpec` (Phase 4.1D) |
| AI annotation | the same route with `annotate=1`, which checks grounding (`acceptAnnotation`). It is sent once per explicit click, never on hover. |
| Layer groups and role colours | `LAYERS`, `ROLE_COLOR` in `lib/intelligence/tradevision/render.ts` (the TradeVision page's own definitions) |
| Chart-symbol to F&O-underlying mapping | `underlyingOf` (B.24) |

The terminal computes nothing new. A test checks that `vision.ts` does not call any pricing, max-pain or chain-analytics function.

## 2. When each is shown

| | Requires | Otherwise |
|---|---|---|
| OptionVision | an NSE F&O underlying: an F&O stock, or NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY or NIFTYNXT50 | the reason is shown and nothing is drawn |
| TradeVision | an NSE equity, the 1D timeframe and a time-based chart type | the reason is shown and nothing is drawn |
| Both | not replaying before the last bar | hidden: the chain is the current one, and the spec is built from the latest bars, so showing either on an earlier cursor position would place later information on earlier bars (B.27 causality) |

## 3. OptionVision on the chart

The strip shows these chain values as computed by the route:
- expiry and lot size;
- spot, the ATM strike and ATM IV;
- the ATM straddle and the ±1σ move to expiry;
- put-call OI and volume ratios;
- skew and max pain;
- the three largest call and put OI strikes with their share of total OI;
- total OI, and the ATM IV term structure across expiries;
- the source and time.

The chart levels, each toggled separately, are:

| Level | Value |
|---|---|
| ±1σ to expiry | spot ± `expectedMove.ivMove` (spot × ATM IV × √T) |
| ATM straddle band (off by default) | spot ± `expectedMove.straddle` |
| Max pain | `maxPain.strike` |
| Largest OI strikes | `concentration.calls` and `concentration.puts` strikes |

- A missing value draws no level. A move at or above spot is treated as implausible and not drawn.
- Levels start at the last bar, because the chain describes the current session only.
- Required wording, shown on the strip: the expected move is market-implied, not a forecast. OI does not show who holds long or short positions. Max pain and OI strikes are descriptive, not support or resistance. IV and Greeks are computed by TradestXPro (Black-Scholes) and are not quoted by the exchange.

## 4. TradeVision on the chart

The route's spec has already passed `validateChartSpec`, the same validator used for AI output. Elements are placed on the terminal's bars by **IST session date**:

| Element | Placement |
|---|---|
| Level | a horizontal line at its price. It must be finite and positive. |
| Zone | starts at the first bar on or after its start date and ends at the last bar on or before its end date. A zone with no end extends to the right edge. |
| Marker | the bar with exactly its date. A date with no bar, such as a weekend, is reported, never moved to a neighbouring bar. |
| Indicator / precomputed series | listed as suggested indicators, not drawn (indicators are added from the Indicators menu) |

- Anything that cannot be placed is counted under "Not drawn", with its reason in the tooltip. Spec-validator rejections are shown too.
- Layer toggles use the TradeVision page's groups: support and resistance, zones, volatility range, trade plan, engine chart patterns, statistical levels, AI levels, last close and indicators.
- When actionable output is not permitted, the route removes plan elements before they reach the terminal, and the restriction notice is shown.
- The **AI annotation** button requests the annotation once for the symbol and horizon. Only AI levels whose prices are grounded in computed values pass. The strip shows the summary, how many items were rejected, and whether the AI or the deterministic fallback produced it.

## 5. Counts

None change. These overlays reuse existing analytics and existing drawing tools; they are not indicators, strategies, detectors or drawing tools. The "Options and Greeks" indicator category stays planned: those indicators need per-strike IV and Greek history, and only the current chain is available.

## 6. Limitations

- **OptionVision:** shows the current chain only. There is no IV history, so no IV rank or historical expected move. Bhavcopy data is end of day.
- **TradeVision:** NSE equities on daily bars only. Indices, intraday timeframes and price-based chart types are not supported.
- **Mobile:** the strips are height-capped and scroll. On narrow charts, a label that would overlap another is omitted; its line and price tag remain.
